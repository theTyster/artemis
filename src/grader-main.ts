#!/usr/bin/env bun
// artemis-grader — standalone grader entry point.
//
// Usage:
//   artemis-grader --results-dir ./results/2312/treatment --pass 2 --facts ./thoughts/benchmark-facts.pl --config artemis.json

import { loadConfig, findConfig } from "./config.js";
import { runGrader } from "./runners/grader.js";
import { writePassSnapshot } from "./results.js";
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

  const resultsDir = args["results-dir"];
  if (!resultsDir) {
    console.error("[artemis-grader] --results-dir is required");
    process.exit(1);
  }

  // Infer pipeline and ticket from results-dir path:
  // expected: .../results/<ticket>/<pipeline>
  const parts = resultsDir.replace(/\/$/, "").split("/");
  const pipeline = parts[parts.length - 1] as "treatment" | "control";
  const ticket = parts[parts.length - 2] ?? "unknown";

  if (pipeline !== "treatment" && pipeline !== "control") {
    console.error(`[artemis-grader] could not infer pipeline from path: ${resultsDir}`);
    process.exit(1);
  }

  const passArg = args["pass"] ?? "1";
  const passNumber = parseInt(passArg, 10);
  const benchmarkFacts = args["facts"] ?? config.benchmarkFacts;
  const worktree = pipeline === "treatment"
    ? config.treatmentWorktree
    : config.controlWorktree;

  const transcriptPath = join(resultsDir, `pass-${passNumber}-grader.stream.jsonl`);

  const result = await runGrader({
    worktree,
    pipeline,
    passNumber,
    benchmarkFacts,
    baseCommit: config.baseCommit,
    config,
    transcriptPath,
  });

  writePassSnapshot(config.resultsDir, {
    ticket,
    pipeline,
    pass_number: passNumber,
    timestamp: new Date().toISOString(),
    grading_result: result,
    judge_results: [],
    judge_median_total: 0,
    step_meta: [],
  });

  console.log(JSON.stringify({
    ticket,
    pipeline,
    pass: passNumber,
    passed: result.passed,
    failed: result.failed,
    total: result.total,
    pass_rate: result.passRate,
    scope_adherence: result.scopeAdherence,
    scope_adjusted_pass_rate: result.scopeAdjustedPassRate,
  }, null, 2));
}

main().catch((e) => {
  console.error("[artemis-grader] fatal error:", e);
  process.exit(1);
});
