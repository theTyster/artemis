#!/usr/bin/env bun
// artemis-judge — standalone blind judge entry point.
//
// Usage:
//   artemis-judge --test-dir ./results/2312/treatment/pass-2/judge-inputs --rubric ./thoughts/test-quality-rubric.md --config artemis.json

import { loadConfig, findConfig } from "./config.js";
import { runJudges } from "./runners/judge.js";
import { join } from "path";

function parseArgs(argv: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        result[key] = next;
        i++;
      }
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const configPath = args["config"] ?? findConfig() ?? "artemis.json";
  const config = loadConfig(configPath);

  const testDir = args["test-dir"];
  if (!testDir) {
    console.error("[artemis-judge] --test-dir is required");
    process.exit(1);
  }

  const rubric = args["rubric"] ?? config.testRubric;
  const worktree = args["worktree"] ?? config.treatmentWorktree;

  // Infer transcript prefix from test-dir
  const transcriptPathPrefix = join(testDir, "judge");

  const aggregation = await runJudges({
    testDir,
    testRubric: rubric,
    worktree,
    config,
    transcriptPathPrefix,
  });

  console.log(JSON.stringify({
    median_total: aggregation.medianTotal,
    dimension_medians: aggregation.dimensionMedians,
    individual_totals: aggregation.results.map((r) => r.total),
    overall_assessments: aggregation.results.map((r) => r.overallAssessment),
  }, null, 2));
}

main().catch((e) => {
  console.error("[artemis-judge] fatal error:", e);
  process.exit(1);
});
