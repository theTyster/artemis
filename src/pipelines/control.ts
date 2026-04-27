// Control pipeline — vanilla TDD (5 steps).
//
// Steps:
//   01 plan
//   02 implement
//   03 complete
//   04 enhance
//   05 review
//
// Control uses --disable-slash-commands to block skill invocation.
// Domain context (CLAUDE.md content) is passed as prompt context
// so information access is equivalent to treatment.

import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { runClaude } from "../runners/claude-runner.js";
import { buildAndTestStateLock } from "../build-and-test-state-lock.js";
import { isNoMeasure } from "../config.js";
import {
  transcriptPath,
  writeAbstentionRecord,
  updateAbstentionRecord,
  type Pipeline,
} from "../results.js";
import { runCommand, parseBuildLog, parseTestLog } from "../metrics.js";
import type { ArtemisConfig } from "../config.js";
import type { StepResult } from "./treatment.js";

const PIPELINE: Pipeline = "control";

export async function runControlPipeline(
  config: ArtemisConfig,
  ticket: string,
): Promise<StepResult[]> {
  const wt = config.controlWorktree;
  const results: StepResult[] = [];
  let abstained = false;

  const readFile = (path: string) => readFileSync(path, "utf-8");
  const thoughtsDir = join(wt, "thoughts");

  const ticketMd = readFile(config.ticket);
  const impactedFiles = readFile(config.impactedFiles);

  // Domain context — same facts KB the treatment pipeline receives via KB staging.
  // The control pipeline does NOT get the Prolog KB or formal reasoning skills,
  // but it receives the same domain information to ensure information-access parity.
  // (The variable is the reasoning process, not information access.)
  let domainContext = "";
  try { domainContext = readFile(config.factsKb); } catch { /* may be absent */ }

  // ----------------------------------------------------------------
  // Step 01 — plan
  // ----------------------------------------------------------------
  {
    const stepName = "plan";
    const stepIdx = 1;

    const prompt = [
      `You are implementing a code change for the following ticket.`,
      `Produce a detailed TDD implementation plan. List:`,
      `1. Files to create or modify`,
      `2. Tests to write first (with expected behavior for each)`,
      `3. Implementation steps in order`,
      `4. Any risks or dependencies`,
      ``,
      `Ticket:`,
      ticketMd,
      ``,
      `Impacted files:`,
      impactedFiles,
      ``,
      `Domain context (facts about the system, for reference only):`,
      domainContext,
      ``,
      `Output your plan to thoughts/plan.md`,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({
      prompt,
      cwd: wt,
      model: config.model,
      effort: config.effort,
      disableSlashCommands: true,
      transcriptPath: tPath,
    });
    const diffStat = await getDiffStat(wt, config.baseCommit);
    results.push({ stepIndex: stepIdx, stepName, exitCode: r.exitCode, durationMs: r.durationMs, diffStat, tokenInput: r.tokenInput, tokenOutput: r.tokenOutput, transcriptMetrics: r.metrics, abstained: false });
  }

  // ----------------------------------------------------------------
  // Step 02 — implement (abstention point)
  // ----------------------------------------------------------------
  {
    const stepName = "implement";
    const stepIdx = 2;
    let plan = "";
    try { plan = readFile(join(thoughtsDir, "plan.md")); } catch { /* missing */ }

    const prompt = [
      `Follow this plan to implement the ticket. Write tests first, then implementation.`,
      `Build must pass. All tests must pass.`,
      `Commit changes when done.`,
      ``,
      `Plan:`,
      plan,
      ``,
      `Ticket:`,
      ticketMd,
    ].join("\n");

    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, stepIdx, stepName);
    const r = await runClaude({
      prompt,
      cwd: wt,
      model: config.model,
      effort: config.effort,
      disableSlashCommands: true,
      transcriptPath: tPath,
    });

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
  // Steps 03–05 — complete, enhance, review (shared polish)
  // ----------------------------------------------------------------
  const polishSteps = [
    { idx: 3, name: "complete" },
    { idx: 4, name: "enhance" },
    { idx: 5, name: "review" },
  ];

  for (const { idx, name } of polishSteps) {
    const prompt = buildPolishPrompt(name, ticketMd, impactedFiles);
    const tPath = transcriptPath(config.resultsDir, ticket, PIPELINE, idx, name);
    const r = await runClaude({
      prompt,
      cwd: wt,
      model: config.model,
      effort: config.effort,
      disableSlashCommands: true,
      transcriptPath: tPath,
    });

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
