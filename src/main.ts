#!/usr/bin/env bun
// artemis — benchmark harness CLI entry point.
//
// Usage:
//   artemis run        [--config artemis.json] [--ticket <id>] [--dry-run]
//   artemis reset      [--config artemis.json] [--ticket <id>]
//   artemis grade      [--config artemis.json] [--ticket <id>] [--pipeline treatment|control] [--pass <N>]
//   artemis behavioral [--config artemis.json] [--ticket <id>] [--verbose]
//   artemis serve      [--results <dir>] [--port 8765] [--host 127.0.0.1]

import { loadConfig, findConfig } from "./config.js";
import { commandRun } from "./commands/run.js";
import { commandReset } from "./commands/reset.js";
import { commandGrade } from "./commands/grade.js";
import { commandReport } from "./commands/report.js";
import { commandVerify } from "./commands/verify.js";
import { commandBehavioral } from "./commands/behavioral.js";
import { commandServe } from "./commands/serve.js";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const result: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        result[key] = next;
        i++;
      } else {
        result[key] = true;
      }
    } else if (!result["_subcommand"]) {
      result["_subcommand"] = arg;
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const subcommand = args["_subcommand"] as string | undefined;

  if (!subcommand || subcommand === "help" || args["help"]) {
    printUsage();
    process.exit(0);
  }

  // `serve` doesn't need a ticket or a valid config — handle it early.
  if (subcommand === "serve") {
    const configPath = (args["config"] as string) ?? findConfig() ?? null;
    let config = null;
    if (configPath) {
      try { config = loadConfig(configPath); } catch { /* serve can run without config */ }
    }
    commandServe(config, args);
    return;
  }

  const configPath = (args["config"] as string) ?? findConfig() ?? "artemis.json";
  let config;
  try {
    config = loadConfig(configPath);
  } catch (e) {
    console.error(`[artemis] config error: ${e}`);
    process.exit(1);
  }

  // CLI flags override config-file values
  if (args["no-measure"])        config.noMeasure        = true;
  if (args["no-control-group"])  config.noControlGroup   = true;
  if (args["no-treatment-group"]) config.noTreatmentGroup = true;

  const ticket = (args["ticket"] as string) ?? deriveTicketFromConfig(configPath);
  if (!ticket) {
    console.error("[artemis] --ticket is required");
    process.exit(1);
  }

  switch (subcommand) {
    case "run": {
      const dryRun = args["dry-run"] === true;
      await commandRun(config, ticket, dryRun);
      break;
    }
    case "reset": {
      await commandReset(config, ticket);
      break;
    }
    case "report": {
      await commandReport(config, ticket);
      break;
    }
    case "verify": {
      await commandVerify(config, ticket);
      break;
    }
    case "behavioral": {
      const verbose = args["verbose"] === true;
      await commandBehavioral(config, ticket, verbose);
      break;
    }
    case "grade": {
      const pipeline = (args["pipeline"] as string) ?? "treatment";
      if (pipeline !== "treatment" && pipeline !== "control") {
        console.error(`[artemis] --pipeline must be treatment or control, got: ${pipeline}`);
        process.exit(1);
      }
      const passArg = args["pass"] as string | undefined;
      const passNumber = passArg ? parseInt(passArg, 10) : 1;
      if (isNaN(passNumber) || passNumber < 1) {
        console.error(`[artemis] --pass must be a positive integer`);
        process.exit(1);
      }
      // Optional --to-ref: diff against a specific commit instead of HEAD.
      // Useful for re-grading a historical checkpoint (e.g. after realize-specification)
      // without re-running the full pipeline.
      const toRef = args["to-ref"] as string | undefined;
      await commandGrade(config, ticket, pipeline, passNumber, toRef);
      break;
    }
    default: {
      console.error(`[artemis] unknown subcommand: ${subcommand}`);
      printUsage();
      process.exit(1);
    }
  }
}

function deriveTicketFromConfig(configPath: string): string | undefined {
  // Try to extract ticket from the config path directory name
  const parts = configPath.split("/");
  const dir = parts[parts.length - 2] ?? "";
  const match = dir.match(/\d{4}/);
  return match ? match[0] : undefined;
}

function printUsage() {
  console.log(`
artemis — benchmark harness for logic-focused vs vanilla AI pipelines

Usage:
  artemis verify     [--config artemis.json] [--ticket <id>]
  artemis run        [--config artemis.json] [--ticket <id>] [--dry-run]
  artemis reset      [--config artemis.json] [--ticket <id>]
  artemis grade      [--config artemis.json] [--ticket <id>] [--pipeline treatment|control] [--pass <N>] [--to-ref <commit>]
  artemis report     [--config artemis.json] [--ticket <id>]
  artemis behavioral [--config artemis.json] [--ticket <id>] [--verbose]
  artemis serve      [--results <dir>] [--port 8765] [--host 127.0.0.1]

Options:
  --config             Path to artemis.json config file (default: auto-discover)
  --ticket             Ticket ID (e.g. 2312)
  --dry-run            Print what would happen without executing (run only)
  --pipeline           Pipeline to grade: treatment | control (grade only, default: treatment)
  --pass               Pass number to grade: 1–4 (grade only, default: 1)
  --to-ref             Diff against a specific commit instead of HEAD (grade only).
                       Useful for re-grading a historical checkpoint without re-running
                       the pipeline. When omitted, defaults to HEAD.
  --verbose            Dump full behavioral summary as JSON at the end (behavioral only)
  --results            Path to results directory for the viewer (serve only, default: auto-discover)
  --port               Port for the viewer server (serve only, default: 8765)
  --host               Host for the viewer server (serve only, default: 127.0.0.1)
  --no-measure         Skip build/test/grade/judge — run pipelines only for process observation.
                       Implied when buildCommand is absent from config.
  --no-control-group   Skip the control pipeline entirely. controlWorktree not required.
  --no-treatment-group Skip the treatment pipeline entirely. treatmentWorktree not required.
  --help               Print this message

Recommended workflow:
  artemis verify     # check all preconditions (KB constraints, worktrees, input files, V3 skills, wave dependency)
  artemis reset      # archive old results, reset worktrees, stage input files
  artemis run        # run both pipelines and grade all passes
  artemis serve      # open the observability UI at http://localhost:8765/
  artemis report     # (re)generate human review document
  artemis behavioral # post-hoc diagnostic: re-extract behavioral metrics with path/nullability report
`.trim());
}

main().catch((e) => {
  console.error("[artemis] fatal error:", e);
  process.exit(1);
});
