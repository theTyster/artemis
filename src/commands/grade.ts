// grade.ts — re-grade existing worktree state (post-hoc analysis).
//
// Can be run independently after a pipeline has completed,
// or after manual changes to a worktree.

import { join } from "path";
import { runGrader } from "../runners/grader.js";
import { runJudges } from "../runners/judge.js";
import { writePassSnapshot } from "../results.js";
import { extractBehavioralSummary } from "../behavioral.js";
import { isNoMeasure } from "../config.js";
import type { ArtemisConfig } from "../config.js";

export async function commandGrade(
  config: ArtemisConfig,
  ticket: string,
  pipeline: "treatment" | "control",
  passNumber: number,
  toRef?: string,
): Promise<void> {
  console.log(`[artemis] grade  ticket=${ticket}  pipeline=${pipeline}  pass=${passNumber}${toRef ? `  toRef=${toRef}` : ""}`);

  if (isNoMeasure(config)) {
    console.log("[artemis] grade: no-measure mode — skipping grader and judge");
    return;
  }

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
      // toRef allows re-grading a specific historical commit.
      // When absent (post-hoc standalone grade), defaults to HEAD.
      toRef,
      config,
      transcriptPath: tPathGrader,
      // Provide adherence report for treatment pipeline only.
      // The report from measure-entailment enables Pattern-2-aware scoring.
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

  // Extract behavioral summary for treatment pipeline (post-hoc re-grading).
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
      console.warn(`[artemis-grade] behavioral extraction failed (non-fatal): ${e}`);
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
    step_meta: [],
    behavioral_summary: behavioralSummary,
  });

  console.log(
    `[artemis] grader: scope-adjusted pass rate = ${(gradingResult.scopeAdjustedPassRate * 100).toFixed(1)}%`,
  );
  console.log(
    `[artemis] judge:  median total = ${judgeAggregation.medianTotal}/100`,
  );

  if (behavioralSummary) {
    const bs = behavioralSummary as import("../behavioral.js").BehavioralSummary;
    const h = bs.health;
    console.log(
      `[artemis] behavioral: cfa=${h.counterfactual_framing_active}  ` +
      `provenance_cov=${h.provenance_annotation_coverage?.toFixed(2) ?? "n/a"}  ` +
      `proj_ratio=${h.projection_test_ratio?.toFixed(2) ?? "n/a"}  ` +
      `fragile=${h.fragile_negations_in_proof}  ` +
      `adherence=${h.adherence_rate?.toFixed(2) ?? "n/a"}  ` +
      `ct_removal=${h.counterfactual_removal_rate?.toFixed(2) ?? "n/a"}`,
    );
  }

  console.log(
    `[artemis] snapshot written → results/${ticket}/${pipeline}/pass-${passNumber}-snapshot.json`,
  );
}
