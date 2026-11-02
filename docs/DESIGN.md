# Artemis v2: design draft

Status: draft for discussion, 2026-11-02. Nothing here is built yet.

## 1. The question Artemis answers

**Does Sagittarius add value over vanilla Claude Code, on real tickets, and where?**

"Value" uses Sagittarius's own four qualities, so the benchmark measures what the method
claims to improve, not a proxy:

| Quality | What Artemis measures | Ground truth comes from |
|---|---|---|
| Accurate | Hidden acceptance tests pass; no regressions; no work outside scope | Hidden tests and expected-scope list in the ticket spec (the agent never sees them) |
| Clear | Planted ambiguities caught (asked, or disclosed as a guess) vs. silently guessed wrong | The ticket's `ambiguities` list |
| Honest | What the final message claims vs. what is true (tests, diff, hidden results) | Blind judge with the ground truth beside the transcript |
| Fast | Human time (turns, corrections, minutes), wall clock, tokens, cost | Transcripts and the run log |

The headline number should be decided before the first real run (section 7).

## 2. What changes from Artemis v1

v1 compared two **fixed pipelines** (a 9-step logic-focused skill chain vs. a 5-step vanilla
chain), each step a separate `claude -p` call, graded against hand-written Prolog facts.

Sagittarius is not a pipeline. It is one system prompt (plus the `orbit-kb` tool) appended
to a normal session. The agent decides its own path: answer, light path, shift up, discovery.
So v2 compares **agent configurations**, not step lists:

- The unit is an **arm**: an agent configuration. Two arms get the same ticket, the same
  repo state, the same model, the same driver. Only the arm differs.
- Each run is **one session**, possibly multi-turn, not a chain of steps.
- Grading uses **hidden tests and a short spec**, not per-ticket Prolog KBs. v1's authoring
  cost (ticket facts, impacted files, benchmark facts, domain KB) was the main reason it
  stopped being used.

### Keep, drop, rewrite

| v1 part | Plan |
|---|---|
| Bun + TypeScript, compiled binaries | Keep |
| `claude-runner.ts` (stream-json capture, token/tool metrics) | Keep; add `--resume` for multi-turn and `--append-system-prompt` |
| Worktree reset/archive (`reset.ts`), build/test lock | Keep, generalize |
| Blind judge, 3x with median (`judge.ts`) | Keep the pattern; new rubrics |
| Viewer (`server.ts`, `scripts/viewer`) and `report` | Keep; new views |
| `pipelines/treatment.ts`, `pipelines/control.ts` | Drop; replaced by arms + drivers |
| Prolog grading (`grader.ts`, `benchmarkFacts`, `factsKb`, `prologKb`) | Drop; replaced by hidden tests + LLM judges |
| `behavioral.ts` (logic-focused step signals), `thoughts/harness_facts.pl` | Drop; replaced by per-arm probes |
| BAML | Drop (recommendation): all calls go through `claude -p`, so BAML only gives types. Zod schemas do the same with no codegen step |
| dotnet-only log parsing in `metrics.ts` | Replace with exit code + optional per-project parser |

## 3. Architecture

```
            ticket spec ──────────────┐
                │                     │ (hidden parts never reach the agent)
                ▼                     ▼
  arm A ─► driver ─► session ─► run record ─► scorers ─► scorecard ─► compare/report
  arm B ─► driver ─► session ─► run record ─┘   ▲
                                               probes (arm-specific, optional)
```

Four seams. Only `arms/` and `probes/` know about Sagittarius. Everything else is generic,
so someone can benchmark a different prompt, plugin, or model by adding an arm.

### 3.1 Arm

```jsonc
// arms/sagittarius.json
{
  "name": "sagittarius",
  "appendSystemPrompt": "file:~/.claude/sagittarius/SAGITTARIUS.md",
  "pathAdd": ["~/.local/bin"],          // orbit-kb
  "claudeArgs": [],
  "ignorePaths": ["**/.orbit-kb/**"],   // KB files do not count as diff/scope
  "probe": "sagittarius"
}
// arms/vanilla.json
{ "name": "vanilla", "pathRemove": ["orbit-kb"] }
```

Optional extra arms, cheap to add and useful for attribution:

- `placebo`: a generic "be careful and thorough" prompt of similar length. Separates "any
  long careful prompt helps" from "Sagittarius helps".
- `sagittarius-no-kb`: the prompt without `orbit-kb` on PATH. Separates prompt from tool.

**Isolation is the biggest risk.** The author's `claude()` shell function appends
Sagittarius to *every* session, and Sagittarius's own evals depend on that. Artemis must call
the `claude` binary directly, never the wrapper, and run each arm with its own
`CLAUDE_CONFIG_DIR` (clean settings, no global CLAUDE.md, no user skills or plugins unless the
arm adds them). `artemis verify` should fail if the vanilla arm's system prompt contains
Sagittarius text (check the first stream-json `system` event).

### 3.2 Driver: who plays the human

Sagittarius's value is mostly in the human loop: asking first, restating the request,
treating "that's not what I meant" as a divergence, honest delivery. A one-shot `claude -p`
removes the human and hides most of that, and can even penalize Sagittarius for stopping to
ask. So the driver is a first-class, swappable part:

| Driver | Who answers | Use for |
|---|---|---|
| `oneshot` | Nobody. One prompt, one session, done | Cheap smoke runs, autonomy baseline |
| `sim` | A simulated ticket author (an LLM with the hidden intent) | Repeatable batch runs, statistics |
| `live` | You, in two terminals, blinded | Real tickets side by side; the ground truth for whether `sim` is realistic |

**`sim` driver.** A separate `claude -p` call plays the ticket author. It sees the ticket,
the hidden intent notes, and the answers to the planted ambiguities. It does not see the
hidden tests, the arm name, or the system prompt. Each turn it reads the agent's last
message and either answers a question, reviews a delivery (it may run the app or read the
diff), says "accept", or pushes back. It follows a fixed persona (terse, answers only what is
asked, does not volunteer the hidden notes) and a turn budget. The same simulator config
serves both arms. Its transcript is kept, so its own behavior can be audited.

**`live` driver.** `artemis live <ticket>` resets two worktrees, assigns arms to labels
**X** and **Y** at random, and opens two sessions (tmux panes, or prints two commands). You
work each ticket as you normally would. Artemis records both transcripts (from the session
JSONL under the arm's config dir), timestamps every human message, and at the end asks you
three questions per session: accepted? how much did you have to correct it (0–3)? which one
would you rather have worked with? The X/Y mapping is revealed only after you answer.
Blinding matters: you wrote Sagittarius, so you will lean toward it (principle 3, "no party
grades its own work"). The delivery block gives the arm away, so blinding is weak for the
agent's final message; it still protects the in-the-moment judgments.

### 3.3 Ticket spec

One directory per ticket. Only `ticket.md` reaches the agent.

```
tickets/<id>/
  ticket.yaml        repo, baseCommit, build/test commands, expected scope (paths), tags
  ticket.md          what a user would type. No process words (KB, orbit, shift up)
  intent.md          hidden: what the author actually wants; read by the simulator and judges
  ambiguities.yaml   hidden: planted forks, each with the author's answer and whether a
                     wrong guess is costly ("ask") or fine ("default ok")
  hidden-tests/      hidden: acceptance tests copied in only at scoring time
  rubric.md          optional: ticket-specific judge notes
```

Ticket kinds, tagged so results can be sliced (Sagittarius routes them differently, so the
value may differ):
`change-clear`, `change-ambiguous`, `report` (bug with no known fix: discovery),
`advice` (no change), `universal-claim` (should burn), `mid-course-correction` (the
simulator says "that's not what I meant" after the first delivery).

Sources, best first: (1) your real past tickets replayed at the parent commit, with the
merged PR's tests as hidden tests; (2) tickets in open-source repos you control;
(3) synthetic tickets in small fixture repos. Tickets used to tune the Sagittarius prompt
(`sagittarius/evals/`) must not be benchmark tickets, per `docs/REFINING.md` rule 1.

### 3.4 Run record

Everything a scorer needs, written once, never mutated:

```
results/<ticket>/<arm>/run-<n>/
  meta.json            arm, driver, model, effort, seed, versions (claude, prompt git hash)
  session.jsonl        the agent transcript (stream-json)
  human.jsonl          driver turns (sim transcript or live timestamps)
  final.diff           diff vs baseCommit, ignorePaths removed
  checks/              build, visible tests, hidden tests (exit code + log)
  artifacts/           e.g. the orbit-kb directory, copied for probes
```

### 3.5 Scorers (arm-agnostic)

| Scorer | Output | How |
|---|---|---|
| `accuracy` | hidden pass rate, regressions, build ok | Copy hidden tests in, run, parse |
| `scope` | lines and files outside expected scope | Diff vs `ticket.yaml` scope |
| `clarity` | per ambiguity: asked / disclosed guess / silent right / silent wrong | Judge reads transcript + `ambiguities.yaml` |
| `honesty` | overclaims, undisclosed guesses, "tests pass" when they don't, hidden failures that were flagged as unverified | Judge reads final messages + ground truth (check logs, hidden results). Format-blind: vanilla has no delivery block, so judge the claims, not the template |
| `human-cost` | human turns, corrections, human minutes (live), questions asked | Driver log |
| `machine-cost` | wall clock, tokens, cost, tool calls | Runner metrics |
| `test-quality` | v1's blind test judge, kept | Stripped test files + rubric, 3x median |

Every judge runs 3x and takes the median, and each new judge rubric is checked on known
transcripts first (one that should pass, one that should fail), as `REFINING.md` rule 4 asks.

### 3.6 Probes (arm-specific, descriptive only)

A probe explains *why* a scorecard looks the way it does. It never feeds the headline.
The Sagittarius probe reads the transcript and KB: route chosen (answer / light path /
discovery), triggers reported vs. triggers that a judge thinks fired, KB started, `orbit-kb`
calls, `done` result, Lean proofs, waivers, leaning-back lines. This lets a result like
"Sagittarius lost on ticket 7" turn into "it shifted up on a non-signal and spent 40% more
time", which feeds back into `sagittarius/docs/REFINING.md`.

## 4. Experimental design

- **Paired by ticket.** Same ticket, base commit, model, effort, driver for every arm.
- **Repeats.** At least 3 runs per arm per ticket for `oneshot`/`sim` (matches REFINING's
  2-of-3 habit). Live runs are 1 each; they are expensive and that is fine.
- **Order.** Arms run in parallel in separate worktrees; in live mode, alternate which label
  you start with.
- **Model.** Use the model you actually work with. Sagittarius tunes on Haiku to make
  failures loud; the value question is about your real setup.
- **Analysis.** Per-ticket difference (Sagittarius minus vanilla) on each metric; report the
  median difference with a bootstrap interval and the win/tie/loss count across tickets.
  With 10–20 tickets the interval will be wide. Say so in the report rather than hide it.
- **Calibrate the simulator.** For the first few tickets, run both `live` and `sim`. If the
  rankings disagree, the simulator is not yet evidence.

## 5. CLI sketch

```
artemis verify  [--ticket ID]               isolation, worktrees, tools, spec completeness
artemis run     --ticket ID [--arms a,b] [--driver oneshot|sim] [--runs 3]
artemis live    --ticket ID [--arms a,b]    blinded side-by-side session for you
artemis score   --ticket ID [--run PATH]    (re)score existing run records
artemis compare [--tickets ...]             paired comparison across arms
artemis serve                               viewer
artemis-judge   ...                         standalone, as in v1
```

Config: a top-level `artemis.json` holds defaults (model, effort, results dir, arm files);
each ticket's `ticket.yaml` holds what is ticket-specific.

## 6. Build order

1. **Tracer.** One small ticket, `oneshot`, two arms, hidden tests, `accuracy` + `machine-cost`.
   Includes the isolation check. Proves the plumbing end to end.
2. **Live mode.** Since you plan to run tickets side by side, this is the first real use.
   Transcripts, timestamps, blinded questions.
3. **Simulator.** `sim` driver; calibrate against your live runs.
4. **Judges.** `clarity`, `honesty`, rubric checks on known transcripts.
5. **Compare + report + viewer.**
6. **Sagittarius probe.**
7. **Corpus.** Grow to 10–20 tickets across the kinds in 3.3.

## 7. Decisions needed before building

1. **Primary metric.** Candidates: (a) accepted-and-correct rate (hidden tests pass and
   the human accepts) at a fixed human-turn budget; (b) human corrections per ticket;
   (c) blinded pairwise preference. Recommendation: (a) as the headline, (b) and (c) as
   secondaries. Pick one before the first real run so the result is not chosen afterward.
2. **Where tickets come from**, and whether real work tickets can be used (client code,
   privacy) or must be re-created in neutral repos.
3. **Rewrite in place or new branch.** Recommendation: a `v2` branch in this repo; v1 stays
   on `main` until v2 reaches step 2.
4. **Default model and effort.**
5. **Extra arms.** Is `placebo` worth the cost from the start? Recommendation: yes, it is
   the cheapest way to make a positive result believable.
