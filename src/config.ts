// Artemis config loader — reads artemis.json and validates required fields.

import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

export interface ArtemisConfig {
  // Input artifacts (relative to cwd or absolute)
  ticket: string;
  impactedFiles: string;
  factsKb: string;
  prologKb: string;
  benchmarkFacts: string;
  testRubric: string;
  // Worktrees — required unless the corresponding no-*-group flag is set
  controlWorktree: string;
  treatmentWorktree: string;
  // Commands — optional; absent implies no-measure mode
  buildCommand?: string;
  testCommand?: string;
  // Test directory path (relative to worktree root) — used by the blind judge
  // to collect test files for scoring. Defaults to "Test".
  testDir: string;
  // Execution
  baseCommit: string;
  // Wave dependency reset commits (V3.19).
  // When present, `artemis reset` resets worktrees to these commits instead of
  // baseCommit. This supports the wave dependency chain: wave 2+ configs should
  // set treatmentResetCommit/controlResetCommit to the HEAD commit of the previous
  // wave's treatment/control implementation so the new wave begins from that state.
  //
  // baseCommit is always used for scoring diffs (git diff baseCommit..HEAD), because
  // the grader needs to see the full diff relative to the original codebase, not just
  // the incremental changes from the previous wave.
  //
  // If absent, reset falls back to baseCommit (correct for wave 1).
  treatmentResetCommit?: string;
  controlResetCommit?: string;
  // Wave dependency KB continuity (V3.23).
  // When present, `artemis reset` stages this file as thoughts/existing-world.pl in
  // the treatment worktree, replacing the static prologKb content. This closes Pattern 3
  // (KB staleness) for multi-wave runs: the target-world.pl produced by the previous
  // wave's treatment pipeline becomes the existing-world.pl for the next wave's
  // decompose-proposition step.
  //
  // Set to the absolute path of the previous wave's treatment worktree's
  // thoughts/target-world.pl after that wave's pipeline completes successfully.
  //
  // If absent, reset falls back to the static prologKb directory content (correct for
  // wave 1, which has no prior wave KB state).
  //
  // Note: only applies to the treatment worktree — the control pipeline has no formal
  // reasoning steps and does not use a Prolog KB.
  priorWaveTreatmentTargetWorld?: string;
  model: string;
  effort: "low" | "medium" | "high";
  // Runtime mode flags
  noMeasure?: boolean;       // skip build/test/grade/judge; implied when buildCommand is absent
  noControlGroup?: boolean;  // skip control pipeline; controlWorktree not required
  noTreatmentGroup?: boolean; // skip treatment pipeline; treatmentWorktree not required
  // Scoring
  resultsDir: string;
  diffBaselineLines: number;
  scopePenaltyWeight: number;
}

const DEFAULTS: Partial<ArtemisConfig> = {
  model: "claude-sonnet-4-6",
  effort: "medium",
  diffBaselineLines: 300,
  scopePenaltyWeight: 0.25,
  testDir: "Test",
  noMeasure: false,
  noControlGroup: false,
  noTreatmentGroup: false,
};

const REQUIRED_KEYS: (keyof ArtemisConfig)[] = [
  "ticket",
  "impactedFiles",
  "factsKb",
  "prologKb",
  "benchmarkFacts",
  "testRubric",
  "baseCommit",
  "resultsDir",
];

export function loadConfig(configPath: string): ArtemisConfig {
  const abs = resolve(configPath);
  if (!existsSync(abs)) {
    throw new Error(`Config file not found: ${abs}`);
  }
  const raw = JSON.parse(readFileSync(abs, "utf-8"));
  const merged = { ...DEFAULTS, ...raw } as ArtemisConfig;

  const missing = REQUIRED_KEYS.filter((k) => merged[k] === undefined || merged[k] === "");
  if (missing.length > 0) {
    throw new Error(`artemis.json is missing required fields: ${missing.join(", ")}`);
  }

  // Worktrees are required unless the corresponding group is disabled
  if (!merged.noTreatmentGroup && (!merged.treatmentWorktree || merged.treatmentWorktree === "")) {
    throw new Error(`artemis.json is missing required field: treatmentWorktree (or set noTreatmentGroup: true)`);
  }
  if (!merged.noControlGroup && (!merged.controlWorktree || merged.controlWorktree === "")) {
    throw new Error(`artemis.json is missing required field: controlWorktree (or set noControlGroup: true)`);
  }

  // Resolve relative paths relative to the config file's directory
  const base = resolve(configPath, "..");
  const pathKeys: (keyof ArtemisConfig)[] = [
    "ticket",
    "impactedFiles",
    "factsKb",
    "prologKb",
    "benchmarkFacts",
    "testRubric",
    "controlWorktree",
    "treatmentWorktree",
    "resultsDir",
  ];
  for (const key of pathKeys) {
    const val = merged[key] as string;
    if (val && !val.startsWith("/")) {
      (merged as unknown as Record<string, unknown>)[key] = resolve(base, val);
    }
  }

  return merged;
}

/**
 * True when build/test/grade/judge should be skipped.
 * Triggered explicitly via noMeasure flag, or implicitly when buildCommand is absent.
 */
export function isNoMeasure(config: ArtemisConfig): boolean {
  return config.noMeasure === true || !config.buildCommand;
}

/**
 * Walk up from cwd until artemis.json is found, or return null.
 * Stops at the filesystem root. Mirrors the pattern used by eslint, tsc, etc.
 */
export function findConfig(cwd = process.cwd()): string | null {
  let dir = resolve(cwd);
  while (true) {
    const candidate = resolve(dir, "artemis.json");
    if (existsSync(candidate)) return candidate;
    const parent = resolve(dir, "..");
    if (parent === dir) break; // reached filesystem root
    dir = parent;
  }
  return null;
}
