// Artemis benchmark viewer — Bun HTTP server.
//
// Endpoints:
//   GET /                       index.html
//   GET /api/tree               JSON tree of tickets / pipelines / steps / passes
//   GET /api/file?path=<rel>    one-shot file read (any file under results/)
//   GET /api/tail?path=<rel>    SSE stream; emits one `data:` per JSONL line
//                               and `event: done` after the trailing {"type":"result"}

import { existsSync, readFileSync } from "fs";
import { open, readdir, stat } from "fs/promises";
import { resolve, relative, join } from "path";

// @ts-ignore — bun-types types *.html as HTMLBundle; at runtime with {type:"text"} it is a string
import _htmlImport from "../scripts/viewer/index.html" with { type: "text" };
const HTML_CONTENT = _htmlImport as unknown as string;

const PIPELINES = ["treatment", "control"] as const;
type Pipeline = (typeof PIPELINES)[number];

const STEP_RE = /^step-(\d+)-(.+)\.stream\.jsonl$/;
const PASS_SNAPSHOT_RE = /^pass-(\d+)-snapshot\.json$/;
const PASS_GRADER_RE = /^pass-(\d+)-grader\.stream\.jsonl$/;
const PASS_JUDGE_RE = /^pass-(\d+)-judge-(\d+)\.stream\.jsonl$/;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const encoder = new TextEncoder();

// ── Path helpers ──────────────────────────────────────────────────────────────

function toRel(benchRoot: string, absPath: string): string {
  return relative(benchRoot, absPath).replace(/\\/g, "/");
}

function safePath(benchRoot: string, resultsDir: string, relPath: string): string {
  const p = resolve(benchRoot, relPath);
  if (!p.startsWith(resultsDir + "/") && p !== resultsDir) {
    throw new Error(`path escapes results/: ${relPath}`);
  }
  return p;
}

// ── Tree scanning ─────────────────────────────────────────────────────────────

interface StepInfo {
  num: number;
  name: string;
  stream: string;
  size: number;
  done: boolean;
  meta: Record<string, unknown> | null;
}

interface PassInfo {
  num: number;
  snapshot?: string;
  grader_stream?: string;
  grader_size?: number;
  judge_streams?: { n: number; stream: string; size: number }[];
}

interface PipelineInfo {
  steps: StepInfo[];
  passes: PassInfo[];
  abstained: string | null;
}

interface TicketInfo {
  pipelines: Partial<Record<Pipeline, PipelineInfo>>;
  review: string | null;
  history: HistoryEntry[];
}

interface HistoryEntry {
  timestamp: string;
  pipeline: Pipeline;
  pass: number;
  snapshot: string;
  abstained: string | null;
}

async function streamHasResult(filePath: string): Promise<boolean> {
  try {
    const s = await stat(filePath);
    if (s.size === 0) return false;
    const handle = await open(filePath, "r");
    const readSize = Math.min(8192, s.size);
    const buf = Buffer.alloc(readSize);
    await handle.read(buf, 0, readSize, Math.max(0, s.size - 8192));
    await handle.close();
    const tail = buf.toString("utf-8");
    const lines = tail.split("\n").reverse();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("{") && trimmed.replace(/\s/g, "").includes('"type":"result"')) {
        return true;
      }
      break;
    }
  } catch {
    // ignore
  }
  return false;
}

async function scanPipelineDir(
  benchRoot: string,
  pipeDir: string
): Promise<PipelineInfo> {
  const result: PipelineInfo = { steps: [], passes: [], abstained: null };
  if (!existsSync(pipeDir)) return result;

  const stepsByIdx = new Map<number, StepInfo>();
  const passesByNum = new Map<number, PassInfo>();

  let entries: string[];
  try {
    entries = await readdir(pipeDir);
  } catch {
    return result;
  }

  for (const name of entries.sort()) {
    const fullPath = join(pipeDir, name);
    let m: RegExpMatchArray | null;

    m = name.match(STEP_RE);
    if (m) {
      const idx = parseInt(m[1]!, 10);
      const size = (await stat(fullPath)).size;
      stepsByIdx.set(idx, {
        num: idx,
        name: m[2]!,
        stream: toRel(benchRoot, fullPath),
        size,
        done: false,
        meta: null,
      });
      continue;
    }

    m = name.match(PASS_SNAPSHOT_RE);
    if (m) {
      const num = parseInt(m[1]!, 10);
      const p = passesByNum.get(num) ?? { num };
      p.snapshot = toRel(benchRoot, fullPath);
      passesByNum.set(num, p);
      continue;
    }

    m = name.match(PASS_GRADER_RE);
    if (m) {
      const num = parseInt(m[1]!, 10);
      const p = passesByNum.get(num) ?? { num };
      p.grader_stream = toRel(benchRoot, fullPath);
      p.grader_size = (await stat(fullPath)).size;
      passesByNum.set(num, p);
      continue;
    }

    m = name.match(PASS_JUDGE_RE);
    if (m) {
      const num = parseInt(m[1]!, 10);
      const jnum = parseInt(m[2]!, 10);
      const p = passesByNum.get(num) ?? { num };
      if (!p.judge_streams) p.judge_streams = [];
      p.judge_streams.push({
        n: jnum,
        stream: toRel(benchRoot, fullPath),
        size: (await stat(fullPath)).size,
      });
      passesByNum.set(num, p);
      continue;
    }

    if (name === "abstained.json") {
      result.abstained = toRel(benchRoot, fullPath);
    }
  }

  // Pull per-step meta from highest-numbered snapshot
  if (passesByNum.size > 0) {
    const latestNum = Math.max(...passesByNum.keys());
    const latest = passesByNum.get(latestNum)!;
    if (latest.snapshot) {
      try {
        const snapJson = JSON.parse(readFileSync(join(benchRoot, latest.snapshot), "utf-8"));
        for (const sm of snapJson.step_meta ?? []) {
          const idx = sm.step_index as number;
          const step = stepsByIdx.get(idx);
          if (step) {
            step.meta = {
              duration_ms: sm.duration_ms,
              exit_code: sm.exit_code,
              diff_stat: sm.diff_stat,
              head_commit: sm.head_commit,
              tool_calls: sm.tool_calls,
              tool_errors: sm.tool_errors,
            };
            step.done = true;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // Fallback done detection via result event sniff
  for (const step of stepsByIdx.values()) {
    if (!step.done) {
      step.done = await streamHasResult(join(benchRoot, step.stream));
    }
  }

  for (const p of passesByNum.values()) {
    if (p.judge_streams) p.judge_streams.sort((a, b) => a.n - b.n);
  }

  result.steps = [...stepsByIdx.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);
  result.passes = [...passesByNum.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);
  return result;
}

async function scanHistory(
  benchRoot: string,
  resultsDir: string,
  ticketDirName: string
): Promise<HistoryEntry[]> {
  const out: HistoryEntry[] = [];
  const archDir = join(resultsDir, "archive");
  if (!existsSync(archDir)) return out;

  let tsDirs: string[];
  try {
    tsDirs = (await readdir(archDir)).sort().reverse();
  } catch {
    return out;
  }

  for (const tsName of tsDirs) {
    const tsDir = join(archDir, tsName);
    const tDir = join(tsDir, ticketDirName);
    if (!existsSync(tDir)) continue;
    for (const pipeline of PIPELINES) {
      const pDir = join(tDir, pipeline);
      if (!existsSync(pDir)) continue;
      const abst = join(pDir, "abstained.json");
      let files: string[];
      try {
        files = await readdir(pDir);
      } catch {
        continue;
      }
      for (const name of files) {
        const m = name.match(PASS_SNAPSHOT_RE);
        if (!m) continue;
        out.push({
          timestamp: tsName,
          pipeline,
          pass: parseInt(m[1]!, 10),
          snapshot: toRel(benchRoot, join(pDir, name)),
          abstained: existsSync(abst) ? toRel(benchRoot, abst) : null,
        });
      }
    }
  }
  return out;
}

async function scanTree(benchRoot: string, resultsDir: string): Promise<{ tickets: Record<string, TicketInfo> }> {
  const tree: { tickets: Record<string, TicketInfo> } = { tickets: {} };
  if (!existsSync(resultsDir)) return tree;

  let entries: string[];
  try {
    entries = (await readdir(resultsDir)).sort();
  } catch {
    return tree;
  }

  for (const name of entries) {
    if (name === "archive") continue;
    const ticketDir = join(resultsDir, name);
    const s = await stat(ticketDir).catch(() => null);
    if (!s?.isDirectory()) continue;

    const ticket: TicketInfo = { pipelines: {}, review: null, history: [] };
    for (const pipeline of PIPELINES) {
      ticket.pipelines[pipeline] = await scanPipelineDir(benchRoot, join(ticketDir, pipeline));
    }
    const reviewPath = join(ticketDir, "review.md");
    ticket.review = existsSync(reviewPath) ? toRel(benchRoot, reviewPath) : null;
    ticket.history = await scanHistory(benchRoot, resultsDir, name);
    tree.tickets[name] = ticket;
  }
  return tree;
}

// ── SSE tail ──────────────────────────────────────────────────────────────────

async function runTailSSE(
  filePath: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  isCancelled: () => boolean
): Promise<void> {
  const write = (s: string) => {
    try {
      controller.enqueue(encoder.encode(s));
    } catch {
      // stream closed
    }
  };

  const deadline = Date.now() + 15_000;
  while (!existsSync(filePath) && Date.now() < deadline) {
    if (isCancelled()) return;
    await sleep(300);
  }
  if (!existsSync(filePath)) {
    write("event: missing\ndata: {}\n\n");
    try { controller.close(); } catch { /* */ }
    return;
  }

  const handle = await open(filePath, "r");
  let position = 0;
  let buf = "";
  let sawResult = false;
  let quietSince: number | null = null;

  try {
    while (!isCancelled()) {
      const chunk = Buffer.alloc(65536);
      const { bytesRead } = await handle.read(chunk, 0, 65536, position);

      if (bytesRead > 0) {
        position += bytesRead;
        buf += chunk.subarray(0, bytesRead).toString("utf-8");
        let nlIdx: number;
        while ((nlIdx = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nlIdx).replace(/\r$/, "").trim();
          buf = buf.slice(nlIdx + 1);
          if (!line) continue;
          write(`data: ${line}\n\n`);
          if (!sawResult && line.startsWith("{") && line.replace(/\s/g, "").includes('"type":"result"')) {
            sawResult = true;
            quietSince = Date.now();
          }
        }
      } else {
        if (sawResult) {
          if (quietSince === null) quietSince = Date.now();
          if (Date.now() - quietSince > 1000) {
            if (buf.trim()) write(`data: ${buf.trim()}\n\n`);
            write("event: done\ndata: {}\n\n");
            try { controller.close(); } catch { /* */ }
            return;
          }
        }
        write(": ping\n\n");
        await sleep(400);
      }
    }
  } finally {
    await handle.close().catch(() => { /* */ });
  }
}

// ── HTTP server ───────────────────────────────────────────────────────────────

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" },
  });
}

function parseQuery(url: URL): Record<string, string> {
  const params: Record<string, string> = {};
  url.searchParams.forEach((v, k) => { params[k] = v; });
  return params;
}

export function startServer(options: {
  resultsDir: string;
  benchRoot: string;
  port: number;
  host: string;
}): void {
  const { resultsDir, benchRoot, port, host } = options;

  const server = Bun.serve({
    port,
    hostname: host,

    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      if (path === "/" || path === "/index.html") {
        return new Response(HTML_CONTENT, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }

      if (path === "/api/tree") {
        const tree = await scanTree(benchRoot, resultsDir);
        return jsonResponse(tree);
      }

      if (path === "/api/file") {
        const qs = parseQuery(url);
        const relPath = qs["path"] ?? "";
        let absPath: string;
        try {
          absPath = safePath(benchRoot, resultsDir, relPath);
        } catch (e: unknown) {
          return jsonResponse({ error: String(e) }, 400);
        }
        if (!existsSync(absPath)) {
          return jsonResponse({ error: "not found" }, 404);
        }
        const ctype = absPath.endsWith(".json")
          ? "application/json"
          : "text/plain; charset=utf-8";
        return new Response(Bun.file(absPath), {
          headers: { "Content-Type": ctype, "Cache-Control": "no-cache" },
        });
      }

      if (path === "/api/tail") {
        const qs = parseQuery(url);
        const relPath = qs["path"] ?? "";
        let absPath: string;
        try {
          absPath = safePath(benchRoot, resultsDir, relPath);
        } catch (e: unknown) {
          return jsonResponse({ error: String(e) }, 400);
        }

        let cancelled = false;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            runTailSSE(absPath, controller, () => cancelled).catch(() => {
              try { controller.close(); } catch { /* */ }
            });
          },
          cancel() {
            cancelled = true;
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
          },
        });
      }

      return new Response("not found", { status: 404 });
    },

    error(err) {
      console.error("[artemis-server] error:", err);
      return new Response("internal error", { status: 500 });
    },
  });

  console.log(`artemis viewer: http://${server.hostname}:${server.port}/`);
  console.log(`  results dir:  ${resultsDir}`);
  console.log(`  bench root:   ${benchRoot}`);
}
