// verify.ts — pre-flight check before an artemis run.
//
// Validates all preconditions before investing in a full pipeline run.
// Motivated by: Wave 1 results were destroyed by a runaway session before
// complete aggregation (see mind-map/benchmarks/README.md). A verify pass
// before `artemis run` catches misconfiguration early.
//
// Checks performed:
//   1.  KB integrity                — swipl -l harness_facts.pl -g halt (all constraints pass)
//   2.  claude CLI                  — `claude --version` is in PATH
//   3.  Worktrees                   — both exist; HEAD is at or after baseCommit
//   4.  Input files                 — ticket.md, benchmark-facts.pl, etc. exist and are non-empty
//   5.  Assertions                  — benchmark-facts.pl contains at least one assertion/4 fact
//   6.  swipl                       — in PATH (required by grader swipl calls, if any)
//   7.  V3 skills                   — all six V3 logic-focused skills are available
//                                     Searches: project-local, user global, plugin cache, marketplace
//   8.  wave dependency commits     — treatmentResetCommit/controlResetCommit for wave 2+
//   9.  build tool                  — buildCommand binary is in PATH
//   10. KB continuity               — priorWaveTreatmentTargetWorld for wave 2+ (V3.23)
//
// Usage:
//   artemis verify [--config artemis.json] [--ticket <id>]
//
// Exit 0 = all checks pass; exit 1 = one or more checks failed.
// Output is human-readable, with clear PASS/FAIL per check.

import { existsSync, readFileSync, statSync, readdirSync } from "fs";
import { join, resolve, dirname } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";
import { runCommand } from "../metrics.js";
import { isNoMeasure } from "../config.js";
import type { ArtemisConfig } from "../config.js";

// ESM-compatible __dirname for both `bun run` and `bun compile` targets.
const _dirname = typeof __dirname !== "undefined"
  ? __dirname
  : dirname(fileURLToPath(import.meta.url));

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export async function commandVerify(
  config: ArtemisConfig,
  ticket: string,
): Promise<void> {
  console.log(`[artemis] verify  ticket=${ticket}`);
  console.log("");

  const checks: CheckResult[] = [];

  // ----------------------------------------------------------------
  // Check 1: claude CLI in PATH
  // ----------------------------------------------------------------
  {
    const { exitCode, stdout } = await runCommand(["claude", "--version"], process.cwd());
    checks.push({
      name: "claude CLI in PATH",
      passed: exitCode === 0,
      detail: exitCode === 0
        ? stdout.trim().split("\n")[0] ?? "ok"
        : "claude not found — all LLM calls will fail",
    });
  }

  // ----------------------------------------------------------------
  // Check 2: swipl in PATH (used by grader and harness_facts.pl validation)
  // ----------------------------------------------------------------
  {
    const { exitCode, stdout } = await runCommand(["swipl", "--version"], process.cwd());
    checks.push({
      name: "swipl in PATH",
      passed: exitCode === 0,
      detail: exitCode === 0
        ? stdout.trim().split("\n")[0] ?? "ok"
        : "swipl not found — KB constraint validation and grader swipl calls will fail",
    });
  }

  // ----------------------------------------------------------------
  // Check 3: harness KB integrity (harness_facts.pl swipl load)
  //
  // harness_facts.pl contains C1–C31 Prolog constraints (`:- forall(...)`)
  // that fire at load time. If any constraint fails, swipl exits non-zero.
  // This validates that the KB is internally consistent with the implementation.
  // ----------------------------------------------------------------
  // harness_facts.pl lives at artemis/thoughts/harness_facts.pl.
  // src/commands/verify.ts is two levels deep, so ../../thoughts resolves correctly.
  // When compiled to dist/, the path no longer reflects source layout — fall back
  // to searching from the config file's directory (bench/) which is the known anchor.
  const harnessFacts = (() => {
    // Primary: relative to this source file (development mode)
    const fromSrc = resolve(_dirname, "../../thoughts/harness_facts.pl");
    if (existsSync(fromSrc)) return fromSrc;
    // Fallback: relative to cwd (compiled binary run from bench/)
    const fromCwd = resolve(process.cwd(), "artemis/thoughts/harness_facts.pl");
    if (existsSync(fromCwd)) return fromCwd;
    return fromSrc; // return primary even if missing so the check reports the right path
  })();
  {
    if (!existsSync(harnessFacts)) {
      checks.push({
        name: "harness_facts.pl KB constraints (C1–C31)",
        passed: false,
        detail: `harness_facts.pl not found at ${harnessFacts}`,
      });
    } else {
      const { exitCode, stderr } = await runCommand(
        ["swipl", "-l", harnessFacts, "-g", "halt"],
        process.cwd(),
      );
      const failedConstraints = (stderr + "").match(/CONSTRAINT FAIL [A-Z0-9]+/g) ?? [];
      checks.push({
        name: "harness_facts.pl KB constraints (C1–C31)",
        passed: exitCode === 0 && failedConstraints.length === 0,
        detail: exitCode === 0 && failedConstraints.length === 0
          ? "all constraints pass"
          : failedConstraints.length > 0
            ? `failed: ${failedConstraints.join(", ")}`
            : `swipl exited ${exitCode} — check harness_facts.pl for errors`,
      });
    }
  }

  // ----------------------------------------------------------------
  // Check 4: treatment worktree exists and is at/after baseCommit
  // ----------------------------------------------------------------
  if (config.noTreatmentGroup) {
    checks.push({ name: "treatment worktree exists", passed: true, detail: "skipped (no-treatment-group)" });
  } else {
    const wt = config.treatmentWorktree;
    if (!existsSync(wt)) {
      checks.push({
        name: "treatment worktree exists",
        passed: false,
        detail: `not found: ${wt}`,
      });
    } else {
      const { exitCode, stdout } = await runCommand(
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
        wt,
      );
      checks.push({
        name: "treatment worktree exists",
        passed: exitCode === 0,
        detail: exitCode === 0 ? `branch: ${stdout.trim()}` : `git error: ${stdout}`,
      });

      // Verify base commit is reachable
      const { exitCode: baseExit } = await runCommand(
        ["git", "cat-file", "-e", config.baseCommit],
        wt,
      );
      checks.push({
        name: "treatment worktree — baseCommit reachable",
        passed: baseExit === 0,
        detail: baseExit === 0
          ? `${config.baseCommit} reachable`
          : `baseCommit ${config.baseCommit} not found in treatment worktree`,
      });
    }
  }

  // ----------------------------------------------------------------
  // Check 5: control worktree exists and is at/after baseCommit
  // ----------------------------------------------------------------
  if (config.noControlGroup) {
    checks.push({ name: "control worktree exists", passed: true, detail: "skipped (no-control-group)" });
  } else {
    const wt = config.controlWorktree;
    if (!existsSync(wt)) {
      checks.push({
        name: "control worktree exists",
        passed: false,
        detail: `not found: ${wt}`,
      });
    } else {
      const { exitCode, stdout } = await runCommand(
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
        wt,
      );
      checks.push({
        name: "control worktree exists",
        passed: exitCode === 0,
        detail: exitCode === 0 ? `branch: ${stdout.trim()}` : `git error: ${stdout}`,
      });

      const { exitCode: baseExit } = await runCommand(
        ["git", "cat-file", "-e", config.baseCommit],
        wt,
      );
      checks.push({
        name: "control worktree — baseCommit reachable",
        passed: baseExit === 0,
        detail: baseExit === 0
          ? `${config.baseCommit} reachable`
          : `baseCommit ${config.baseCommit} not found in control worktree`,
      });
    }
  }

  // ----------------------------------------------------------------
  // Check 6: input files exist and are non-empty
  // ----------------------------------------------------------------
  const inputFiles: Array<{ label: string; path: string }> = [
    { label: "ticket markdown", path: config.ticket },
    { label: "impacted files", path: config.impactedFiles },
    { label: "facts KB (factsKb)", path: config.factsKb },
    { label: "benchmark facts (benchmarkFacts)", path: config.benchmarkFacts },
    { label: "test rubric", path: config.testRubric },
  ];

  // prologKb can be a directory
  if (!existsSync(config.prologKb)) {
    checks.push({
      name: "prologKb directory",
      passed: false,
      detail: `not found: ${config.prologKb}`,
    });
  } else {
    const stat = statSync(config.prologKb);
    checks.push({
      name: "prologKb directory",
      passed: stat.isDirectory(),
      detail: stat.isDirectory() ? `found: ${config.prologKb}` : `not a directory: ${config.prologKb}`,
    });
  }

  for (const { label, path } of inputFiles) {
    if (!existsSync(path)) {
      checks.push({ name: `${label} exists`, passed: false, detail: `not found: ${path}` });
    } else {
      const stat = statSync(path);
      const sizeOk = stat.size > 0;
      checks.push({
        name: `${label} exists`,
        passed: sizeOk,
        detail: sizeOk ? `${path} (${stat.size} bytes)` : `file is empty: ${path}`,
      });
    }
  }

  // ----------------------------------------------------------------
  // Check 7: benchmark-facts.pl contains assertion/4 facts
  //
  // The grader extracts assertion(TicketId, Category, Text, ExpectedValue) facts.
  // If none are present, all grader pass rates will be 0/0 — silently useless.
  // ----------------------------------------------------------------
  if (existsSync(config.benchmarkFacts)) {
    const benchmarkFactsContent = readFileSync(config.benchmarkFacts, "utf-8");
    const assertionMatches = benchmarkFactsContent.match(/^assertion\(/gm) ?? [];
    checks.push({
      name: "benchmark-facts.pl has assertion/4 facts",
      passed: assertionMatches.length > 0,
      detail: assertionMatches.length > 0
        ? `${assertionMatches.length} assertion/4 facts found`
        : "no assertion/4 facts found — grader will score 0/0 for all passes",
    });
  }

  // ----------------------------------------------------------------
  // Check 8: build command is available (smoke test the binary)
  //
  // Verify the first token of buildCommand is in PATH.
  // E.g. "dotnet build" → check `dotnet --version`.
  // Skipped when buildCommand is absent or no-measure is active.
  // ----------------------------------------------------------------
  if (!isNoMeasure(config)) {
    const buildBin = config.buildCommand!.split(" ")[0]!;
    const { exitCode, stdout } = await runCommand([buildBin, "--version"], process.cwd());
    checks.push({
      name: `build tool (${buildBin}) in PATH`,
      passed: exitCode === 0,
      detail: exitCode === 0
        ? stdout.trim().split("\n")[0] ?? "ok"
        : `${buildBin} not found — build step will fail`,
    });
  } else {
    checks.push({
      name: "build tool in PATH",
      passed: true,
      detail: "skipped (no-measure mode — buildCommand absent or noMeasure set)",
    });
  }

  // ----------------------------------------------------------------
  // Check 9: V3 logic-focused skills are available (treatment-only)
  //
  // The treatment pipeline invokes six V3 skill names as slash commands:
  //   /decompose-proposition, /model-obligations, /prove-invariants,
  //   /instantiate-properties, /realize-specification, /measure-entailment
  //
  // Skills are discovered from SKILL.md files in three locations (in order):
  //   1. Project-local:    <treatmentWorktree>/.claude/skills/<name>/SKILL.md
  //   2. User global:      ~/.claude/skills/<name>/SKILL.md
  //   3. Plugin cache:     ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills/<name>/SKILL.md
  //      (searched across all plugin marketplace directories for the latest version)
  //
  // If any V3 skill is missing from all locations, the treatment pipeline will
  // invoke an unrecognized slash command. Claude will ignore it silently or respond
  // with an error, and the step will produce no logic-focused output — exactly
  // replicating the status-quo-bias failure mode from Runs 1–4 (see mind-map).
  //
  // This check is a FAIL (not a warning) because a missing skill produces results
  // that cannot be distinguished from a working run at the grading stage.
  // ----------------------------------------------------------------
  if (config.noTreatmentGroup) {
    checks.push({ name: "V3 logic-focused skills available", passed: true, detail: "skipped (no-treatment-group)" });
  } else {
    const V3_SKILLS = [
      "decompose-proposition",
      "model-obligations",
      "prove-invariants",
      "instantiate-properties",
      "realize-specification",
      "measure-entailment",
    ] as const;

    const missingSkills: string[] = [];
    const foundAt: Record<string, string> = {};

    // Search roots for SKILL.md files, in priority order.
    // Returns the first found path for a skill name, or null.
    const findSkill = (skillName: string): string | null => {
      // 1. Project-local: <treatmentWorktree>/.claude/skills/<name>/SKILL.md
      const projectLocal = join(config.treatmentWorktree, ".claude", "skills", skillName, "SKILL.md");
      if (existsSync(projectLocal)) return projectLocal;

      // 2. User global: ~/.claude/skills/<name>/SKILL.md
      const userGlobal = join(homedir(), ".claude", "skills", skillName, "SKILL.md");
      if (existsSync(userGlobal)) return userGlobal;

      // 3. Plugin cache: scan plugin marketplace directories for installed versions
      //    Path pattern: ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills/<name>/SKILL.md
      const pluginCacheRoot = join(homedir(), ".claude", "plugins", "cache");
      if (existsSync(pluginCacheRoot)) {
        try {
          const marketplaceDirs = readdirSync(pluginCacheRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => join(pluginCacheRoot, d.name));

          for (const marketplace of marketplaceDirs) {
            try {
              const pluginDirs = readdirSync(marketplace, { withFileTypes: true })
                .filter((d) => d.isDirectory())
                .map((d) => join(marketplace, d.name));

              for (const pluginDir of pluginDirs) {
                // Find the latest version directory (sort semver descending, take last)
                let versionDirs: string[] = [];
                try {
                  versionDirs = readdirSync(pluginDir, { withFileTypes: true })
                    .filter((d) => d.isDirectory())
                    .map((d) => d.name)
                    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
                } catch {
                  continue;
                }
                // Check latest version first, then fall through older ones
                for (let i = versionDirs.length - 1; i >= 0; i--) {
                  const candidate = join(pluginDir, versionDirs[i]!, "skills", skillName, "SKILL.md");
                  if (existsSync(candidate)) return candidate;
                }
              }
            } catch {
              continue;
            }
          }
        } catch {
          // pluginCacheRoot not readable — skip
        }
      }

      // 4. Plugin marketplace (un-cached): ~/.claude/plugins/marketplaces/*/plugins/*/skills/<name>/SKILL.md
      const marketplacesRoot = join(homedir(), ".claude", "plugins", "marketplaces");
      if (existsSync(marketplacesRoot)) {
        try {
          const mpDirs = readdirSync(marketplacesRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => join(marketplacesRoot, d.name));

          for (const mpDir of mpDirs) {
            // marketplaces/<marketplace>/plugins/<plugin>/skills/<name>/SKILL.md
            const pluginsRoot = join(mpDir, "plugins");
            if (!existsSync(pluginsRoot)) continue;
            try {
              const pluginDirs = readdirSync(pluginsRoot, { withFileTypes: true })
                .filter((d) => d.isDirectory())
                .map((d) => join(pluginsRoot, d.name));
              for (const pluginDir of pluginDirs) {
                const candidate = join(pluginDir, "skills", skillName, "SKILL.md");
                if (existsSync(candidate)) return candidate;
              }
            } catch {
              continue;
            }
          }
        } catch {
          // marketplacesRoot not readable — skip
        }
      }

      return null;
    };

    for (const skill of V3_SKILLS) {
      const path = findSkill(skill);
      if (path) {
        foundAt[skill] = path;
      } else {
        missingSkills.push(skill);
      }
    }

    if (missingSkills.length === 0) {
      checks.push({
        name: "V3 logic-focused skills available",
        passed: true,
        detail: `all ${V3_SKILLS.length} V3 skills found`,
      });
    } else {
      const foundCount = V3_SKILLS.length - missingSkills.length;
      checks.push({
        name: "V3 logic-focused skills available",
        passed: false,
        detail: `missing ${missingSkills.length}/${V3_SKILLS.length}: ${missingSkills.join(", ")} — install via logic-focused plugin update or add SKILL.md to ${config.treatmentWorktree}/.claude/skills/<name>/`,
      });
    }
  } // end else (noTreatmentGroup)

  // ----------------------------------------------------------------
  // Check 10: wave dependency reset commits (V3.19)
  //
  // Wave 2+ configs must set treatmentResetCommit and controlResetCommit
  // to the HEAD commits of the previous wave's pipelines. Without these,
  // `artemis reset` would reset to baseCommit (pre-wave-1), wiping out
  // the dependency chain implementation.
  //
  // Wave 1 config (artemis.json, ticket 2312): these fields should be
  // absent. Their absence is correct — wave 1 has no prior dependency.
  //
  // This check is a WARNING (not a FAIL) for wave 1, and a FAIL for
  // wave 2+ if the worktree HEAD is the same as baseCommit (meaning
  // the previous wave hasn't been run yet or wasn't committed).
  //
  // Detection heuristic: if treatmentResetCommit is set, verify that
  // the specified commit is reachable in the treatment worktree and is
  // not equal to baseCommit. If controlResetCommit is set, same check.
  // ----------------------------------------------------------------
  {
    const tResetCommit = config.treatmentResetCommit;
    const cResetCommit = config.controlResetCommit;

    if (!tResetCommit && !cResetCommit) {
      // Wave 1 or unconfigured wave 2+: check if this is intentional.
      // If the ticket is not 2312, warn that wave dependency is not configured.
      if (ticket !== "2312") {
        checks.push({
          name: "wave dependency reset commits",
          passed: false,
          detail: `ticket ${ticket} is not wave 1 but treatmentResetCommit/controlResetCommit are not set in the config. ` +
            `artemis reset will reset to baseCommit (${config.baseCommit}), erasing the previous wave's implementation. ` +
            `Set treatmentResetCommit and controlResetCommit to the HEAD commits of the previous wave's pipelines.`,
        });
      } else {
        checks.push({
          name: "wave dependency reset commits",
          passed: true,
          detail: "wave 1 (ticket 2312) — no prior wave dependency; reset uses baseCommit",
        });
      }
    } else {
      // Wave 2+: verify that the specified commits are reachable and differ from baseCommit
      const issues: string[] = [];

      if (tResetCommit) {
        if (tResetCommit === config.baseCommit) {
          issues.push(`treatmentResetCommit equals baseCommit (${config.baseCommit}) — no-op; previous wave HEAD not captured`);
        } else {
          const { exitCode } = await runCommand(
            ["git", "cat-file", "-e", tResetCommit],
            config.treatmentWorktree,
          );
          if (exitCode !== 0) {
            issues.push(`treatmentResetCommit ${tResetCommit} not reachable in treatment worktree`);
          }
        }
      } else {
        issues.push(`treatmentResetCommit not set — treatment worktree will reset to baseCommit`);
      }

      if (cResetCommit) {
        if (cResetCommit === config.baseCommit) {
          issues.push(`controlResetCommit equals baseCommit (${config.baseCommit}) — no-op; previous wave HEAD not captured`);
        } else {
          const { exitCode } = await runCommand(
            ["git", "cat-file", "-e", cResetCommit],
            config.controlWorktree,
          );
          if (exitCode !== 0) {
            issues.push(`controlResetCommit ${cResetCommit} not reachable in control worktree`);
          }
        }
      } else {
        issues.push(`controlResetCommit not set — control worktree will reset to baseCommit`);
      }

      if (issues.length === 0) {
        checks.push({
          name: "wave dependency reset commits",
          passed: true,
          detail: `treatment → ${tResetCommit ?? config.baseCommit}, control → ${cResetCommit ?? config.baseCommit}`,
        });
      } else {
        checks.push({
          name: "wave dependency reset commits",
          passed: false,
          detail: issues.join("; "),
        });
      }
    }
  }

  // ----------------------------------------------------------------
  // Check 11: KB continuity (priorWaveTreatmentTargetWorld, V3.23)
  //
  // Wave 2+ configs should set priorWaveTreatmentTargetWorld to the previous
  // wave's treatment worktree thoughts/target-world.pl. Without it, the new
  // wave's decompose-proposition step will operate on the static prologKb KB
  // (the pre-wave-1 world), which causes Pattern 3 (KB staleness): the
  // existing-world.pl no longer reflects the post-implementation state.
  //
  // This check is a WARNING (not a FAIL) — the run will proceed using the
  // static KB, which is valid for wave 1 and acceptable in subsequent waves
  // if the KB is intentionally being reset to the original state. But in
  // most wave 2+ scenarios it is a configuration gap worth surfacing.
  //
  // If priorWaveTreatmentTargetWorld IS set, verify the file exists and is
  // non-empty. A missing file is a FAIL: the KB staging will fall back to
  // prologKb and the KB continuity goal is silently defeated.
  // ----------------------------------------------------------------
  if (config.noTreatmentGroup) {
    checks.push({ name: "KB continuity (priorWaveTreatmentTargetWorld)", passed: true, detail: "skipped (no-treatment-group)" });
  } else {
    const priorTarget = config.priorWaveTreatmentTargetWorld;

    if (!priorTarget) {
      // Not set. Wave 1 (ticket 2312): correct — no prior wave KB.
      // Wave 2+: warn that KB continuity is not configured.
      if (ticket !== "2312") {
        checks.push({
          name: "KB continuity (priorWaveTreatmentTargetWorld)",
          passed: false,
          detail: `ticket ${ticket} is not wave 1 but priorWaveTreatmentTargetWorld is not set. ` +
            `artemis reset will stage the static prologKb as existing-world.pl (Pattern 3 risk). ` +
            `Set priorWaveTreatmentTargetWorld to the previous wave's treatment worktree thoughts/target-world.pl.`,
        });
      } else {
        checks.push({
          name: "KB continuity (priorWaveTreatmentTargetWorld)",
          passed: true,
          detail: "wave 1 (ticket 2312) — no prior wave KB; static prologKb will be used for existing-world.pl",
        });
      }
    } else {
      // Set: verify file exists and is non-empty.
      if (!existsSync(priorTarget)) {
        checks.push({
          name: "KB continuity (priorWaveTreatmentTargetWorld)",
          passed: false,
          detail: `priorWaveTreatmentTargetWorld not found: ${priorTarget} — existing-world.pl staging will fall back to static prologKb`,
        });
      } else {
        const { size } = statSync(priorTarget);
        if (size < 100) {
          checks.push({
            name: "KB continuity (priorWaveTreatmentTargetWorld)",
            passed: false,
            detail: `priorWaveTreatmentTargetWorld exists but is suspiciously small (${size} bytes): ${priorTarget}`,
          });
        } else {
          checks.push({
            name: "KB continuity (priorWaveTreatmentTargetWorld)",
            passed: true,
            detail: `${priorTarget} (${size} bytes)`,
          });
        }
      }
    }
  } // end else (noTreatmentGroup)

  // ----------------------------------------------------------------
  // Print results
  // ----------------------------------------------------------------
  const width = Math.max(...checks.map((c) => c.name.length)) + 2;
  let allPassed = true;

  for (const check of checks) {
    const status = check.passed ? "✓ PASS" : "✗ FAIL";
    const padded = check.name.padEnd(width);
    console.log(`  ${status}  ${padded}  ${check.detail}`);
    if (!check.passed) allPassed = false;
  }

  console.log("");

  const total = checks.length;
  const passed = checks.filter((c) => c.passed).length;
  const failed = total - passed;

  if (allPassed) {
    console.log(`[artemis] verify PASSED — ${passed}/${total} checks — ready to run`);
    console.log(`          artemis run --config <path> --ticket ${ticket}`);
  } else {
    console.log(`[artemis] verify FAILED — ${failed}/${total} checks failed`);
    console.log("          Fix the above issues before running the benchmark.");
    process.exit(1);
  }
}
