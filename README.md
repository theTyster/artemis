# Artemis

![Artemis: does formal scaffolding make AI-written code better on real tickets?](docs/banner.svg)

Benchmark harness for comparing a **logic-focused** AI implementation pipeline against a **vanilla** (plan-implement-polish) pipeline on any code ticket.

Artemis runs both pipelines in parallel against isolated git worktrees, grades each implementation pass against a Prolog facts KB, scores test quality with a blind judge, and produces a scope-adjusted pass rate and human-review report.

The treatment arm is moving to [Sagittarius](https://thetyster.github.io/sagittarius/): a discovery orbit, a GO vote, then a build orbit. The control arm stays a single research and plan step followed by implementation.

![Treatment: Sagittarius's discovery and build orbits. Control: research and plan, then implement.](docs/pipelines.svg)

More of the author's work: [portfolio.thetyster.dev](https://portfolio.thetyster.dev/#work/artemis).

---

## Prerequisites

| Tool | Purpose |
|------|---------|
| [Bun](https://bun.sh) ≥ 1.3 | Runtime and compiler |
| [BAML CLI](https://docs.boundaryml.com) | TypeScript codegen from `baml_src/` |
| [`claude` CLI](https://claude.ai/download) | All LLM calls run as subprocesses |
| `git` | Worktree management and diff operations |
| `swipl` (SWI-Prolog) | Grader Prolog KB queries |
| Your build toolchain | e.g. `dotnet`, `pytest`, `go test` — whatever `buildCommand`/`testCommand` point to |

---

## Install

```sh
git clone https://git.mylegendary.quest/twizzay/artemis.git
cd artemis
bun install
bun run compile      # produces dist/artemis, dist/artemis-grader, dist/artemis-judge
```

Add `dist/` to your `PATH`, or invoke via `./dist/artemis`.

---

## Quick Start

1. Create two git worktrees for your ticket (one for treatment, one for control), both reset to the same base commit.
2. Populate a `thoughts/` directory alongside your config with the required input artifacts (see [Config](#config)).
3. Copy `artemis.example.json` → `artemis.json` and fill in the paths.
4. Run:

```sh
artemis verify   # pre-flight checks — KB constraints, input files, worktrees, skills
artemis reset    # archive old results, reset worktrees to baseCommit, stage input files
artemis run      # run both pipelines and grade all passes
artemis serve    # open the observability UI at http://localhost:8765/
artemis report   # generate human-review markdown
```

---

## CLI Reference

```
artemis verify     [--config artemis.json] [--ticket <id>]
artemis run        [--config artemis.json] [--ticket <id>] [--dry-run]
artemis reset      [--config artemis.json] [--ticket <id>]
artemis grade      [--config artemis.json] [--ticket <id>] [--pipeline treatment|control] [--pass <N>] [--to-ref <commit>]
artemis report     [--config artemis.json] [--ticket <id>]
artemis behavioral [--config artemis.json] [--ticket <id>] [--verbose]
artemis serve      [--results <dir>] [--port 8765] [--host 127.0.0.1]
```

| Flag | Description |
|------|-------------|
| `--config` | Path to `artemis.json` (default: auto-discover by walking up from cwd) |
| `--ticket` | Ticket ID, e.g. `2312` (auto-derived from config directory name if omitted) |
| `--dry-run` | Print what would happen without executing (`run` only) |
| `--pipeline` | `treatment` or `control` (`grade` only, default: `treatment`) |
| `--pass` | Pass number 1–4 (`grade` only, default: `1`) |
| `--to-ref` | Diff against a specific commit instead of HEAD (`grade` only) |
| `--verbose` | Dump full behavioral JSON (`behavioral` only) |
| `--no-measure` | Skip build/test/grade/judge — observe pipeline process only |
| `--no-control-group` | Skip the control pipeline |
| `--no-treatment-group` | Skip the treatment pipeline |

Standalone binaries for post-hoc analysis:

```sh
artemis-grader --results-dir ./results/2312/treatment --pass 2 --facts ./thoughts/benchmark-facts.pl
artemis-judge  --test-dir ./results/2312/treatment/pass-2/judge-inputs --rubric ./thoughts/test-quality-rubric.md
```

---

## Config

Config is read from `artemis.json`. All path values are resolved relative to the config file's directory unless they start with `/`.

See [`artemis.example.json`](artemis.example.json) for a fully annotated template.

### Required fields

| Field | Description |
|-------|-------------|
| `ticket` | Path to ticket description markdown |
| `impactedFiles` | Path to impacted-files markdown |
| `factsKb` | Path to ticket-impact Prolog facts (`.pl`) |
| `prologKb` | Path to domain Prolog KB directory |
| `benchmarkFacts` | Path to benchmark grading facts (`.pl`) |
| `testRubric` | Path to test-quality rubric markdown |
| `baseCommit` | Git commit SHA both worktrees are reset to for diffs |
| `resultsDir` | Where to write pass snapshots and transcripts |

### Optional fields

| Field | Default | Description |
|-------|---------|-------------|
| `controlWorktree` | — | Absolute path to control worktree (required unless `noControlGroup`) |
| `treatmentWorktree` | — | Absolute path to treatment worktree (required unless `noTreatmentGroup`) |
| `buildCommand` | — | Shell command to build; absence implies `noMeasure` |
| `testCommand` | — | Shell command to run tests |
| `testDir` | `"Test"` | Path relative to worktree root where test files live |
| `model` | `"claude-sonnet-4-6"` | Claude model for all pipeline steps |
| `effort` | `"medium"` | `low` / `medium` / `high` |
| `diffBaselineLines` | `300` | Lines-changed threshold for scope penalty |
| `scopePenaltyWeight` | `0.25` | Penalty multiplier for over-scoped diffs |
| `noMeasure` | `false` | Skip build/test/grade/judge |
| `noControlGroup` | `false` | Skip control pipeline |
| `noTreatmentGroup` | `false` | Skip treatment pipeline |
| `treatmentResetCommit` | — | Wave 2+: reset treatment worktree to this commit instead of `baseCommit` |
| `controlResetCommit` | — | Wave 2+: reset control worktree to this commit instead of `baseCommit` |
| `priorWaveTreatmentTargetWorld` | — | Wave 2+: path to previous wave's `target-world.pl`; staged as `existing-world.pl` |

---

## Pipelines

### Treatment (9 steps — logic-focused)

Runs the `logic-focused` Claude Code plugin skill chain, then shared polish passes.

| Step | Skill | Output |
|------|-------|--------|
| 01 decompose-proposition | `logic-focused:decompose-proposition` | `thoughts/hypothesis.pl` |
| 02 model-obligations | `logic-focused:model-obligations` | `thoughts/target-world.pl` |
| 03 prove-invariants | `logic-focused:prove-invariants` | `thoughts/lean_proof_results.pl` |
| 04 instantiate-properties | `logic-focused:instantiate-properties` | skipped test stubs |
| 05 realize-specification | `logic-focused:realize-specification` | code + commit |
| 06 measure-entailment | `logic-focused:measure-entailment` | `thoughts/adherence_facts.pl` |
| 07–09 complete / enhance / review | shared polish prompts | code + commits |

If step 05 fails build/test, an `abstained.json` is written (`self_healed: false`). If a later step passes, `self_healed: true` is set with `healed_at_step`.

### Control (5 steps — vanilla)

Runs with `--disable-slash-commands` so no skills are available.

| Step | Prompt | Output |
|------|--------|--------|
| 01 plan | TDD plan | `thoughts/plan.md` |
| 02–05 implement / complete / enhance / review | follow plan + polish | code + commits |

### Grading

After each pipeline pass, grader and 3× blind judge run in parallel. The grader asserts implementation correctness against `benchmarkFacts`; the judge scores test quality using only stripped test files and the rubric.

**Scope-adjusted pass rate:**
```
penalty = ((diffLines - baseline) / diffLines) × ((5 - scopeAdherence) / 5) × penaltyWeight
adjusted = passRate - penalty
```

---

## Results Layout

```
results/
└── <ticket>/
    ├── treatment/
    │   ├── pass-1/
    │   │   ├── step-01-decompose-proposition.stream.jsonl
    │   │   ├── ...
    │   │   ├── grader.json
    │   │   └── judge.json
    │   └── ...
    └── control/
        └── pass-1/
            └── ...
```

---

## Development

```sh
bun run build      # BAML codegen + typecheck
bun run typecheck  # typecheck only
bun run dev        # run from source (no compile step)
bun run compile    # build all three binaries to dist/
```

BAML schemas live in `baml_src/`; regenerate TypeScript types with `bun run baml:generate`. The `baml_client/` output directory is gitignored and must be regenerated after clone.
