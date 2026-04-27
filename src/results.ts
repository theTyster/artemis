// results.ts — results directory I/O and pass snapshot writer.

import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync } from "fs";
import { resolve, join } from "path";

export type Pipeline = "treatment" | "control";

export interface PassSnapshot {
  ticket: string;
  pipeline: Pipeline;
  pass_number: number;
  timestamp: string;
  grading_result: unknown;
  judge_results: unknown[];
  judge_median_total: number;
  step_meta: unknown[];
  // Behavioral summary — only present for treatment pipeline passes.
  // Captures how the logic-focused plugin reasoned, not just output quality.
  behavioral_summary?: unknown;
  // HEAD commit at the grading checkpoint (captured immediately after the
  // grading-relevant step). Used to reconstruct per-pass diffs for re-grading.
  // Absent for snapshots produced before this field was added.
  to_ref?: string;
}

export interface AbstentionRecord {
  pipeline: Pipeline;
  ticket: string;
  failed_at_step: string;
  exit_code: number;
  build_error?: string;
  test_error?: string;
  self_healed: boolean;
  healed_at_step?: string;
}

/**
 * Return the path for a step transcript:
 *   results/<ticket>/<pipeline>/step-<NN>-<name>.stream.jsonl
 */
export function transcriptPath(
  resultsDir: string,
  ticket: string,
  pipeline: Pipeline,
  stepIndex: number,
  stepName: string,
): string {
  const nn = String(stepIndex).padStart(2, "0");
  return join(resultsDir, ticket, pipeline, `step-${nn}-${stepName}.stream.jsonl`);
}

/**
 * Write a pass snapshot to:
 *   results/<ticket>/<pipeline>/pass-<N>-snapshot.json
 */
export function writePassSnapshot(
  resultsDir: string,
  snapshot: PassSnapshot,
): void {
  const dir = join(resultsDir, snapshot.ticket, snapshot.pipeline);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `pass-${snapshot.pass_number}-snapshot.json`);
  writeFileSync(path, JSON.stringify(snapshot, null, 2), "utf-8");
}

/**
 * Write an abstention record:
 *   results/<ticket>/<pipeline>/abstained.json
 */
export function writeAbstentionRecord(
  resultsDir: string,
  record: AbstentionRecord,
): void {
  const dir = join(resultsDir, record.ticket, record.pipeline);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "abstained.json");
  writeFileSync(path, JSON.stringify(record, null, 2), "utf-8");
}

/**
 * Update an existing abstention record (e.g. to set self_healed = true).
 */
export function updateAbstentionRecord(
  resultsDir: string,
  ticket: string,
  pipeline: Pipeline,
  updates: Partial<AbstentionRecord>,
): void {
  const path = join(resultsDir, ticket, pipeline, "abstained.json");
  if (!existsSync(path)) return;
  const existing = JSON.parse(readFileSync(path, "utf-8")) as AbstentionRecord;
  const updated = { ...existing, ...updates };
  writeFileSync(path, JSON.stringify(updated, null, 2), "utf-8");
}

/**
 * Archive existing results for a ticket (e.g. on reset):
 *   results/<ticket> → results/archive/<timestamp>/<ticket>
 */
export function archiveResults(
  resultsDir: string,
  ticket: string,
): void {
  const src = join(resultsDir, ticket);
  if (!existsSync(src)) return;
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = join(resultsDir, "archive", ts, ticket);
  mkdirSync(resolve(dest, ".."), { recursive: true });
  // Synchronous rename — atomic on the same filesystem and safe to await before continuing.
  renameSync(src, dest);
}

/**
 * Ensure all required results subdirectories exist.
 */
export function ensureResultsDirs(
  resultsDir: string,
  ticket: string,
): void {
  for (const pipeline of ["treatment", "control"] as Pipeline[]) {
    mkdirSync(join(resultsDir, ticket, pipeline), { recursive: true });
  }
}
