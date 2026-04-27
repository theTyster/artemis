// run.ts — orchestrate both pipelines for a ticket.
//
// Runs treatment and control pipelines in parallel on their respective worktrees.
// After each pipeline's grading-pass step, spawns grader + 3× judge in parallel.
// Grading passes occur after: implement/realize-specification, complete, enhance, review.

import { join } from "path";
import { mkdirSync, writeFileSync, existsSync } from "fs";
import { runTreatmentPipeline } from "../pipelines/treatment.js";
import { runControlPipeline } from "../pipelines/control.js";
import { runGrader } from "../runners/grader.js";
import { runJudges } from "../runners/judge.js";
import { applyBothWorktreePermissions } from "../permissions.js";
import { writePassSnapshot, ensureResultsDirs } from "../results.js";
import { extractBehavioralSummary } from "../behavioral.js";
import { generateReview } from "./report.js";
import { stageKbFiles } from "./reset.js";
import { isNoMeasure } from "../config.js";
import type { ArtemisConfig } from "../config.js";
import type { StepResult } from "../pipelines/treatment.js";

// Grading passes fire after these step names (both pipelines)
// Treatment: realize-specification(5), complete(7), enhance(8), review(9)
//   measure-entailment(6) is NOT a grading pass — it's a behavioral extraction step.
//   Grading still fires after the same logical checkpoints (post-implementation, post-polish).
// Control:   implement(2), complete(3), enhance(4), review(5)
const TREATMENT_GRADE_STEPS = new Set(["realize-specification", "complete", "enhance", "review"]);
const CONTROL_GRADE_STEPS = new Set(["implement", "complete", "enhance", "review"]);

export async function commandRun(
  config: ArtemisConfig,
  ticket: string,
  dryRun = false,
): Promise<void> {
  console.log(`[artemis] run  ticket=${ticket}  dry-run=${dryRun}`);

  ensureResultsDirs(config.resultsDir, ticket);
  applyBothWorktreePermissions(config.treatmentWorktree, config.controlWorktree);

  // Defensively stage input files into both worktrees if not already present.
  // The canonical path is via `artemis reset`, but if a user runs `artemis run`
  // cold (without a prior reset), ticket.md and existing-world.pl won't be in
  // the worktree thoughts/ directories, and skill invocations would fail silently.
  // We check for ticket.md in the treatment worktree as the canonical sentinel —
  // if it's missing, none of the staged inputs are present and we re-stage all.
  const ticketMdStaged = existsSync(
    join(config.treatmentWorktree, "thoughts", "ticket.md"),
  );
  if (!ticketMdStaged) {
    console.log("[artemis] thoughts/ticket.md not staged — staging input files now");
    stageKbFiles(config);
  }

  if (dryRun) {
    console.log("[artemis] dry-run: skipping pipeline execution");
    return;
  }

  if (config.noTreatmentGroup && config.noControlGroup) {
    console.log("[artemis] both no-treatment-group and no-control-group are set — no pipelines to run");
    return;
  }

  // Run pipelines (skipping disabled groups)
  const [treatmentResults, controlResults] = await Promise.all([
    config.noTreatmentGroup ? Promise.resolve([] as StepResult[]) : runTreatmentPipeline(config, ticket),
    config.noControlGroup   ? Promise.resolve([] as StepResult[]) : runControlPipeline(config, ticket),
  ]);

  // Grade each pipeline's results (skip entirely in no-measure mode)
  if (!isNoMeasure(config)) {
    const gradingWork: Promise<void>[] = [];
    if (!config.noTreatmentGroup) {
      gradingWork.push(gradeAllPasses(config, ticket, "treatment", treatmentResults, TREATMENT_GRADE_STEPS));
    }
    if (!config.noControlGroup) {
      gradingWork.push(gradeAllPasses(config, ticket, "control", controlResults, CONTROL_GRADE_STEPS));
    }
    await Promise.all(gradingWork);
  } else {
    console.log("[artemis] no-measure mode — skipping grader and judge");
  }

  // Generate human review document
  const reviewPath = join(config.resultsDir, ticket, "review.md");
  const reviewMd = generateReview(config.resultsDir, ticket);
  writeFileSync(reviewPath, reviewMd, "utf-8");
  console.log(`[artemis] review written → ${reviewPath}`);

  console.log(`[artemis] run complete for ticket=${ticket}`);
}

async function gradeAllPasses(
  config: ArtemisConfig,
  ticket: string,
  pipeline: "treatment" | "control",
  stepResults: StepResult[],
  gradeAfterSteps: Set<string>,
): Promise<void> {
  let passNumber = 0;

  for (const step of stepResults) {
    if (!gradeAfterSteps.has(step.stepName)) continue;
    passNumber++;

    const worktree = pipeline === "treatment"
      ? config.treatmentWorktree
      : config.controlWorktree;

    const tPathGrader = join(
      config.resultsDir,
      ticket,
      pipeline,
      `pass-${passNumber}-grader.stream.jsonl`,
    );
    const tPathJudgePrefix = join(
      config.resultsDir,
      ticket,
      pipeline,
      `pass-${passNumber}`,
    );

    const testDir = join(worktree, config.testDir);

    const [gradingResult, judgeAggregation] = await Promise.all([
      runGrader({
        worktree,
        pipeline,
        passNumber,
        benchmarkFacts: config.benchmarkFacts,
        baseCommit: config.baseCommit,
        // Use the HEAD commit captured at this grading step so the grader
        // sees only the diff up to that checkpoint, not the final state.
        toRef: step.headCommit,
        config,
        transcriptPath: tPathGrader,
        // Provide adherence report path for treatment pipeline only.
        // measure-entailment writes thoughts/adherence_report.md after step 6.
        // The grader uses it for Pattern-2-aware scoring (coexistence detection,
        // missing artifact flags, trivial OWA satisfaction warnings).
        // For control pipeline: omit (no formal reasoning steps run).
        adherenceReportPath: pipeline === "treatment"
          ? join(worktree, "thoughts", "adherence_report.md")
          : undefined,
      }),
      runJudges({
        testDir,
        testRubric: config.testRubric,
        worktree,
        config,
        transcriptPathPrefix: tPathJudgePrefix,
      }),
    ]);

    // Extract behavioral signals for treatment pipeline only.
    // Control pipeline has no logic-focused skill invocations to analyze.
    let behavioralSummary: unknown = undefined;
    if (pipeline === "treatment") {
      try {
        behavioralSummary = extractBehavioralSummary(
          config.resultsDir,
          ticket,
          worktree,
          testDir,
        );
      } catch (e) {
        console.warn(`[artemis] behavioral extraction failed (non-fatal): ${e}`);
      }
    }

    writePassSnapshot(config.resultsDir, {
      ticket,
      pipeline,
      pass_number: passNumber,
      timestamp: new Date().toISOString(),
      grading_result: gradingResult,
      judge_results: judgeAggregation.results,
      judge_median_total: judgeAggregation.medianTotal,
      step_meta: stepResults.map((s) => ({
        pipeline,
        step_index: s.stepIndex,
        step_name: s.stepName,
        duration_ms: s.durationMs,
        exit_code: s.exitCode,
        diff_stat: s.diffStat,
        token_input: s.tokenInput,
        token_output: s.tokenOutput,
        head_commit: s.headCommit,
        // Transcript-level metrics (tool calls, cache tokens, errors, etc.)
        token_cache_created: s.transcriptMetrics?.tokenCacheCreated,
        token_cache_read: s.transcriptMetrics?.tokenCacheRead,
        tool_calls: s.transcriptMetrics?.toolCalls,
        tool_breakdown: s.transcriptMetrics?.toolBreakdown,
        tool_errors: s.transcriptMetrics?.toolErrors,
        assistant_turns: s.transcriptMetrics?.assistantTurns,
      })),
      behavioral_summary: behavioralSummary,
      // Persist the per-pass HEAD commit so standalone `artemis grade` can
      // recover the correct diff range without re-running the pipeline.
      to_ref: step.headCommit,
    });

    // Log behavioral health signals alongside grader/judge scores
    if (behavioralSummary) {
      const bs = behavioralSummary as import("../behavioral.js").BehavioralSummary;
      const h = bs.health;
      console.log(
        `[artemis] ${pipeline} pass ${passNumber} behavioral: ` +
        `cfa=${h.counterfactual_framing_active}  ` +
        `provenance_cov=${h.provenance_annotation_coverage?.toFixed(2) ?? "n/a"}  ` +
        `proj_ratio=${h.projection_test_ratio?.toFixed(2) ?? "n/a"}  ` +
        `fragile=${h.fragile_negations_in_proof}  ` +
        `adherence=${h.adherence_rate?.toFixed(2) ?? "n/a"}  ` +
        `ct_removal=${h.counterfactual_removal_rate?.toFixed(2) ?? "n/a"}`,
      );
    }

    // Log cumulative transcript metrics across all steps up to this pass
    const stepsWithMetrics = stepResults.filter((s) => s.transcriptMetrics);
    if (stepsWithMetrics.length > 0) {
      const totalToolCalls = stepsWithMetrics.reduce((sum, s) => sum + (s.transcriptMetrics?.toolCalls ?? 0), 0);
      const totalErrors = stepsWithMetrics.reduce((sum, s) => sum + (s.transcriptMetrics?.toolErrors ?? 0), 0);
      const totalCacheRead = stepsWithMetrics.reduce((sum, s) => sum + (s.transcriptMetrics?.tokenCacheRead ?? 0), 0);
      const totalCacheCreated = stepsWithMetrics.reduce((sum, s) => sum + (s.transcriptMetrics?.tokenCacheCreated ?? 0), 0);
      console.log(
        `[artemis] ${pipeline} pass ${passNumber} transcript: ` +
        `tool_calls=${totalToolCalls}  ` +
        `errors=${totalErrors > 0 ? `⚠${totalErrors}` : "0"}  ` +
        `cache_read=${totalCacheRead}  cache_created=${totalCacheCreated}`,
      );
    }

    console.log(
      `[artemis] ${pipeline} pass ${passNumber}/${step.stepName}: ` +
      `grader=${(gradingResult.scopeAdjustedPassRate * 100).toFixed(1)}%  ` +
      `judge_median=${judgeAggregation.medianTotal}`,
    );
  }
}
