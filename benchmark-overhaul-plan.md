# Artemis Benchmark Overhaul Plan

## Overview

**Goal:** Replace `scripts/benchmark.sh` with `artemis` — a general-purpose, standalone binary harness for benchmarking the logic-focused plugin against a vanilla research-plan-implement pipeline on any code implementation ticket.

**Distribution:** `bun compile` → one or more standalone binaries (no Node.js, no bun runtime required at target)

**LLM interface:** `claude -p` subprocess (no API keys needed at harness level; claude CLI manages its own auth; env vars pass through automatically)

---

## Current Harness (`benchmark.sh`) — Summary

The existing harness is a 3,430-line bash orchestrator that:

- Takes a ticket ID and an action (`run` / `reset` / `grade`)
- Hard-codes worktree paths, base commit, and model identifiers
- Runs **treatment** (7 steps: hypothesize → prove → translate-tests → implement → complete → enhance → review) and **control** (5 steps: plan → implement → complete → enhance → review) in parallel
- Uses a filesystem `mkdir` lock to serialize dotnet build/test against a shared PostgreSQL instance
- After each polish pass spawns an independent **grader** (Sonnet, asserts against Prolog KB) and **3× blind judge** (Sonnet, scores test quality, median taken)
- Captures full `--output-format stream-json` transcripts to `results/<ticket>/<method>/`
- Computes a **scope-adjusted pass rate** (pass_rate − penalty for overscoped diffs)
- Produces a human review markdown aggregating all grader/judge tables

Key coupling to Delta Dental: hard-coded `WT_ROOT`, `BASE_COMMIT`, `CLAUDE.md` content, dotnet build/test commands, PostgreSQL test database.

---

## Design Goals

1. **General-purpose** — any codebase, any build/test command, configurable per run
2. **Standalone** — single `bun compile`d binary, or a small set of binaries
3. **Type-safe** — BAML schemas drive all structured LLM output; TypeScript throughout
4. **Composable** — grader and judge runnable independently for post-hoc analysis
5. **No API key coupling** — all LLM calls go through `claude -p` subprocess
6. **Env passthrough** — `Bun.spawn` inherits `process.env` by default; artemis will also explicitly spread it (plus any `--env` overrides) to be deterministic
7. **Reproducible** — config file pins model, effort, base commit, commands; results are versioned by timestamp

---

## Technology Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript | Type safety, ecosystem, BAML codegen target |
| Runtime / build | Bun | Single-binary compile, fast spawn, native TS |
| Schema / prompt types | BAML | Structured output typing without API coupling |
| CLI parsing | `bunx @clack/prompts` + manual args | Lightweight, no heavy framework |
| Structured output validation | BAML-generated types + Zod (fallback) | BAML handles partial/malformed LLM JSON |
| Process concurrency | `Promise.all` + in-process `Mutex` | Replaces bash `&` + mkdir lock |

---

## BAML Usage

BAML provides **schema definitions** and **TypeScript code generation**. We do **not** use BAML's built-in LLM clients (those require direct API access). Instead:

1. Define structured output schemas as BAML `class` types (`GradingResult`, `JudgeResult`, `StepMeta`, etc.)
2. Run `baml-cli generate` → TypeScript interfaces in `baml_client/`
3. In `ClaudeRunner`, parse `claude -p --output-format stream-json` output and validate against BAML-generated types using BAML's `Deserializer` or Zod schemas derived from the same source

The `clients.baml` scaffold (GPT-5, Anthropic direct clients) is replaced with a **`ClaudeSubprocess`** client stub — only present for BAML tooling compatibility; actual calls bypass it.

---

## Binary Layout

```
artemis          — orchestrator CLI  (run / reset / grade subcommands)
artemis-grader   — standalone grader (can be called by orchestrator or independently)
artemis-judge    — standalone judge  (blind test-quality scorer, 3× parallel by default)
```

Keeping grader and judge as separate binaries allows:
- Distributed grading (run grader on a different machine)
- Re-grading historical results without re-running the full pipeline
- Judge can be called with any test directory, decoupled from implementation

All three share the same source; separate entry points in `src/`:
- `src/main.ts` → `artemis`
- `src/grader-main.ts` → `artemis-grader`
- `src/judge-main.ts` → `artemis-judge`

---

## Project Structure

```
artemis/
├── baml_src/
│   ├── generators.baml        — TypeScript output config
│   ├── clients.baml           — Stub client (subprocess model, not used directly)
│   ├── schemas.baml           — GradingResult, JudgeResult, StepMeta, BenchmarkConfig
│   └── prompts.baml           — Prompt templates (reference; actual calls use ClaudeRunner)
├── src/
│   ├── main.ts                — artemis CLI entry (run/reset/grade)
│   ├── grader-main.ts         — artemis-grader entry
│   ├── judge-main.ts          — artemis-judge entry
│   ├── commands/
│   │   ├── run.ts             — orchestrate both pipelines
│   │   ├── reset.ts           — archive results, git reset worktrees, re-apply permissions
│   │   └── grade.ts           — re-grade existing worktree state
│   ├── pipelines/
│   │   ├── treatment.ts       — 7-step logic-focused pipeline
│   │   └── control.ts         — 5-step vanilla pipeline
│   ├── runners/
│   │   ├── claude-runner.ts   — Bun.spawn wrapper for `claude -p`, stream-json parser
│   │   ├── grader.ts          — grader logic (asserts Prolog KB, scope-adjusted scoring)
│   │   └── judge.ts           — 3× parallel judge, median aggregation
│   ├── config.ts              — artemis.json loader + validation
│   ├── results.ts             — results directory I/O, pass snapshot writer
│   ├── pg-lock.ts             — in-process Mutex for shared PostgreSQL
│   ├── permissions.ts         — worktree .claude/settings.local.json patcher
│   └── scoring.ts             — scope-adjusted pass rate formula
├── benchmark-overhaul-plan.md — this file
├── package.json
├── tsconfig.json
├── .gitignore
└── results/                   — gitignored; symlink or config points here per benchmark
```

---

## Configuration Model

Per-benchmark config lives in `artemis.json` (passed via `--config` or auto-discovered):

```json
{
  "ticket": "./thoughts/ticket.md",
  "impactedFiles": "./thoughts/impacted-files.md",
  "factsKb": "./thoughts/ticket-impact_facts.pl",
  "prologKb": "./prolog_kb/",
  "benchmarkFacts": "./thoughts/benchmark-facts.pl",
  "testRubric": "./thoughts/test-quality-rubric.md",
  "controlWorktree": "/abs/path/to/control-worktree",
  "treatmentWorktree": "/abs/path/to/treatment-worktree",
  "buildCommand": "dotnet build",
  "testCommand": "dotnet test ApiTest/",
  "baseCommit": "cc6eb504c",
  "model": "claude-sonnet-4-6",
  "effort": "medium",
  "resultsDir": "./results",
  "diffBaselineLines": 300,
  "scopePenaltyWeight": 0.25
}
```

CLI surface:

```
artemis run   [--config artemis.json] [--ticket <id>] [--dry-run]
artemis reset [--config artemis.json] [--ticket <id>]
artemis grade [--config artemis.json] [--ticket <id>] [--pass <1-4>]

artemis-grader --results-dir ./results/2312/treatment --pass 2 --facts ./thoughts/benchmark-facts.pl
artemis-judge  --test-dir ./results/2312/treatment/pass-2/judge-inputs --rubric ./thoughts/test-quality-rubric.md
```

---

## Pipeline Design

### Treatment (9 steps — V3 atomized pipeline)

Seven logical stages (skills) + two shared polish passes. `close-world` is not a
pipeline step — the harness pre-stages `thoughts/existing-world.pl` via `artemis reset`.

| Step | Name | Skill | Output artifact |
|---|---|---|---|
| 01 | decompose-proposition | `logic-focused:decompose-proposition` | `thoughts/hypothesis.pl`, `thoughts/decompose-proposition.md` |
| 02 | model-obligations | `logic-focused:model-obligations` | `thoughts/target-world.pl`, `thoughts/model-obligations.md` |
| 03 | prove-invariants | `logic-focused:prove-invariants` | `thoughts/proof_results.md`, `thoughts/lean_proof_results.pl` |
| 04 | instantiate-properties | `logic-focused:instantiate-properties` | skipped `.cs` test files, `thoughts/instantiate-properties.md` |
| 05 | realize-specification | `logic-focused:realize-specification` | code + commit; **abstention gate** |
| 06 | measure-entailment | `logic-focused:measure-entailment` | `thoughts/adherence_facts.pl`, `thoughts/adherence_report.md` |
| 07 | complete | shared polish prompt | code + commit |
| 08 | enhance | shared polish prompt | code + commit |
| 09 | review | shared polish prompt | code + commit |

Abstention: if realize-specification (step 05) exits non-zero (build/test fail), write
`abstained.json` with `self_healed: false`; continue to complete/enhance/review.
If a later step passes build+test, set `self_healed: true` with `healed_at_step`.

measure-entailment (step 06) runs even if realize-specification abstained — measuring
what was (or was not) implemented is still informative for behavioral analysis.

### Control (5 steps)

| Step | Name | Prompt | Output artifact |
|---|---|---|---|
| 01 | plan | TDD plan prompt | `thoughts/plan.md` |
| 02 | implement | follow plan prompt | code + commit |
| 03 | complete | shared polish prompt | code + commit |
| 04 | enhance | shared polish prompt | code + commit |
| 05 | review | shared polish prompt | code + commit |

Control uses `--disable-slash-commands` flag on `claude -p` to block skill invocation.

### Grading passes

After steps implement / complete / enhance / review on each pipeline, spawn grader + 3× judge in parallel. Grader examines code; judge examines only stripped test files.

---

## ClaudeRunner — Subprocess Protocol

```typescript
// src/runners/claude-runner.ts
interface RunOptions {
  prompt: string;
  cwd: string;                   // worktree path
  model?: string;                // default: from config
  effort?: string;               // default: "medium"
  disableSlashCommands?: boolean;
  env?: Record<string, string>;  // merged with process.env
}

interface RunResult {
  exitCode: number;
  transcript: StreamJsonLine[];  // parsed JSONL
  finalMessage: string;          // last assistant turn text
  durationMs: number;
}
```

Bun spawn call:

```typescript
const proc = Bun.spawn(
  ['claude', '-p', opts.prompt,
   '--model', opts.model,
   '--effort', opts.effort,
   '--permission-mode', 'auto',
   '--output-format', 'stream-json',
   '--verbose',
   ...(opts.disableSlashCommands ? ['--disable-slash-commands'] : [])],
  {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },  // explicit passthrough
    stdout: 'pipe',
    stderr: 'pipe',
  }
);
```

The stream-json JSONL is read line-by-line, written to `step-NN-name.stream.jsonl`, and the final assistant turn text is extracted for structured output parsing.

---

## Scoring

Scope-adjusted pass rate (ported from bash, now typed):

```typescript
// src/scoring.ts
export function scopeAdjustedPassRate(
  passRate: number,
  diffLines: number,
  scopeAdherence: number,        // 0–5 grader score
  baselineLines = 300,
  penaltyWeight = 0.25,
): ScopeAdjustedResult {
  const excessRatio = Math.max(0, diffLines - baselineLines) / Math.max(diffLines, 1);
  const scopeDeficit = (5 - scopeAdherence) / 5;
  const penalty = scopeDeficit * excessRatio * penaltyWeight;
  const adjusted = Math.max(0, passRate - penalty);
  return { excessRatio, scopeDeficit, penalty, adjusted };
}
```

---

## BAML Schemas (to define in `baml_src/schemas.baml`)

```
class Expectation {
  text string
  passed bool
  evidence string
}

class GradingSummary {
  passed int
  failed int
  total int
  pass_rate float
}

class ScopeAdjustmentDetail {
  scope_adherence int
  diff_lines int
  excess_ratio float
  scope_deficit float
  penalty float
}

class GradingResult {
  expectations Expectation[]
  summary GradingSummary
  scope_adherence int
  scope_adjusted_pass_rate float
  scope_adjustment_detail ScopeAdjustmentDetail
  claims string[]
  eval_feedback EvalFeedback
}

class JudgeDimension {
  score int
  justification string
}

class JudgeResult {
  dimensions map<string, JudgeDimension>
  total int
  overall_assessment string
}

class StepMeta {
  step_name string
  duration_ms int
  exit_code int
  diff_stat string
}
```

---

## Migration from `benchmark.sh`

| Component | Current | Artemis |
|---|---|---|
| Language | bash | TypeScript/Bun |
| Invocation | `scripts/benchmark.sh 2312 run` | `artemis run --config artemis.json` |
| LLM calls | `claude -p` subprocess | `ClaudeRunner` (same subprocess, typed) |
| Structured output | `jq` + Python parsing | BAML-generated types + Zod validation |
| Concurrency | bash `&` + mkdir lock | `Promise.all` + in-process Mutex |
| Hard-coded paths | `WT_ROOT`, ticket IDs | `artemis.json` config file |
| Build/test | `dotnet build && dotnet test` | configurable `buildCommand` / `testCommand` |
| Scoring | Python inline | `src/scoring.ts` (same formula, typed) |
| Permissions patch | `apply-worktree-permissions.py` | `src/permissions.ts` |
| Metrics extraction | `extract-metrics.py` | `src/metrics.ts` |
| Distribution | bash script (needs claude CLI in PATH) | standalone binary (needs claude CLI in PATH) |

**Files to move into `artemis/`:**
- `scripts/apply-worktree-permissions.py` → ported to `src/permissions.ts`
- `scripts/extract-metrics.py` → ported to `src/metrics.ts`
- `scripts/benchmark.sh` → kept in `scripts/` as reference until TypeScript port is validated

**Files that stay at `bench/` level (domain data, not harness):**
- `thoughts/` — ticket docs, facts KBs, rubric
- `prolog_kb/` — domain model Prolog KB
- `results/` — gitignored benchmark run outputs

---

## Implementation Phases

### Phase 0 — Model existing harness (current)
- Translate `benchmark.sh` into Prolog KB via `logic-focused:translate-to-prolog`
- Captures invariants, step ordering, scoring formulas, state transitions for use in Phase 1 design

### Phase 1 — BAML schemas + project scaffold
- Define BAML schemas for all structured outputs
- Replace `clients.baml` scaffold with `ClaudeSubprocess` stub + schema-only workflow
- Set up `tsconfig.json`, `package.json` (bun compile targets), `.gitignore`

### Phase 2 — `ClaudeRunner` + `scoring.ts`
- Implement subprocess runner with stream-json parser
- Port scope-adjusted scoring formula
- Port metrics extractor

### Phase 3 — Grader + Judge binaries
- `artemis-grader`: replicate grader logic (swipl assertions, scope scoring, JSON output)
- `artemis-judge`: 3× parallel judge, median aggregation, stripped test inputs

### Phase 4 — Pipelines
- Treatment pipeline (7 steps, abstention/self-heal)
- Control pipeline (5 steps, `--disable-slash-commands`)
- Per-pass grader+judge dispatch

### Phase 5 — Orchestrator CLI
- `artemis run` / `reset` / `grade` subcommands
- `artemis.json` config loading
- Results directory I/O, history archival, human-review generation
- Postgres mutex (in-process)

### Phase 6 — `bun compile` + validation
- Build all three binaries
- Verify env passthrough (no `env` override → inherits `process.env`)
- Smoke test against Delta Dental benchmark (one ticket, grade-only)
- Verify results parity with `benchmark.sh` outputs

---

## Open Questions

1. **BAML `Deserializer` without BAML client** — Can we use BAML's TypeScript `Deserializer` standalone (without going through `b.FunctionName()`)? If not, we fall back to Zod schemas generated from BAML class definitions. Worth confirming during Phase 1.

2. **`claude -p` env passthrough** — Bun's default behavior inherits `process.env` when no `env` key is passed to `Bun.spawn`. We will verify this in Phase 2 with a smoke test.

3. **swipl dependency for grader** — Current grader shells out to `swipl` to query `benchmark-facts.pl`. In the Artemis grader, we can either (a) keep the `swipl` subprocess call (simple, same behavior) or (b) embed a Prolog evaluator in TypeScript. Recommend (a) for Phase 3.

4. **Single binary vs. three** — If the three entry points produce large binaries (BAML + Bun runtime embedded), consolidate into one binary with subcommands: `artemis grader ...` / `artemis judge ...`. Decide after Phase 6 size check.
