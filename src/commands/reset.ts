// reset.ts — archive results, git reset worktrees, re-apply permissions.
//
// V3 protocol: after resetting worktrees, stage input files into thoughts/.
//
// Files staged into treatment worktree thoughts/:
//   - ticket.md              (from config.ticket)
//   - impacted-files.md      (from config.impactedFiles)
//   - ticket-impact_facts.pl (from config.factsKb)
//   - existing-world.pl      (V3.23: from config.priorWaveTreatmentTargetWorld if present,
//                             otherwise from config.prologKb directory)
//
// Files staged into control worktree thoughts/:
//   - ticket.md              (from config.ticket)
//   - impacted-files.md      (from config.impactedFiles)
//
// Staging ticket.md and impacted-files.md into both worktrees ensures that
// logic-focused skill invocations (cwd = worktree) can read these artifacts
// directly via their own file reads. This matches the staged_input facts
// declared in thoughts/harness_facts.pl.
//
// The Prolog KB is NOT staged into the control worktree — the control
// pipeline has no formal reasoning skills and must not access the KB.

import { existsSync, readdirSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, basename } from "path";
import { archiveResults } from "../results.js";
import { applyBothWorktreePermissions } from "../permissions.js";
import { runCommand } from "../metrics.js";
import type { ArtemisConfig } from "../config.js";

export async function commandReset(
  config: ArtemisConfig,
  ticket: string,
): Promise<void> {
  console.log(`[artemis] reset  ticket=${ticket}`);

  // Archive existing results
  archiveResults(config.resultsDir, ticket);
  console.log("[artemis] archived existing results");

  // Resolve per-pipeline reset commits (V3.19 wave dependency support).
  // Wave 1 (no treatmentResetCommit/controlResetCommit set): both reset to baseCommit.
  // Wave 2+: reset to the previous wave's implementation HEAD so the new wave
  // starts from the prior ticket's completed codebase.
  // baseCommit is NOT used for reset here — it remains the scoring diff baseline.
  const treatmentResetCommit = config.treatmentResetCommit ?? config.baseCommit;
  const controlResetCommit = config.controlResetCommit ?? config.baseCommit;

  const treatmentLabel = config.treatmentResetCommit
    ? `treatmentResetCommit=${config.treatmentResetCommit}`
    : `baseCommit=${config.baseCommit}`;
  const controlLabel = config.controlResetCommit
    ? `controlResetCommit=${config.controlResetCommit}`
    : `baseCommit=${config.baseCommit}`;

  // Reset worktrees (skipping disabled groups)
  await Promise.all([
    config.noTreatmentGroup ? Promise.resolve() : resetWorktree(config.treatmentWorktree, treatmentResetCommit),
    config.noControlGroup   ? Promise.resolve() : resetWorktree(config.controlWorktree, controlResetCommit),
  ]);
  const resetLabels = [
    config.noTreatmentGroup ? "treatment: skipped" : `treatment: ${treatmentLabel}`,
    config.noControlGroup   ? "control: skipped"   : `control: ${controlLabel}`,
  ].join(", ");
  console.log(`[artemis] worktrees reset (${resetLabels})`);

  // Stage input files into both worktrees' thoughts/ directories (V3 protocol)
  stageKbFiles(config);
  console.log("[artemis] input files staged into worktree thoughts/ directories");

  // Re-apply permissions
  applyBothWorktreePermissions(config.treatmentWorktree, config.controlWorktree);
  console.log("[artemis] permissions re-applied");

  console.log(`[artemis] reset complete for ticket=${ticket}`);
}

async function resetWorktree(worktree: string, baseCommit: string): Promise<void> {
  // Reset to base commit, discard all changes
  await runCommand(["git", "reset", "--hard", baseCommit], worktree);
  // Clean untracked files (excluding .claude/)
  await runCommand(["git", "clean", "-fd", "--exclude=.claude/"], worktree);
}

/**
 * Stage input files into both worktrees' thoughts/ directories.
 * Exported so commandRun can call it defensively before starting the pipeline
 * if the files are not already present (e.g. when running without a prior reset).
 *
 * @public
 *
 * Treatment worktree staging:
 * - config.ticket            → thoughts/ticket.md
 * - config.impactedFiles     → thoughts/impacted-files.md
 * - config.factsKb           → thoughts/ticket-impact_facts.pl
 *   (the hand-authored per-ticket facts KB)
 * - existing-world.pl source (one of two, in priority order):
 *   1. config.priorWaveTreatmentTargetWorld (V3.23): path to the previous wave's
 *      treatment worktree thoughts/target-world.pl. When present, this file is
 *      staged as thoughts/existing-world.pl — the KB state left by the previous
 *      wave becomes the input KB for the next wave (Pattern 3 closure).
 *   2. config.prologKb (dir): static hand-authored world (wave 1 default).
 *      If it contains an existing-world.pl, copy it directly.
 *      If it contains multiple .pl files, concatenate them with boundary comments.
 *
 * Control worktree staging:
 * - config.ticket            → thoughts/ticket.md
 * - config.impactedFiles     → thoughts/impacted-files.md
 *   (Prolog KB is NOT staged — control pipeline has no formal reasoning skills)
 *
 * Staging ticket.md and impacted-files.md into the worktree thoughts/ directory
 * ensures that logic-focused skill invocations (cwd = worktree) can read these
 * artifacts directly via their own file reads, rather than depending solely on
 * the inline content the harness passes in the prompt. This matches the
 * staged_input facts declared in thoughts/harness_facts.pl.
 */
export function stageKbFiles(config: ArtemisConfig): void {
  // ----------------------------------------------------------------
  // Treatment worktree: ticket.md, impacted-files.md, KB files
  // ----------------------------------------------------------------
  if (config.noTreatmentGroup) {
    console.log("[artemis]   treatment staging skipped (no-treatment-group)");
  } else {
  const treatmentThoughtsDir = join(config.treatmentWorktree, "thoughts");
  mkdirSync(treatmentThoughtsDir, { recursive: true });

  if (existsSync(config.ticket)) {
    copyFileSync(config.ticket, join(treatmentThoughtsDir, "ticket.md"));
    console.log(`[artemis]   staged ${basename(config.ticket)} → treatment/thoughts/ticket.md`);
  } else {
    console.warn(`[artemis]   WARNING: ticket not found at ${config.ticket}`);
  }

  if (existsSync(config.impactedFiles)) {
    copyFileSync(config.impactedFiles, join(treatmentThoughtsDir, "impacted-files.md"));
    console.log(`[artemis]   staged ${basename(config.impactedFiles)} → treatment/thoughts/impacted-files.md`);
  } else {
    console.warn(`[artemis]   WARNING: impactedFiles not found at ${config.impactedFiles}`);
  }

  if (existsSync(config.factsKb)) {
    copyFileSync(config.factsKb, join(treatmentThoughtsDir, "ticket-impact_facts.pl"));
    console.log(`[artemis]   staged ${basename(config.factsKb)} → treatment/thoughts/ticket-impact_facts.pl`);
  } else {
    console.warn(`[artemis]   WARNING: factsKb not found at ${config.factsKb}`);
  }

  // Stage test-quality-rubric.md — the instantiate-properties skill reads it
  // from thoughts/ when running with cwd = treatment worktree, in addition to
  // receiving it inline in the harness prompt.
  if (existsSync(config.testRubric)) {
    copyFileSync(config.testRubric, join(treatmentThoughtsDir, "test-quality-rubric.md"));
    console.log(`[artemis]   staged ${basename(config.testRubric)} → treatment/thoughts/test-quality-rubric.md`);
  } else {
    console.warn(`[artemis]   WARNING: testRubric not found at ${config.testRubric}`);
  }

  // Stage existing-world.pl.
  // Wave 2+ (priorWaveTreatmentTargetWorld set): use the previous wave's
  // target-world.pl as the new existing-world.pl. This closes Pattern 3 (KB
  // staleness) by forwarding the post-counterfactual KB state into the next wave.
  //
  // Wave 1 (priorWaveTreatmentTargetWorld absent): fall back to the static prologKb
  // directory, which contains the hand-authored pre-wave-1 world.
  if (config.priorWaveTreatmentTargetWorld) {
    const priorTarget = config.priorWaveTreatmentTargetWorld;
    if (!existsSync(priorTarget)) {
      console.warn(`[artemis]   WARNING: priorWaveTreatmentTargetWorld not found: ${priorTarget}`);
      console.warn(`[artemis]   Falling back to static prologKb for existing-world.pl`);
      if (!existsSync(config.prologKb)) {
        console.warn(`[artemis]   WARNING: prologKb directory not found at ${config.prologKb}`);
      } else {
        stageExistingWorld(config.prologKb, treatmentThoughtsDir);
      }
    } else {
      const dest = join(treatmentThoughtsDir, "existing-world.pl");
      copyFileSync(priorTarget, dest);
      console.log(`[artemis]   staged prior wave target-world.pl → treatment/thoughts/existing-world.pl`);
      console.log(`[artemis]   (KB continuity: Pattern 3 closed for wave ${config.priorWaveTreatmentTargetWorld})`);
    }
  } else {
    if (!existsSync(config.prologKb)) {
      console.warn(`[artemis]   WARNING: prologKb directory not found at ${config.prologKb}`);
    } else {
      stageExistingWorld(config.prologKb, treatmentThoughtsDir);
    }
  }

  } // end treatment staging

  // ----------------------------------------------------------------
  // Control worktree: ticket.md and impacted-files.md only
  // (Prolog KB is not staged — control has no formal reasoning skills)
  // ----------------------------------------------------------------
  if (config.noControlGroup) {
    console.log("[artemis]   control staging skipped (no-control-group)");
  } else {
    const controlThoughtsDir = join(config.controlWorktree, "thoughts");
    mkdirSync(controlThoughtsDir, { recursive: true });

    if (existsSync(config.ticket)) {
      copyFileSync(config.ticket, join(controlThoughtsDir, "ticket.md"));
      console.log(`[artemis]   staged ${basename(config.ticket)} → control/thoughts/ticket.md`);
    }

    if (existsSync(config.impactedFiles)) {
      copyFileSync(config.impactedFiles, join(controlThoughtsDir, "impacted-files.md"));
      console.log(`[artemis]   staged ${basename(config.impactedFiles)} → control/thoughts/impacted-files.md`);
    }
  }
}

/**
 * Stage existing-world.pl from a prologKb directory into a thoughts/ directory.
 *
 * If the directory contains an existing-world.pl directly, copy it verbatim.
 * Otherwise, concatenate all .pl files in sorted order with boundary comments.
 */
function stageExistingWorld(prologDir: string, thoughtsDir: string): void {
  const dest = join(thoughtsDir, "existing-world.pl");

  // If existing-world.pl already exists in the KB directory, use it directly
  const directFile = join(prologDir, "existing-world.pl");
  if (existsSync(directFile)) {
    copyFileSync(directFile, dest);
    console.log(`[artemis]   staged existing-world.pl → thoughts/existing-world.pl`);
    return;
  }

  // Otherwise concatenate all .pl files in the directory
  let plFiles: string[];
  try {
    plFiles = readdirSync(prologDir)
      .filter((f) => f.endsWith(".pl"))
      .sort()
      .map((f) => join(prologDir, f));
  } catch (e) {
    console.warn(`[artemis]   WARNING: could not read prologKb directory: ${e}`);
    return;
  }

  if (plFiles.length === 0) {
    console.warn(`[artemis]   WARNING: no .pl files found in prologKb directory ${prologDir}`);
    return;
  }

  const sections = plFiles.map((filePath) => {
    const content = readFileSync(filePath, "utf-8");
    return `% --- ${basename(filePath)} ---\n${content}`;
  });

  writeFileSync(dest, sections.join("\n\n"), "utf-8");
  console.log(`[artemis]   concatenated ${plFiles.length} .pl file(s) → thoughts/existing-world.pl`);
}
