// Treatment pipeline — V3 protocol (9 steps).
//
// Steps (mind-map skills/logic-focused.md, seven-stage atomized pipeline):
//   01 decompose-proposition
//   02 model-obligations
//   03 prove-invariants
//   04 instantiate-properties
//   05 realize-specification   ← abstention gate
//   06 measure-entailment      ← adherence scoring against hypothesis.pl
//   07 complete
//   08 enhance
//   09 review
//
// measure-entailment runs after realize-specification and before the polish passes.
// It extracts claims from the implemented codebase, scores them against hypothesis.pl
// (shared facts, gaps, contradictions, extensions), and writes:
//   thoughts/adherence_facts.pl   — per-claim Prolog facts with adherence verdicts
//   thoughts/adherence_report.md  — per-label and per-provenance breakdown
//
// Abstention: if realize-specification (step 05) exits non-zero, write
// abstained.json with self_healed: false; continue to complete/enhance/review.
// If a later step passes build+test, set self_healed: true with healed_at_step.

import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { runClaude, type TranscriptMetrics } from "../runners/claude-runner.js";
import { buildAndTestStateLock } from "../build-and-test-state-lock.js";
import { isNoMeasure } from "../config.js";
import {
  transcriptPath,
  writeAbstentionRecord,
  updateAbstentionRecord,
  type Pipeline,
} from "../results.js";
import { runCommand, parseBuildLog, parseTestLog, parseDiffStat } from "../metrics.js";
import type { ArtemisConfig } from "../config.js";

export interface StepResult {
  stepIndex: number;
  stepName: string;
  exitCode: number;
  durationMs: number;
  diffStat: string;
  tokenInput: number;
  tokenOutput: number;
  // Full transcript-level metrics (tool call breakdown, cache tokens, errors, etc.)
  // Extracted from the step's stream-json transcript by ClaudeRunner.
  // Mirrors the output of scripts/extract-metrics.py.
  transcriptMetrics?: TranscriptMetrics;
  abstained: boolean;
  // HEAD commit hash captured immediately after this step completes.
  // Used by the grader to reconstruct the per-pass diff rather than
  // diffing against the final HEAD (which would make all 4 grading
  // passes see the same final state).
  headCommit?: string;
}

const PIPELINE: Pipeline = "treatment";

export async function runTreatmentPipeline(
  config: ArtemisConfig,
  ticket: string,
): Promise<StepResult[]> {
  const wt = config.treatmentWorktree;
  const results: StepResult[] = [];
  let abstained = false;

  const readFile = (path: string) => readFileSync(path, "utf-8");
  const thoughtsDir = join(wt, "thoughts");

  // ----------------------------------------------------------------
  // Step 01 — decompose-proposition
  // ----------------------------------------------------------------
  {
    const stepName = "decompose-proposition";
    const stepIdx = 1;
    const ticketMd = readFile(config.ticket);

    // Large Prolog files are staged in thoughts/ and read by the skill from disk.
    // Do NOT inline existing-world.pl or ticket-impact_facts.pl — they can be
    // hundreds of kilobytes and would exhaust the model context window.
    // The skill's swipl sub-agent and file tools will load them directly from disk.
    const prompt = [
      `/decompose-proposition`,
      ``,
      `Ticket:`,
      ticketMd,
      ``,
      `The following files are staged in thoughts/ (read them from disk via tools):`,
      `  - thoughts/existing-world.pl   — Prolog KB of the existing system`,
      `  - thoughts/ticket-impact_facts.pl — per-ticket impact facts (file_impact, method_change, replaced_by, etc.)`,
      ``,
      `Use these files as the knowledge base for decomposition.`,
      `Apply the counterfactual lens: what in the existing world must become false,`,
      `and what new facts must become true, for this ticket to be implemented?`,
      ``,
      `For each claim, classify it as:`,
      `  - descriptive: true of the existing world`,
      `  - counterfactual: negated premise (must become false for the ticket goal)`,
      `  - prescriptive: obligation (must become true)`,
      ``,
      `Tag every negated premise with negation_provenance: absent | contradicts.`,
      `Output to thoughts/decompose-proposition.md and thoughts/hypothesis.pl`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Step 02 — model-obligations
  // ----------------------------------------------------------------
  {
    const stepName = "model-obligations";
    const stepIdx = 2;
    let decomposeResult = "";
    try { decomposeResult = readFile(join(thoughtsDir, "decompose-proposition.md")); } catch { /* missing */ }

    // existing-world.pl is large (19K+ lines) — do not inline. The skill reads it from disk.
    // hypothesis.pl contains the machine-readable claim_label/2 and negation_provenance/2 facts
    // produced by decompose-proposition. It is the authoritative structured input that tells
    // model-obligations exactly which facts are counterfactual (to remove) and which are
    // prescriptive (to assert). Reference by path so the skill can load it via swipl or Read.
    const prompt = [
      `/model-obligations`,
      ``,
      `Decomposition result (from decompose-proposition):`,
      decomposeResult,
      ``,
      `The following files are staged in thoughts/ — read them from disk:`,
      `  - thoughts/existing-world.pl  — Prolog KB of the existing system (base for target-world)`,
      `  - thoughts/hypothesis.pl      — machine-readable claim_label/2 and negation_provenance/2 facts`,
      `                                  from decompose-proposition; use these to identify which facts`,
      `                                  are counterfactual (must be removed) and which are prescriptive`,
      `                                  (must be asserted)`,
      ``,
      `Construct target-world.pl by:`,
      `1. Reading thoughts/existing-world.pl as the base`,
      `2. Removing all facts whose identifiers appear as counterfactual in hypothesis.pl`,
      `   (claim_label(Id, counterfactual)) — these are the negated premises that must become false`,
      `3. Asserting all prescriptive obligations from hypothesis.pl`,
      `   (claim_label(Id, prescriptive)) as Prolog facts`,
      `4. Propagating negation_provenance/2 tags from hypothesis.pl onto any removed/asserted facts`,
      `   so the provenance chain (absent | contradicts) is preserved in target-world.pl`,
      ``,
      `Output target-world.pl to thoughts/target-world.pl`,
      `Output obligations summary to thoughts/model-obligations.md`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Step 03 — prove-invariants
  // ----------------------------------------------------------------
  {
    const stepName = "prove-invariants";
    const stepIdx = 3;

    // target-world.pl and ticket-impact_facts.pl are on disk in thoughts/.
    // Do not inline large Prolog files — let the skill read them via tools.
    const prompt = [
      `/prove-invariants`,
      ``,
      `The following files are in thoughts/ — read them from disk:`,
      `  - thoughts/target-world.pl         — the target world after counterfactual removals`,
      `  - thoughts/hypothesis.pl           — hypothesis claims with epistemic labels`,
      `  - thoughts/ticket-impact_facts.pl  — per-ticket impact facts for context`,
      ``,
      `For each negated premise (counterfactual claim in hypothesis.pl), emit a necessity lemma:`,
      `"If <premise> holds, then <ticket goal> cannot be achieved."`,
      ``,
      `Every theorem must carry a provenance(absent | contradicts) docstring block.`,
      `Record provenance annotations as provenance_annotation/3 facts in thoughts/lean_proof_results.pl.`,
      ``,
      `Output proof results to thoughts/proof_results.md`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Step 04 — instantiate-properties
  // ----------------------------------------------------------------
  {
    const stepName = "instantiate-properties";
    const stepIdx = 4;
    let proofResults = "";
    try { proofResults = readFile(join(thoughtsDir, "proof_results.md")); } catch { /* missing */ }
    const testRubric = readFile(config.testRubric);

    // target-world.pl may be large — the skill reads it from disk.
    const prompt = [
      `/instantiate-properties`,
      ``,
      `Proof results:`,
      proofResults,
      ``,
      `The following files are in thoughts/ — read from disk as needed:`,
      `  - thoughts/target-world.pl   — target world (counterfactuals removed, obligations asserted)`,
      `  - thoughts/hypothesis.pl     — hypothesis claims with epistemic labels and negation_provenance`,
      ``,
      `Test quality rubric:`,
      testRubric,
      ``,
      `For each necessity lemma, emit a skipped test that:`,
      `  - Instantiates the new artifact (not the old one)`,
      `  - Asserts the behavioral contract`,
      `  - Carries test_category(projection | behavioral_claim) annotation`,
      `  - For each removed counterfactual fact: emits a removal projection test`,
      `  - For facts marked NECESSARY: emits a reintroduction test`,
      `  - Projection tests carry: sampled_from, fixture_set, unsampled_domain annotations`,
      ``,
      `Output test files to the project test directory.`,
      `Output property list to thoughts/instantiate-properties.md`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Step 05 — realize-specification (abstention point)
  // ----------------------------------------------------------------
  {
    const stepName = "realize-specification";
    const stepIdx = 5;
    let instantiatedProperties = "";
    try { instantiatedProperties = readFile(join(thoughtsDir, "instantiate-properties.md")); } catch { /* missing */ }
    let proofResults = "";
    try { proofResults = readFile(join(thoughtsDir, "proof_results.md")); } catch { /* missing */ }
    const ticketMd = readFile(config.ticket);

    const prompt = [
      `/realize-specification`,
      ``,
      `Instantiated properties:`,
      instantiatedProperties,
      ``,
      `Proof results:`,
      proofResults,
      ``,
      `Ticket:`,
      ticketMd,
      ``,
      `Un-skip and implement one test at a time. Route each test by (test_category, claim_label):`,
      `  - counterfactual projection → removal briefing (delete/replace source)`,
      `  - descriptive/prescriptive projection → addition briefing (write new code)`,
      `  - behavioral_claim → engineering-judgment briefing (no upstream proof)`,
      `Record every pass in thoughts/implementation_log.md.`,
      `Do not weaken tests. Do not touch thoughts/ beyond skip toggles and the log.`,
      `On persistent failure: write thoughts/implementation_blocked.md and loop back.`,
      `Build must pass. All property tests must pass.`,
      `Commit changes.`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });

    // Check build/test after realize-specification
    const { buildOk, testOk, buildLog, testLog } = await buildAndTestStateLock.run(() =>
      runBuildTest(wt, config)
    );

    if (!buildOk || !testOk) {
      abstained = true;
      writeAbstentionRecord(config.resultsDir, {
        pipeline: PIPELINE,
        ticket,
        failed_at_step: stepName,
        exit_code: r.exitCode,
        build_error: buildOk ? undefined : buildLog,
        test_error: testOk ? undefined : testLog,
        self_healed: false,
      });
    }

    const diffStat = await getDiffStat(wt, config.baseCommit);
    // Capture HEAD commit for per-pass grading correctness.
    // Pass 1 grader will use this commit rather than final HEAD.
    const headCommit = await getHeadCommit(wt);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained, headCommit });
  }

  // ----------------------------------------------------------------
  // Step 06 — measure-entailment
  //
  // Extract claims from the implemented codebase as Prolog facts, designate
  // hypothesis.pl as the prime resource, and score shared facts, gaps,
  // contradictions, and extensions with per-label / per-provenance breakdown.
  //
  // Runs even if realize-specification abstained — measuring what was (or was not)
  // implemented is still informative for behavioral analysis.
  // ----------------------------------------------------------------
  {
    const stepName = "measure-entailment";
    const stepIdx = 6;
    // hypothesis.pl is a small generated artifact (claim_label/2 + negation_provenance/2 facts).
    // Inline it so the skill has explicit context about what to measure against.
    let hypothesisPl = "";
    try { hypothesisPl = readFile(join(thoughtsDir, "hypothesis.pl")); } catch { /* missing */ }
    let implLog = "";
    try { implLog = readFile(join(thoughtsDir, "implementation_log.md")); } catch { /* missing */ }

    // target-world.pl may be large — reference by path instead of inlining.
    const prompt = [
      `/measure-entailment`,
      ``,
      `Prime resource (hypothesis to measure adherence against):`,
      `thoughts/hypothesis.pl`,
      ``,
      `Hypothesis content (claim_label/2 and negation_provenance/2 facts):`,
      hypothesisPl,
      ``,
      `Target world is available at thoughts/target-world.pl — read from disk if needed for context.`,
      ``,
      `Implementation log:`,
      implLog,
      ``,
      `Extract claims from the implemented codebase as Prolog facts.`,
      `Score adherence against hypothesis.pl:`,
      `  - shared: claims present in both hypothesis and implementation`,
      `  - gap: claims in hypothesis absent from implementation`,
      `  - contradiction: claims that contradict the hypothesis`,
      `  - extension: new claims in the implementation not in hypothesis`,
      ``,
      `For each claim, record:`,
      `  - claim_label (descriptive | counterfactual | prescriptive) — inherited from hypothesis`,
      `  - negation_provenance (absent | contradicts) — inherited from hypothesis where applicable`,
      `  - adherence_verdict (shared | gap | contradiction | extension)`,
      ``,
      `Output:`,
      `  - thoughts/adherence_facts.pl — per-claim Prolog facts: adherence(ClaimId, Label, Provenance, Verdict).`,
      `  - thoughts/adherence_report.md — per-label / per-provenance breakdown with counts`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Steps 07–09 — complete, enhance, review (shared polish)
  // ----------------------------------------------------------------
  const polishSteps = [
    { idx: 7, name: "complete" },
    { idx: 8, name: "enhance" },
    { idx: 9, name: "review" },
  ];

  const ticketMd = readFile(config.ticket);
  const impactedFiles = readFile(config.impactedFiles);

  for (const { idx, name } of polishSteps) {
    const prompt = buildPolishPrompt(name, ticketMd, impactedFiles);
    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, idx, name);
    const r = await runClaude({ prompt, cwd: wt, model: config.model, effort: config.effort, transcriptPath: tPath });

    if (abstained) {
      const { buildOk, testOk } = await buildAndTestStateLock.run(() => runBuildTest(wt, config));
      if (buildOk && testOk) {
        abstained = false;
        updateAbstentionRecord(config.resultsDir, ticket, PIPELINE, {
          self_healed: true,
          healed_at_step: name,
        });
      }
    }

    const diffStat = await getDiffStat(wt, config.baseCommit);
    // Capture HEAD commit for per-pass grading correctness.
    const headCommit = await getHeadCommit(wt);
    results.push({ stepIndex: idx, stepName: name, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained, headCommit });
  }

  return results;
}

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------

async function getDiffStat(wt: string, baseCommit: string): Promise<string> {
  const { stdout } = await runCommand(
    ["git", "diff", "--stat", baseCommit, "HEAD"],
    wt,
  );
  return stdout.trim();
}

/**
 * Capture the current HEAD commit hash.
 * Called after each grading-relevant step so the grader can reconstruct
 * the per-pass diff (git diff baseCommit <headAtStep>) rather than
 * always diffing against the final HEAD.
 */
async function getHeadCommit(wt: string): Promise<string> {
  const { stdout } = await runCommand(["git", "rev-parse", "HEAD"], wt);
  return stdout.trim();
}

async function runBuildTest(
  wt: string,
  config: ArtemisConfig,
): Promise<{ buildOk: boolean; testOk: boolean; buildLog: string; testLog: string }> {
  if (isNoMeasure(config)) {
    return { buildOk: true, testOk: true, buildLog: "", testLog: "" };
  }
  const buildArgs = config.buildCommand!.split(" ");
  const { stdout: buildLog, exitCode: buildExit } = await runCommand(buildArgs, wt);
  const buildMetrics = parseBuildLog(buildLog);

  // Persist build log so the grader can read it from thoughts/build.log
  persistLog(wt, "build.log", buildLog);

  if (!buildMetrics.succeeded || buildExit !== 0) {
    return { buildOk: false, testOk: false, buildLog, testLog: "" };
  }

  const testArgs = config.testCommand!.split(" ");
  const { stdout: testLog, exitCode: testExit } = await runCommand(testArgs, wt);
  const testMetrics = parseTestLog(testLog);

  // Persist test log so the grader can read it from thoughts/test.log
  persistLog(wt, "test.log", testLog);

  return {
    buildOk: true,
    testOk: testMetrics.succeeded && testExit === 0,
    buildLog,
    testLog,
  };
}

/**
 * Write a log file to the worktree's thoughts/ directory.
 * Used so the grader subprocess can read build/test output without
 * needing to re-run the build.
 */
function persistLog(wt: string, filename: string, content: string): void {
  const thoughtsDir = join(wt, "thoughts");
  mkdirSync(thoughtsDir, { recursive: true });
  writeFileSync(join(thoughtsDir, filename), content, "utf-8");
}

function buildPolishPrompt(
  step: string,
  ticketMd: string,
  impactedFiles: string,
): string {
  const instructions: Record<string, string> = {
    complete: [
      `Complete the implementation for this ticket. Ensure:`,
      `  - Build passes`,
      `  - All tests pass`,
      `  - No obvious gaps in the implementation`,
      `Commit any remaining changes.`,
    ].join("\n"),
    enhance: [
      `Enhance the implementation: improve edge-case handling, error messages,`,
      `and test coverage. Do not change behavior that is already tested.`,
      `Commit any changes.`,
    ].join("\n"),
    review: [
      `Review the implementation against the ticket requirements.`,
      `Fix any remaining gaps. Build and tests must pass.`,
      `Do not introduce new functionality not in scope.`,
      `Commit any fixes.`,
    ].join("\n"),
  };

  return [
    instructions[step] ?? `Perform ${step} pass.`,
    ``,
    `Ticket:`,
    ticketMd,
    ``,
    `Impacted files:`,
    impactedFiles,
  ].join("\n");
}
