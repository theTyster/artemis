#!/usr/bin/env python3
"""
Artemis benchmark stream viewer.

Serves the HTML UI plus a small JSON/SSE API backed by results/.

Endpoints:
    GET /                       index.html
    GET /api/tree               JSON tree of tickets / pipelines / steps / passes
    GET /api/file?path=<rel>    one-shot file read (any file under results/)
    GET /api/tail?path=<rel>    SSE stream; emits one `data:` per JSONL line
                                and `event: done` after the trailing
                                `{"type":"result"}` event (i.e. claude finished).

Usage: python3 artemis/scripts/viewer/server.py [--port 8765] [--host 127.0.0.1]
"""
import argparse
import http.server
import json
import re
import socketserver
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

# server.py lives at: bench/artemis/scripts/viewer/server.py
# parents[3] → bench/
BENCH_ROOT = Path(__file__).resolve().parents[3]
RESULTS = BENCH_ROOT / "results"
VIEWER_DIR = Path(__file__).resolve().parent

PIPELINES = ("treatment", "control")

STEP_RE = re.compile(r"^step-(\d+)-(.+)\.stream\.jsonl$")
PASS_SNAPSHOT_RE = re.compile(r"^pass-(\d+)-snapshot\.json$")
PASS_GRADER_RE = re.compile(r"^pass-(\d+)-grader\.stream\.jsonl$")
PASS_JUDGE_RE = re.compile(r"^pass-(\d+)-judge-(\d+)\.stream\.jsonl$")


def _rel(p: Path) -> str:
    return p.relative_to(BENCH_ROOT).as_posix()


def _scan_pipeline_dir(pipe_dir: Path) -> dict:
    """Scan one <ticket>/<pipeline>/ directory.

    Returns {steps, passes, abstained}. Per-step meta (duration, exit_code,
    diff_stat) is pulled from the highest-numbered pass-snapshot's step_meta[].
    """
    steps_by_idx: dict[int, dict] = {}
    passes_by_num: dict[int, dict] = {}
    abstained_path: str | None = None

    if not pipe_dir.is_dir():
        return {"steps": [], "passes": [], "abstained": None}

    for entry in sorted(pipe_dir.iterdir()):
        if not entry.is_file():
            continue
        name = entry.name

        m = STEP_RE.match(name)
        if m:
            idx = int(m.group(1))
            step_name = m.group(2)
            steps_by_idx[idx] = {
                "num": idx,
                "name": step_name,
                "stream": _rel(entry),
                "size": entry.stat().st_size,
                # `done` and `meta` filled in below from snapshots / result-event sniff
                "done": False,
                "meta": None,
            }
            continue

        m = PASS_SNAPSHOT_RE.match(name)
        if m:
            num = int(m.group(1))
            passes_by_num.setdefault(num, {"num": num})["snapshot"] = _rel(entry)
            continue

        m = PASS_GRADER_RE.match(name)
        if m:
            num = int(m.group(1))
            p = passes_by_num.setdefault(num, {"num": num})
            p["grader_stream"] = _rel(entry)
            p["grader_size"] = entry.stat().st_size
            continue

        m = PASS_JUDGE_RE.match(name)
        if m:
            num = int(m.group(1))
            jnum = int(m.group(2))
            p = passes_by_num.setdefault(num, {"num": num})
            judges = p.setdefault("judge_streams", [])
            judges.append({
                "n": jnum,
                "stream": _rel(entry),
                "size": entry.stat().st_size,
            })
            continue

        if name == "abstained.json":
            abstained_path = _rel(entry)

    # Pull per-step meta from the highest-numbered snapshot. Each snapshot
    # carries cumulative step_meta for every step that ran up to that pass.
    if passes_by_num:
        latest_num = max(passes_by_num.keys())
        latest = passes_by_num[latest_num]
        snap_path = latest.get("snapshot")
        if snap_path:
            try:
                snap = json.loads((BENCH_ROOT / snap_path).read_text())
                for sm in snap.get("step_meta") or []:
                    idx = sm.get("step_index")
                    if idx in steps_by_idx:
                        steps_by_idx[idx]["meta"] = {
                            "duration_ms": sm.get("duration_ms"),
                            "exit_code": sm.get("exit_code"),
                            "diff_stat": sm.get("diff_stat"),
                            "head_commit": sm.get("head_commit"),
                            "tool_calls": sm.get("tool_calls"),
                            "tool_errors": sm.get("tool_errors"),
                        }
                        steps_by_idx[idx]["done"] = True
            except (OSError, json.JSONDecodeError):
                pass

    # Fallback done detection: tail the file for a trailing `"type":"result"` line.
    # A pass-snapshot always wins (richer meta), but this catches steps that
    # finished after the last snapshot was written, or pre-checkpoint steps.
    for idx, step in steps_by_idx.items():
        if step["done"]:
            continue
        if _stream_has_result(BENCH_ROOT / step["stream"]):
            step["done"] = True

    judges_sort_key = lambda j: j["n"]
    for p in passes_by_num.values():
        if "judge_streams" in p:
            p["judge_streams"].sort(key=judges_sort_key)

    return {
        "steps": [steps_by_idx[i] for i in sorted(steps_by_idx)],
        "passes": [passes_by_num[i] for i in sorted(passes_by_num)],
        "abstained": abstained_path,
    }


def _stream_has_result(path: Path) -> bool:
    """Cheap check: does the file contain a `{"type":"result"...}` line?

    We tail-read the last ~8KB to avoid loading large transcripts.
    """
    try:
        sz = path.stat().st_size
        if sz == 0:
            return False
        with open(path, "rb") as f:
            f.seek(max(0, sz - 8192))
            tail = f.read().decode("utf-8", "replace")
        for line in reversed(tail.splitlines()):
            line = line.strip()
            if not line:
                continue
            if line.startswith("{") and '"type":"result"' in line.replace(" ", ""):
                return True
            # Only inspect a few trailing lines.
            break
    except OSError:
        pass
    return False


def _scan_history(ticket_dir_name: str) -> list[dict]:
    """Scan results/archive/<iso>/<ticket>/<pipeline>/pass-N-snapshot.json."""
    out: list[dict] = []
    arch = RESULTS / "archive"
    if not arch.is_dir():
        return out
    for ts_dir in sorted(arch.iterdir(), reverse=True):
        if not ts_dir.is_dir():
            continue
        tdir = ts_dir / ticket_dir_name
        if not tdir.is_dir():
            continue
        for pipeline in PIPELINES:
            pdir = tdir / pipeline
            if not pdir.is_dir():
                continue
            abst = pdir / "abstained.json"
            for f in sorted(pdir.iterdir()):
                m = PASS_SNAPSHOT_RE.match(f.name)
                if not m:
                    continue
                out.append({
                    "timestamp": ts_dir.name,
                    "pipeline": pipeline,
                    "pass": int(m.group(1)),
                    "snapshot": _rel(f),
                    "abstained": _rel(abst) if abst.exists() else None,
                })
    return out


def scan_tree() -> dict:
    tree = {"tickets": {}}
    if not RESULTS.exists():
        return tree
    for ticket_dir in sorted(RESULTS.iterdir()):
        if not ticket_dir.is_dir():
            continue
        if ticket_dir.name == "archive":
            continue
        ticket = {"pipelines": {}}
        for pipeline in PIPELINES:
            ticket["pipelines"][pipeline] = _scan_pipeline_dir(ticket_dir / pipeline)
        review = ticket_dir / "review.md"
        ticket["review"] = _rel(review) if review.exists() else None
        ticket["history"] = _scan_history(ticket_dir.name)
        tree["tickets"][ticket_dir.name] = ticket
    return tree


def safe_path(rel: str) -> Path:
    p = (BENCH_ROOT / rel).resolve()
    results_root = RESULTS.resolve()
    if not str(p).startswith(str(results_root)):
        raise ValueError(f"path escapes results/: {rel}")
    return p


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write(f"[{self.log_date_time_string()}] {fmt % args}\n")

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path in ("/", "/index.html"):
            return self._serve_file(VIEWER_DIR / "index.html", "text/html; charset=utf-8")
        if path == "/api/tree":
            return self._serve_json(scan_tree())
        if path == "/api/file":
            rel = (qs.get("path") or [""])[0]
            try:
                p = safe_path(rel)
            except ValueError as e:
                return self._serve_json({"error": str(e)}, 400)
            if not p.exists():
                return self._serve_json({"error": "not found"}, 404)
            ctype = "application/json" if p.suffix == ".json" else "text/plain; charset=utf-8"
            return self._serve_file(p, ctype)
        if path == "/api/tail":
            rel = (qs.get("path") or [""])[0]
            try:
                p = safe_path(rel)
            except ValueError as e:
                return self._serve_json({"error": str(e)}, 400)
            return self._tail_sse(p)
        self.send_error(404)

    def _serve_file(self, p: Path, ctype: str):
        data = p.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _serve_json(self, obj, code=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _sse_write(self, s: str):
        self.wfile.write(s.encode("utf-8"))
        self.wfile.flush()

    def _tail_sse(self, path: Path):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        try:
            # Wait briefly for the file to appear.
            deadline = time.time() + 15.0
            while not path.exists() and time.time() < deadline:
                time.sleep(0.3)
            if not path.exists():
                self._sse_write("event: missing\ndata: {}\n\n")
                return

            with open(path, "rb") as f:
                buf = b""
                saw_result = False
                quiet_since: float | None = None
                while True:
                    chunk = f.read(65536)
                    if chunk:
                        buf += chunk
                        while b"\n" in buf:
                            line, buf = buf.split(b"\n", 1)
                            line = line.strip()
                            if not line:
                                continue
                            payload = line.decode("utf-8", "replace").replace("\r", "")
                            self._sse_write(f"data: {payload}\n\n")
                            # Sniff for the terminal `result` event without
                            # parsing every line as JSON.
                            if not saw_result and payload.startswith("{") and \
                                    '"type":"result"' in payload.replace(" ", ""):
                                saw_result = True
                                quiet_since = time.time()
                    else:
                        if saw_result:
                            # Give a brief grace period for any trailing line,
                            # then close out the stream.
                            if quiet_since is None:
                                quiet_since = time.time()
                            if time.time() - quiet_since > 1.0:
                                if buf.strip():
                                    payload = buf.decode("utf-8", "replace").replace("\r", "")
                                    self._sse_write(f"data: {payload}\n\n")
                                    buf = b""
                                self._sse_write("event: done\ndata: {}\n\n")
                                return
                        # Heartbeat keeps proxies / browsers from idling out.
                        self._sse_write(": ping\n\n")
                        time.sleep(0.4)
        except (BrokenPipeError, ConnectionResetError):
            return


class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    RESULTS.mkdir(parents=True, exist_ok=True)
    srv = ThreadedServer((args.host, args.port), Handler)
    print(f"artemis viewer: http://{args.host}:{args.port}/")
    print(f"  results dir: {RESULTS}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nshutting down")
        srv.server_close()


if __name__ == "__main__":
    main()
