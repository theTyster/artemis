// report.ts — generate a human-readable review markdown from pass snapshots.
//
// Aggregates all pass snapshots for a ticket into a single markdown document:
//   - Per-pass grader table (treatment vs. control)
//   - Judge dimension medians per pass
//   - Behavioral health signals (treatment only)
//   - Final summary comparison
//
// Output: results/<ticket>/review.md
//
// Called automatically at the end of `artemis run`, and available standalone:
//   artemis report --config artemis.json --ticket 2312

import { existsSync, readFileSync, writeFileSync, readdirSync } from "fs";
import { join } from "path";
import type { ArtemisConfig } from "../config.js";
import type { GradingResult } from "../runners/grader.js";
import type { JudgeAggregation } from "../runners/judge.js";
import type { BehavioralSummary } from "../behavioral.js";
import type { PassSnapshot } from "../results.js";

export async function commandReport(
  config: ArtemisConfig,
  ticket: string,
): Promise<void> {
  console.log(`[artemis] report  ticket=${ticket}`);

  const reviewPath = join(config.resultsDir, ticket, "review.md");
  const md = generateReview(config.resultsDir, ticket);
  writeFileSync(reviewPath, md, "utf-8");

  console.log(`[artemis] review written → ${reviewPath}`);
}

/**
 * Generate the full review markdown for a ticket.
 * Reads all pass-N-snapshot.json files for both pipelines.
 */
export function generateReview(resultsDir: string, ticket: string): string {
  const treatmentSnapshots = loadSnapshots(resultsDir, ticket, "treatment");
  const controlSnapshots = loadSnapshots(resultsDir, ticket, "control");

  const lines: string[] = [
    `# Benchmark Review — Ticket ${ticket}`,
    ``,
    `Generated: ${new Date().toISOString()}`,
    ``,
    `---`,
    ``,
    `## Summary`,
    ``,
  ];

  // Summary table: final pass score for each pipeline
  const treatmentFinal = treatmentSnapshots[treatmentSnapshots.length - 1];
  const controlFinal = controlSnapshots[controlSnapshots.length - 1];

  lines.push(`| Metric | Treatment | Control |`);
  lines.push(`|---|---|---|`);

  const tGrader = treatmentFinal?.grading_result as GradingResult | undefined;
  const cGrader = controlFinal?.grading_result as GradingResult | undefined;

  lines.push(
    `| Scope-adjusted pass rate (final) | ` +
    `${tGrader ? pct(tGrader.scopeAdjustedPassRate) : "—"} | ` +
    `${cGrader ? pct(cGrader.scopeAdjustedPassRate) : "—"} |`,
  );
  lines.push(
    `| Raw pass rate (final) | ` +
    `${tGrader ? pct(tGrader.passRate) : "—"} | ` +
    `${cGrader ? pct(cGrader.passRate) : "—"} |`,
  );
  lines.push(
    `| Assertions passed/total (final) | ` +
    `${tGrader ? `${tGrader.passed}/${tGrader.total}` : "—"} | ` +
    `${cGrader ? `${cGrader.passed}/${cGrader.total}` : "—"} |`,
  );
  lines.push(
    `| Scope adherence (final) | ` +
    `${tGrader ? `${tGrader.scopeAdherence}/5` : "—"} | ` +
    `${cGrader ? `${cGrader.scopeAdherence}/5` : "—"} |`,
  );
  lines.push(
    `| Judge median total (final) | ` +
    `${treatmentFinal ? `${treatmentFinal.judge_median_total}/100` : "—"} | ` +
    `${controlFinal ? `${controlFinal.judge_median_total}/100` : "—"} |`,
  );

  lines.push(``, `---`, ``);

  // Per-pass breakdown
  lines.push(`## Per-Pass Results`, ``);
  lines.push(`### Treatment Pipeline`, ``);
  appendPassTable(lines, treatmentSnapshots);
  lines.push(``, `### Control Pipeline`, ``);
  appendPassTable(lines, controlSnapshots);

  lines.push(``, `---`, ``);

  // Assertions detail for final pass
  lines.push(`## Assertion Detail (Final Pass)`, ``);
  lines.push(`### Treatment`, ``);
  appendAssertionTable(lines, tGrader);
  lines.push(``, `### Control`, ``);
  appendAssertionTable(lines, cGrader);

  lines.push(``, `---`, ``);

  // Judge dimension comparison
  lines.push(`## Judge Dimensions (Final Pass)`, ``);
  appendJudgeDimensions(lines, treatmentFinal, controlFinal);

  lines.push(``, `---`, ``);

  // Behavioral health (treatment only)
  lines.push(`## Behavioral Health — Treatment Pipeline`, ``);
  appendBehavioralTrend(lines, treatmentSnapshots);
  appendBehavioralSection(lines, treatmentSnapshots);

  lines.push(``, `---`, ``);

  // Abstention records
  lines.push(`## Abstention Records`, ``);
  appendAbstentionSection(lines, resultsDir, ticket);

  lines.push(``, `---`, ``);

  // Per-step transcript metrics (token costs, tool activity)
  lines.push(`## Per-Step Transcript Metrics`, ``);
  lines.push(`_Tool call counts, cache token usage, and error counts extracted from each step's stream-json transcript._`, ``);
  lines.push(`### Treatment Pipeline`, ``);
  appendTranscriptMetricsTable(lines, treatmentSnapshots);
  lines.push(``, `### Control Pipeline`, ``);
  appendTranscriptMetricsTable(lines, controlSnapshots);

  lines.push(``, `---`, ``);

  // Scope adjustment detail for final pass
  lines.push(`## Scope Adjustment Detail (Final Pass)`, ``);
  appendScopeDetail(lines, tGrader, cGrader);

  lines.push(``);

  return lines.join("\n");
}

// ----------------------------------------------------------------
// Section builders
// ----------------------------------------------------------------

function appendPassTable(lines: string[], snapshots: PassSnapshot[]): void {
  if (snapshots.length === 0) {
    lines.push(`_No pass snapshots found._`, ``);
    return;
  }

  lines.push(`| Pass | Step | Pass Rate | Scope-Adj | Judge Median | Scope Adherence |`);
  lines.push(`|---|---|---|---|---|---|`);

  for (const snap of snapshots) {
    const g = snap.grading_result as GradingResult | undefined;
    const stepMetas = snap.step_meta as Array<{ step_name: string }> | undefined;
    const lastStep = stepMetas?.[stepMetas.length - 1]?.step_name ?? "—";

    lines.push(
      `| ${snap.pass_number} | ${lastStep} | ` +
      `${g ? pct(g.passRate) : "—"} | ` +
      `${g ? pct(g.scopeAdjustedPassRate) : "—"} | ` +
      `${snap.judge_median_total > 0 ? `${snap.judge_median_total}/100` : "—"} | ` +
      `${g ? `${g.scopeAdherence}/5` : "—"} |`,
    );
  }
}

function appendAssertionTable(lines: string[], grader: GradingResult | undefined): void {
  if (!grader || grader.expectations.length === 0) {
    lines.push(`_No grader data._`, ``);
    return;
  }

  lines.push(`| ID | Assertion | Result | Evidence |`);
  lines.push(`|---|---|---|---|`);

  for (const exp of grader.expectations) {
    const result = exp.passed ? "✓ PASS" : "✗ FAIL";
    const evidence = exp.evidence.replace(/\|/g, "\\|").slice(0, 80);
    const text = exp.text.replace(/\|/g, "\\|").slice(0, 60);
    lines.push(`| ${exp.id} | ${text} | ${result} | ${evidence} |`);
  }

  if (grader.evalFeedback?.strengths?.length || grader.evalFeedback?.weaknesses?.length) {
    lines.push(``);
    lines.push(`**Grader feedback:**`);
    if (grader.evalFeedback.strengths?.length) {
      lines.push(`- Strengths: ${grader.evalFeedback.strengths.join("; ")}`);
    }
    if (grader.evalFeedback.weaknesses?.length) {
      lines.push(`- Weaknesses: ${grader.evalFeedback.weaknesses.join("; ")}`);
    }
    if (grader.evalFeedback.recommendations?.length) {
      lines.push(`- Recommendations: ${grader.evalFeedback.recommendations.join("; ")}`);
    }
  }
}

function appendJudgeDimensions(
  lines: string[],
  tSnap: PassSnapshot | undefined,
  cSnap: PassSnapshot | undefined,
): void {
  const DIMENSIONS = [
    ["property_coverage", 30],
    ["discriminating_power", 25],
    ["completeness", 20],
    ["clarity", 15],
    ["independence", 10],
  ] as const;

  lines.push(`| Dimension | Max | Treatment | Control |`);
  lines.push(`|---|---|---|---|`);

  for (const [dim, max] of DIMENSIONS) {
    const tJudge = tSnap?.judge_results as Array<{
      dimensions: Record<string, { score: number }>;
    }> | undefined;
    const cJudge = cSnap?.judge_results as Array<{
      dimensions: Record<string, { score: number }>;
    }> | undefined;

    const tScore = medianDimScore(tJudge, dim);
    const cScore = medianDimScore(cJudge, dim);

    lines.push(
      `| ${dim} | ${max} | ` +
      `${tScore !== null ? tScore.toFixed(1) : "—"} | ` +
      `${cScore !== null ? cScore.toFixed(1) : "—"} |`,
    );
  }
}

/**
 * Compact cross-pass trend table for behavioral health signals.
 * Answers the primary diagnostic question: did counterfactual framing
 * stay active through all passes, and did projection test ratio hold?
 *
 * A row with CFA=✗ is a status-quo-bias failure — the same failure mode
 * observed in Runs 1–4 (see mind-map/benchmarks/README.md).
 */
function appendBehavioralTrend(lines: string[], snapshots: PassSnapshot[]): void {
  const withBehavioral = snapshots.filter((s) => s.behavioral_summary != null);
  if (withBehavioral.length === 0) {
    lines.push(`_No behavioral data captured._`, ``);
    return;
  }

  lines.push(`### CFA Continuity Across Passes`, ``);
  lines.push(
    `> CFA = Counterfactual Framing Active. ` +
    `A ✗ in any pass indicates status-quo-bias regression (Runs 1–4 failure mode).`,
    ``,
  );

  lines.push(`| Pass | CFA | Prov. Coverage | Proj. Ratio | Adherence | CT Removal | Fragile | Backward | Sorry | P1 OWA |`);
  lines.push(`|---|---|---|---|---|---|---|---|---|---|`);

  for (const snap of withBehavioral) {
    const bs = snap.behavioral_summary as BehavioralSummary;
    const h = bs.health;
    lines.push(
      `| ${snap.pass_number} ` +
      `| ${h.counterfactual_framing_active ? "✓" : "✗ FAIL"} ` +
      `| ${h.provenance_annotation_coverage !== null ? pct(h.provenance_annotation_coverage) : "—"} ` +
      `| ${h.projection_test_ratio !== null ? pct(h.projection_test_ratio) : "—"} ` +
      `| ${h.adherence_rate !== null ? pct(h.adherence_rate) : "—"} ` +
      `| ${h.counterfactual_removal_rate !== null ? pct(h.counterfactual_removal_rate) : "—"} ` +
      `| ${h.fragile_negations_in_proof ? "⚠" : "✓"} ` +
      `| ${h.backward_loops_triggered ? "⚠" : "—"} ` +
      `| ${h.sorry_ratio !== null ? pct(h.sorry_ratio) : "—"} ` +
      `| ${h.trivial_owa_suspect_count !== null ? (h.trivial_owa_suspect_count > 0 ? `⚠ ${h.trivial_owa_suspect_count}` : "✓ 0") : "—"} |`,
    );
  }

  // Compute overall CFA continuity verdict
  const cfaActive = withBehavioral.filter(
    (s) => (s.behavioral_summary as BehavioralSummary).health.counterfactual_framing_active,
  ).length;
  const cfaTotal = withBehavioral.length;
  lines.push(``);
  if (cfaActive === cfaTotal) {
    lines.push(`**CFA continuity: ✓ active in all ${cfaTotal} passes.**`, ``);
  } else {
    lines.push(
      `**CFA continuity: ✗ active in ${cfaActive}/${cfaTotal} passes — ` +
      `status-quo-bias suspected in ${cfaTotal - cfaActive} pass(es).**`,
      ``,
    );
  }
}

function appendBehavioralSection(lines: string[], snapshots: PassSnapshot[]): void {
  // Find the last snapshot with a behavioral summary
  const withBehavioral = snapshots.filter((s) => s.behavioral_summary != null);
  if (withBehavioral.length === 0) {
    lines.push(`_No behavioral data captured._`, ``);
    return;
  }

  for (const snap of withBehavioral) {
    const bs = snap.behavioral_summary as BehavioralSummary;
    const h = bs.health;

    lines.push(`**Pass ${snap.pass_number} — Behavioral Health**`, ``);
    lines.push(`| Signal | Value |`);
    lines.push(`|---|---|`);
    lines.push(`| Counterfactual framing active | ${h.counterfactual_framing_active ? "✓ YES" : "✗ NO"} |`);
    lines.push(`| Provenance annotation coverage | ${h.provenance_annotation_coverage !== null ? pct(h.provenance_annotation_coverage) : "—"} |`);
    lines.push(`| Fragile negations in proof | ${h.fragile_negations_in_proof ? "⚠ YES" : "✓ NO"} |`);
    lines.push(`| Projection test ratio | ${h.projection_test_ratio !== null ? pct(h.projection_test_ratio) : "—"} |`);
    lines.push(`| Backward loops triggered | ${h.backward_loops_triggered ? "⚠ YES" : "✓ NO"} |`);
    lines.push(`| Sorry ratio (proof) | ${h.sorry_ratio !== null ? pct(h.sorry_ratio) : "—"} |`);
    lines.push(`| **Adherence rate** (measure-entailment) | ${h.adherence_rate !== null ? pct(h.adherence_rate) : "—"} |`);
    lines.push(`| **Counterfactual removal rate** | ${h.counterfactual_removal_rate !== null ? pct(h.counterfactual_removal_rate) : "—"} |`);
    lines.push(`| **Pattern 1 (trivial OWA) suspects** | ${h.trivial_owa_suspect_count !== null ? (h.trivial_owa_suspect_count > 0 ? `⚠ ${h.trivial_owa_suspect_count} (descriptive+absent+shared)` : `✓ 0`) : "— (Format 1 not available)"} |`);
    lines.push(``);

    // Step-level detail
    if (bs.decompose_proposition) {
      const d = bs.decompose_proposition;
      lines.push(
        `Claim decomposition: ${d.descriptive} descriptive, ` +
        `**${d.counterfactual} counterfactual**, ${d.prescriptive} prescriptive ` +
        `(provenance: ${d.negation_provenance.absent} absent, ${d.negation_provenance.contradicts} contradicts)`,
      );
      lines.push(``);
    }
    if (bs.prove_invariants) {
      const p = bs.prove_invariants;
      lines.push(
        `Proof outcomes: ${p.proved}/${p.total} proved, ` +
        `${p.provenance_annotated} annotated, sorry_total=${p.sorry_total}`,
      );
      lines.push(``);
    }
    if (bs.instantiate_properties) {
      const ip = bs.instantiate_properties;
      lines.push(
        `Test categories: ${ip.projection} projection, ${ip.behavioral_claim} behavioral_claim ` +
        `(${ip.removal_tests} removal tests, ${ip.reintroduction_tests} reintroduction tests)`,
      );
      lines.push(``);
    }
    if (bs.measure_entailment) {
      const me = bs.measure_entailment;
      const v = me.verdicts;
      lines.push(
        `**Entailment (measure-entailment):** ` +
        `shared=${v.shared}, gap=${v.gap}, contradiction=${v.contradiction}, extension=${v.extension} ` +
        `— adherence ${me.adherence_rate !== null ? pct(me.adherence_rate) : "n/a"}, ` +
        `CT removal ${me.counterfactual_removal_rate !== null ? pct(me.counterfactual_removal_rate) : "n/a"}`,
      );
      lines.push(``);

      // Per-label breakdown
      lines.push(`| Label | Shared | Gap | Contradiction | Extension |`);
      lines.push(`|---|---|---|---|---|`);
      for (const [label, lv] of Object.entries(me.by_label)) {
        const lVerdicts = lv as import("../behavioral.js").AdherenceVerdicts;
        lines.push(`| ${label} | ${lVerdicts.shared} | ${lVerdicts.gap} | ${lVerdicts.contradiction} | ${lVerdicts.extension} |`);
      }
      lines.push(``);
    }
  }
}

/**
 * Append a per-step transcript metrics table for all passes in a pipeline.
 *
 * Columns: Pass | Step | In Tokens | Out Tokens | Cache Created | Cache Read | Tool Calls | Errors | Turns
 *
 * "Cache Created" and "Cache Read" are the prompt-cache metrics from the
 * Anthropic API. High "Cache Read" values indicate effective prompt caching.
 * "Errors" counts tool_result blocks with is_error: true — a non-zero value
 * indicates the step had tool invocations that failed.
 *
 * The table aggregates all steps from the latest pass snapshot for each
 * pipeline. Steps are shown in execution order.
 */
function appendTranscriptMetricsTable(lines: string[], snapshots: PassSnapshot[]): void {
  if (snapshots.length === 0) {
    lines.push(`_No step data found._`, ``);
    return;
  }

  // Collect all step_meta from all passes; deduplicate by step_name keeping
  // the entry from the highest pass number (most up-to-date).
  const byStepName = new Map<string, { pass: number; meta: Record<string, unknown> }>();
  for (const snap of snapshots) {
    const metas = snap.step_meta as Array<Record<string, unknown>> | undefined;
    if (!metas) continue;
    for (const meta of metas) {
      const stepName = String(meta["step_name"] ?? "");
      const existing = byStepName.get(stepName);
      if (!existing || snap.pass_number > existing.pass) {
        byStepName.set(stepName, { pass: snap.pass_number, meta });
      }
    }
  }

  if (byStepName.size === 0) {
    lines.push(`_No step transcript metrics captured._`, ``);
    lines.push(`_(Transcript metrics are available from runs using artemis v0.2+)_`, ``);
    return;
  }

  // Sort by step_index
  const sorted = [...byStepName.values()].sort((a, b) => {
    const ai = Number(a.meta["step_index"] ?? 0);
    const bi = Number(b.meta["step_index"] ?? 0);
    return ai - bi;
  });

  lines.push(`| Step | In Tokens | Out Tokens | Cache Created | Cache Read | Tool Calls | Tools (top 3) | Errors | Turns | Duration |`);
  lines.push(`|---|---|---|---|---|---|---|---|---|---|`);

  for (const { meta } of sorted) {
    const stepName = String(meta["step_name"] ?? "?");
    const inTok = meta["token_input"] !== undefined ? fmt(Number(meta["token_input"])) : "—";
    const outTok = meta["token_output"] !== undefined ? fmt(Number(meta["token_output"])) : "—";
    const cacheCreated = meta["token_cache_created"] !== undefined ? fmt(Number(meta["token_cache_created"])) : "—";
    const cacheRead = meta["token_cache_read"] !== undefined ? fmt(Number(meta["token_cache_read"])) : "—";
    const toolCalls = meta["tool_calls"] !== undefined ? String(meta["tool_calls"]) : "—";
    const toolErrors = meta["tool_errors"] !== undefined
      ? (Number(meta["tool_errors"]) > 0 ? `⚠ ${meta["tool_errors"]}` : "0")
      : "—";
    const assistantTurns = meta["assistant_turns"] !== undefined ? String(meta["assistant_turns"]) : "—";
    const durationMs = meta["duration_ms"] !== undefined ? fmtDuration(Number(meta["duration_ms"])) : "—";

    // Top 3 tools by call count
    let topTools = "—";
    const breakdown = meta["tool_breakdown"] as Record<string, number> | undefined;
    if (breakdown && Object.keys(breakdown).length > 0) {
      topTools = Object.entries(breakdown)
        .slice(0, 3)
        .map(([name, count]) => `${name}:${count}`)
        .join(", ");
    }

    lines.push(
      `| ${stepName} | ${inTok} | ${outTok} | ${cacheCreated} | ${cacheRead} | ${toolCalls} | ${topTools} | ${toolErrors} | ${assistantTurns} | ${durationMs} |`,
    );
  }

  // Aggregate row: totals across all steps
  const totals = {
    tokenInput: 0,
    tokenOutput: 0,
    cacheCreated: 0,
    cacheRead: 0,
    toolCalls: 0,
    toolErrors: 0,
    durationMs: 0,
    hasMetrics: false,
  };

  for (const { meta } of sorted) {
    if (meta["token_cache_created"] !== undefined) {
      totals.hasMetrics = true;
      totals.tokenInput += Number(meta["token_input"] ?? 0);
      totals.tokenOutput += Number(meta["token_output"] ?? 0);
      totals.cacheCreated += Number(meta["token_cache_created"] ?? 0);
      totals.cacheRead += Number(meta["token_cache_read"] ?? 0);
      totals.toolCalls += Number(meta["tool_calls"] ?? 0);
      totals.toolErrors += Number(meta["tool_errors"] ?? 0);
      totals.durationMs += Number(meta["duration_ms"] ?? 0);
    }
  }

  if (totals.hasMetrics) {
    lines.push(
      `| **TOTAL** | **${fmt(totals.tokenInput)}** | **${fmt(totals.tokenOutput)}** | ` +
      `**${fmt(totals.cacheCreated)}** | **${fmt(totals.cacheRead)}** | ` +
      `**${totals.toolCalls}** | — | ` +
      `${totals.toolErrors > 0 ? `**⚠ ${totals.toolErrors}**` : "**0**"} | — | ` +
      `**${fmtDuration(totals.durationMs)}** |`,
    );

    // Cache efficiency summary
    const totalTokens = totals.tokenInput + totals.tokenOutput;
    if (totalTokens > 0 && totals.cacheRead > 0) {
      const cacheHitRate = totals.cacheRead / (totals.tokenInput + totals.cacheRead);
      lines.push(``);
      lines.push(`Cache hit rate: ${(cacheHitRate * 100).toFixed(1)}% (${fmt(totals.cacheRead)} read / ${fmt(totals.tokenInput + totals.cacheRead)} total input)`);
    }
  }

  lines.push(``);
}

function appendAbstentionSection(lines: string[], resultsDir: string, ticket: string): void {
  for (const pipeline of ["treatment", "control"] as const) {
    const path = join(resultsDir, ticket, pipeline, "abstained.json");
    if (existsSync(path)) {
      try {
        const record = JSON.parse(readFileSync(path, "utf-8"));
        lines.push(`**${pipeline}:** abstained at \`${record.failed_at_step}\`` +
          (record.self_healed ? ` → self-healed at \`${record.healed_at_step}\`` : ` (not self-healed)`));
      } catch {
        lines.push(`**${pipeline}:** abstention record exists but could not be parsed`);
      }
    } else {
      lines.push(`**${pipeline}:** no abstention`);
    }
  }
}

function appendScopeDetail(
  lines: string[],
  tGrader: GradingResult | undefined,
  cGrader: GradingResult | undefined,
): void {
  lines.push(`| Field | Treatment | Control |`);
  lines.push(`|---|---|---|`);

  const td = tGrader?.scopeAdjustmentDetail;
  const cd = cGrader?.scopeAdjustmentDetail;

  lines.push(
    `| Diff lines | ${td ? td.diffLines : "—"} | ${cd ? cd.diffLines : "—"} |`,
  );
  lines.push(
    `| Excess ratio | ${td ? td.excessRatio.toFixed(3) : "—"} | ${cd ? cd.excessRatio.toFixed(3) : "—"} |`,
  );
  lines.push(
    `| Scope deficit | ${td ? td.scopeDeficit.toFixed(3) : "—"} | ${cd ? cd.scopeDeficit.toFixed(3) : "—"} |`,
  );
  lines.push(
    `| Penalty | ${td ? td.penalty.toFixed(3) : "—"} | ${cd ? cd.penalty.toFixed(3) : "—"} |`,
  );
}

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------

function loadSnapshots(resultsDir: string, ticket: string, pipeline: string): PassSnapshot[] {
  const dir = join(resultsDir, ticket, pipeline);
  if (!existsSync(dir)) return [];

  const snapshots: PassSnapshot[] = [];
  try {
    const files = readdirSync(dir)
      .filter((f) => f.match(/^pass-\d+-snapshot\.json$/))
      .sort((a, b) => {
        const numA = parseInt(a.match(/\d+/)![0]!, 10);
        const numB = parseInt(b.match(/\d+/)![0]!, 10);
        return numA - numB;
      });

    for (const f of files) {
      try {
        const raw = readFileSync(join(dir, f), "utf-8");
        snapshots.push(JSON.parse(raw) as PassSnapshot);
      } catch {
        // skip malformed snapshot
      }
    }
  } catch {
    // dir not readable
  }

  return snapshots;
}

function medianDimScore(
  judgeResults: Array<{ dimensions: Record<string, { score: number }> }> | undefined,
  dim: string,
): number | null {
  if (!judgeResults || judgeResults.length === 0) return null;
  const scores = judgeResults.map((r) => r.dimensions[dim]?.score ?? 0);
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

/**
 * Format a large integer with thousands separators for readability.
 * e.g. 82000 → "82,000"
 */
function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Format a duration in milliseconds as a human-readable string.
 * e.g. 123456 → "2m 3s"
 */
function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  return `${m}m ${remS}s`;
}
