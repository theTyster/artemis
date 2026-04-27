// behavioral.ts (command) — standalone behavioral extraction diagnostic.
//
// Reads archived stream-json transcripts and worktree artifacts for a ticket,
// runs the full behavioral extraction pipeline, and reports a verbose per-step
// diagnostic:
//
//   - Which artifacts were present / missing on disk
//   - Which extraction path was used (structured vs. prose fallback)
//   - What was extracted, what was null, and why
//   - Health signal summary with nullability explanation
//
// This command addresses the gap identified in mind-map/TODAY.md (2026-04-24):
//   "Full stream-json transcripts are already archived — the extraction and
//    analysis layer needs work."
//
// Unlike `artemis report` (which reads pass snapshots already written to disk),
// this command re-runs extraction live from the raw transcripts and worktree
// artifacts. It does not write or modify any files — pure diagnostic.
//
// Usage:
//   artemis behavioral [--config artemis.json] [--ticket <id>] [--verbose]
//
// Exit 0 always (diagnostic command); outputs to stdout.

import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import type { ArtemisConfig } from "../config.js";
import {
  extractDecomposeProposition,
  extractModelObligations,
  extractProveInvariants,
  extractInstantiateProperties,
  extractRealizeSpecification,
  extractMeasureEntailment,
  type ClaimClassification,
  type ObligationModel,
  type InvariantProofs,
  type TestCategoryDistribution,
  type ImplementationBriefings,
  type EntailmentMeasurement,
  type BehavioralHealth,
} from "../behavioral.js";
import { transcriptPath } from "../results.js";

// ----------------------------------------------------------------
// Artifact presence report
// ----------------------------------------------------------------

interface ArtifactStatus {
  name: string;
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  isEmpty: boolean;
}

function checkArtifact(dir: string, filename: string): ArtifactStatus {
  const path = join(dir, filename);
  if (!existsSync(path)) {
    return { name: filename, path, exists: false, sizeBytes: null, isEmpty: true };
  }
  const stat = statSync(path);
  const sizeBytes = stat.size;
  // "Empty" for a Prolog file means < 20 bytes (just a newline or nothing useful)
  const isEmpty = sizeBytes < 20;
  return { name: filename, path, exists: true, sizeBytes, isEmpty };
}

function artifactLine(a: ArtifactStatus): string {
  if (!a.exists) return `  MISSING  ${a.name}`;
  if (a.isEmpty) return `  EMPTY    ${a.name}  (${a.sizeBytes} bytes)`;
  return `  OK       ${a.name}  (${a.sizeBytes} bytes)`;
}

// ----------------------------------------------------------------
// Extraction path detection helpers
//
// These re-implement the same path-selection logic as behavioral.ts
// but report WHICH path was taken, rather than silently taking it.
// ----------------------------------------------------------------

function detectDecomposeExtractionPath(thoughtsDir: string): string {
  const hypothesisPath = join(thoughtsDir, "hypothesis.pl");
  if (existsSync(hypothesisPath) && statSync(hypothesisPath).size >= 20) {
    return "PATH 1 (structured): hypothesis.pl present and non-empty — counted claim_label/2 facts";
  }
  return "PATH 2 (prose fallback): hypothesis.pl absent or empty — searched full corpus for claim_label/2 patterns";
}

function detectModelExtractionPath(thoughtsDir: string): string {
  const modelResultsPath = join(thoughtsDir, "model_results.pl");
  if (existsSync(modelResultsPath) && statSync(modelResultsPath).size >= 20) {
    return "PATH 1 (structured): model_results.pl present — counted verdict/2 facts";
  }
  return "PATH 2 (prose fallback): model_results.pl absent or empty — searched assistant text and model-obligations.md";
}

function detectRealizeExtractionPath(thoughtsDir: string): string {
  const implLogPath = join(thoughtsDir, "implementation_log.md");
  if (existsSync(implLogPath) && statSync(implLogPath).size >= 20) {
    const content = readFileSync(implLogPath, "utf-8");
    const hasStructured = /\[REMOVAL\]|\[ADDITION\]|\[ENGINEERING[-_]JUDGMENT\]/i.test(content);
    if (hasStructured) {
      return "PATH 1 (structured): implementation_log.md has [REMOVAL]/[ADDITION]/[ENGINEERING-JUDGMENT] entries";
    }
    return "PATH 2 (prose fallback): implementation_log.md present but no structured [TYPE] entries found";
  }
  return "PATH 2 (prose fallback): implementation_log.md absent — searched transcript text";
}

function detectEntailmentExtractionPath(thoughtsDir: string): string {
  const adherenceFactsPath = join(thoughtsDir, "adherence_facts.pl");
  if (!existsSync(adherenceFactsPath) || statSync(adherenceFactsPath).size < 20) {
    return "PATH 3 (prose fallback): adherence_facts.pl absent or empty — parsed adherence_report.md";
  }
  const content = readFileSync(adherenceFactsPath, "utf-8");
  if (/adherence\([^)]+,[^)]+,[^)]+,[^)]+\)/i.test(content)) {
    return "FORMAT 1 (adherence/4): structured facts with full (ClaimId, Label, Provenance, Verdict) tuple";
  }
  if (/asserts\(\s*(hypothesis|implementation)/i.test(content)) {
    return "FORMAT 2 (asserts/2): skill's natural output format — computed verdicts by set comparison";
  }
  return "PATH 3 (prose fallback): adherence_facts.pl present but no recognizable structured format found";
}

// ----------------------------------------------------------------
// Health signal nullability explanation
// ----------------------------------------------------------------

function explainNull(
  signalName: string,
  stepResult: unknown,
  health: Partial<BehavioralHealth>,
): string {
  if (stepResult !== null) return "—";
  // Each null has a specific probable cause
  const causes: Record<string, string> = {
    counterfactual_framing_active:
      "decompose_proposition is null — hypothesis.pl was absent or claim_label/2 count was 0",
    provenance_annotation_coverage:
      "prove_invariants is null or total=0 — no provenance_annotation/3 facts found in lean_proof_results.pl",
    fragile_negations_in_proof:
      "prove_invariants is null — no lean_proof_results.pl or proof_results.md",
    projection_test_ratio:
      "instantiate_properties is null or total=0 — no test_category annotations found",
    backward_loops_triggered:
      "realize_specification is null — transcript or implementation_log.md absent",
    sorry_ratio:
      "prove_invariants is null or proved=0 — no proved invariants extracted",
    adherence_rate:
      "measure_entailment is null or total=0 — adherence_facts.pl had no parseable claims",
    counterfactual_removal_rate:
      "measure_entailment found 0 counterfactual claims — by_label.counterfactual.total=0",
    trivial_owa_suspect_count:
      "Format 1 (adherence/4) was not used — pattern1_trivial_owa_count requires the full (label,provenance,verdict) triple",
  };
  return causes[signalName] ?? "step result was null";
}

// ----------------------------------------------------------------
// Transcript presence check
// ----------------------------------------------------------------

function checkTranscript(
  resultsDir: string,
  ticket: string,
  pipeline: "treatment" | "control",
  stepIndex: number,
  stepName: string,
): { exists: boolean; sizeBytes: number | null; lineCount: number } {
  const path = transcriptPath(resultsDir, ticket, pipeline, stepIndex, stepName);
  if (!existsSync(path)) return { exists: false, sizeBytes: null, lineCount: 0 };
  const stat = statSync(path);
  const content = readFileSync(path, "utf-8");
  const lineCount = content.split("\n").filter((l) => l.trim()).length;
  return { exists: true, sizeBytes: stat.size, lineCount };
}

// ----------------------------------------------------------------
// Main command
// ----------------------------------------------------------------

export async function commandBehavioral(
  config: ArtemisConfig,
  ticket: string,
  verbose: boolean,
): Promise<void> {
  console.log(`[artemis] behavioral  ticket=${ticket}`);
  console.log("");

  const wt = config.treatmentWorktree;
  const thoughtsDir = join(wt, "thoughts");
  const testDir = join(wt, config.testDir);
  const pipeline: "treatment" = "treatment";

  // ----------------------------------------------------------------
  // Section 1: Artifact inventory
  // ----------------------------------------------------------------
  console.log("=== ARTIFACT INVENTORY (thoughts/) ===");
  console.log("");

  // Generated artifacts from each step
  const stepArtifacts: Array<[string, string[]]> = [
    ["decompose-proposition outputs", ["hypothesis.pl", "decompose-proposition.md"]],
    ["model-obligations outputs",     ["target-world.pl", "model-obligations.md", "model_results.pl"]],
    ["prove-invariants outputs",      ["proof_results.md", "lean_proof_results.pl"]],
    ["instantiate-properties outputs",["instantiate-properties.md"]],
    ["realize-specification outputs", ["implementation_log.md", "implementation_blocked.md"]],
    ["measure-entailment outputs",    ["adherence_facts.pl", "adherence_report.md"]],
    ["staged inputs",                 ["existing-world.pl", "ticket-impact_facts.pl", "ticket.md"]],
    ["build/test logs",               ["build.log", "test.log"]],
  ];

  let anyMissing = false;
  for (const [label, files] of stepArtifacts) {
    console.log(`  ${label}:`);
    for (const f of files) {
      const a = checkArtifact(thoughtsDir, f);
      console.log(`  ${artifactLine(a)}`);
      if (!a.exists) anyMissing = true;
    }
    console.log("");
  }

  if (!anyMissing) {
    console.log("  All expected artifacts present.");
  }

  // ----------------------------------------------------------------
  // Section 2: Transcript inventory
  // ----------------------------------------------------------------
  console.log("=== TRANSCRIPT INVENTORY (results/) ===");
  console.log("");

  const treatmentSteps = [
    { idx: 1, name: "decompose-proposition" },
    { idx: 2, name: "model-obligations" },
    { idx: 3, name: "prove-invariants" },
    { idx: 4, name: "instantiate-properties" },
    { idx: 5, name: "realize-specification" },
    { idx: 6, name: "measure-entailment" },
    { idx: 7, name: "complete" },
    { idx: 8, name: "enhance" },
    { idx: 9, name: "review" },
  ];

  let anyTranscriptMissing = false;
  for (const { idx, name } of treatmentSteps) {
    const t = checkTranscript(config.resultsDir, ticket, pipeline, idx, name);
    const prefix = t.exists ? (t.lineCount > 0 ? "OK   " : "EMPTY") : "MISS ";
    const detail = t.exists
      ? `  ${t.sizeBytes! > 1000 ? `${Math.round(t.sizeBytes! / 1024)}KB` : `${t.sizeBytes}B`}, ${t.lineCount} lines`
      : "  (no transcript archived)";
    console.log(`  ${prefix}  step-${String(idx).padStart(2, "0")}-${name}.stream.jsonl${detail}`);
    if (!t.exists) anyTranscriptMissing = true;
  }

  if (anyTranscriptMissing) {
    console.log("");
    console.log("  ⚠  Some transcripts are missing. Behavioral extraction will use prose fallback");
    console.log("     or return null for affected steps.");
  }
  console.log("");

  // ----------------------------------------------------------------
  // Section 3: Per-step extraction with path diagnostics
  // ----------------------------------------------------------------
  console.log("=== PER-STEP EXTRACTION ===");
  console.log("");

  const tPath = (idx: number, name: string) =>
    transcriptPath(config.resultsDir, ticket, pipeline, idx, name);

  // Step 1: decompose-proposition
  {
    const stepName = "decompose-proposition";
    console.log(`--- Step 1: ${stepName} ---`);
    console.log(`  Extraction: ${detectDecomposeExtractionPath(thoughtsDir)}`);
    const result = extractDecomposeProposition(tPath(1, stepName), thoughtsDir);
    if (result === null) {
      console.log("  Result: NULL — no structured claim_label/2 facts found and no prose patterns matched");
      console.log("  Impact: health.counterfactual_framing_active = false (status-quo-bias risk)");
    } else {
      const r = result as ClaimClassification;
      console.log(`  descriptive:   ${r.descriptive}`);
      console.log(`  counterfactual: ${r.counterfactual}${r.counterfactual === 0 ? "  ⚠ ZERO — CFA not active (status-quo-bias risk)" : "  ✓"}`);
      console.log(`  prescriptive:  ${r.prescriptive}`);
      console.log(`  total:         ${r.total}`);
      console.log(`  negation_provenance.absent:     ${r.negation_provenance.absent}`);
      console.log(`  negation_provenance.contradicts: ${r.negation_provenance.contradicts}`);
      const cfaActive = r.counterfactual > 0 || r.negation_provenance.absent > 0 || r.negation_provenance.contradicts > 0;
      console.log(`  → CFA active: ${cfaActive ? "✓ YES" : "✗ NO (status-quo-bias)"}`);
    }
    console.log("");
  }

  // Step 2: model-obligations
  {
    const stepName = "model-obligations";
    console.log(`--- Step 2: ${stepName} ---`);
    console.log(`  Extraction: ${detectModelExtractionPath(thoughtsDir)}`);
    const result = extractModelObligations(tPath(2, stepName), thoughtsDir);
    if (result === null) {
      console.log("  Result: NULL — no model_results.pl and no structured patterns in transcript/prose");
    } else {
      const r = result as ObligationModel;
      console.log(`  facts_removed:          ${r.facts_removed}`);
      console.log(`  obligations_asserted:   ${r.obligations_asserted}`);
      console.log(`  verdicts.consistent:    ${r.verdicts.consistent}`);
      console.log(`  verdicts.inconsistent:  ${r.verdicts.inconsistent}`);
      console.log(`  verdicts.gap:           ${r.verdicts.gap}${r.verdicts.gap > 0 ? "  ⚠ unresolved gaps" : ""}`);
    }
    console.log("");
  }

  // Step 3: prove-invariants
  {
    const stepName = "prove-invariants";
    console.log(`--- Step 3: ${stepName} ---`);
    // Check which source was used
    const leanResultsPath = join(thoughtsDir, "lean_proof_results.pl");
    const hasLeanResults = existsSync(leanResultsPath) && statSync(leanResultsPath).size >= 20;
    console.log(`  Extraction: lean_proof_results.pl ${hasLeanResults ? "FOUND" : "ABSENT"} — ${hasLeanResults ? "counting provenance_annotation/3 facts" : "falling back to proof_results.md keywords"}`);
    const result = extractProveInvariants(tPath(3, stepName), thoughtsDir);
    if (result === null) {
      console.log("  Result: NULL — no lean_proof_results.pl and no proof patterns in transcript/proof_results.md");
      console.log("  Impact: provenance_annotation_coverage = null, fragile_negations_in_proof = false, sorry_ratio = null");
    } else {
      const r = result as InvariantProofs;
      console.log(`  total:                ${r.total}`);
      console.log(`  proved:               ${r.proved}`);
      console.log(`  failed:               ${r.failed}${r.failed > 0 ? "  ⚠" : ""}`);
      console.log(`  provenance_annotated: ${r.provenance_annotated}${r.total > 0 && r.provenance_annotated < r.total ? `  ⚠ ${r.total - r.provenance_annotated} unannotated (rule C1 violation)` : ""}`);
      console.log(`  provenance_absent:    ${r.provenance_absent}${r.provenance_absent > 0 ? "  ⚠ fragile (KB-completeness-dependent)" : ""}`);
      console.log(`  provenance_contradicts: ${r.provenance_contradicts}`);
      console.log(`  sorry_total:          ${r.sorry_total}${r.sorry_total > 0 ? "  ⚠ proofs use sorry" : ""}`);
      const coverage = r.total > 0 ? (r.provenance_annotated / r.total).toFixed(2) : "n/a";
      console.log(`  → provenance coverage: ${coverage}`);
    }
    console.log("");
  }

  // Step 4: instantiate-properties
  {
    const stepName = "instantiate-properties";
    console.log(`--- Step 4: ${stepName} ---`);
    // Test file inventory
    let testFileCount = 0;
    let testFileSizeTotal = 0;
    try {
      const testFiles = readdirSync(testDir, { recursive: true })
        .filter((f): f is string => typeof f === "string" && /\.(cs|ts|js|py)$/.test(f));
      testFileCount = testFiles.length;
      for (const f of testFiles) {
        try { testFileSizeTotal += statSync(join(testDir, f)).size; } catch { /* skip */ }
      }
    } catch { /* testDir may not exist */ }
    console.log(`  Test directory: ${testDir}`);
    console.log(`  Test files found: ${testFileCount} (${Math.round(testFileSizeTotal / 1024)}KB total)`);
    const result = extractInstantiateProperties(tPath(4, stepName), thoughtsDir, testDir);
    if (result === null) {
      console.log("  Result: NULL — no test_category annotations found in test files or transcript");
      console.log("  Impact: projection_test_ratio = null — cannot determine if tests are grounded in proofs");
    } else {
      const r = result as TestCategoryDistribution;
      console.log(`  projection:          ${r.projection}`);
      console.log(`  behavioral_claim:    ${r.behavioral_claim}`);
      console.log(`  total:               ${r.total}`);
      console.log(`  removal_tests:       ${r.removal_tests}${r.removal_tests === 0 && r.total > 0 ? "  ⚠ no removal tests (counterfactual obligation may be unimplemented)" : ""}`);
      console.log(`  reintroduction_tests: ${r.reintroduction_tests}`);
      const projRatio = r.total > 0 ? (r.projection / r.total).toFixed(2) : "n/a";
      console.log(`  → projection ratio: ${projRatio}`);
    }
    console.log("");
  }

  // Step 5: realize-specification
  {
    const stepName = "realize-specification";
    console.log(`--- Step 5: ${stepName} ---`);
    console.log(`  Extraction: ${detectRealizeExtractionPath(thoughtsDir)}`);
    // Backward channel check
    const blockedPath = join(thoughtsDir, "implementation_blocked.md");
    const backwardTriggered = existsSync(blockedPath) && statSync(blockedPath).size > 0;
    console.log(`  implementation_blocked.md: ${backwardTriggered ? "PRESENT ⚠ backward loop triggered" : "absent (no backward loop)"}`);
    const result = extractRealizeSpecification(tPath(5, stepName), thoughtsDir);
    if (result === null) {
      console.log("  Result: NULL — implementation_log.md absent and no briefing patterns in transcript");
    } else {
      const r = result as ImplementationBriefings;
      console.log(`  removal:                    ${r.removal}`);
      console.log(`  addition:                   ${r.addition}`);
      console.log(`  engineering_judgment:       ${r.engineering_judgment}`);
      console.log(`  total:                      ${r.total}`);
      console.log(`  self_heal_attempts:         ${r.self_heal_attempts}${r.self_heal_attempts > 0 ? "  ⚠" : ""}`);
      console.log(`  backward_channels_triggered: ${r.backward_channels_triggered}${r.backward_channels_triggered > 0 ? "  ⚠" : ""}`);
    }
    console.log("");
  }

  // Step 6: measure-entailment
  {
    const stepName = "measure-entailment";
    console.log(`--- Step 6: ${stepName} ---`);
    console.log(`  Extraction: ${detectEntailmentExtractionPath(thoughtsDir)}`);
    const result = extractMeasureEntailment(tPath(6, stepName), thoughtsDir);
    if (result === null) {
      console.log("  Result: NULL — no adherence claims found in any format");
      console.log("  Impact: adherence_rate = null, counterfactual_removal_rate = null, trivial_owa_suspect_count = null");
    } else {
      const r = result as EntailmentMeasurement;
      const v = r.verdicts;
      console.log(`  Overall verdicts:`);
      console.log(`    shared:        ${v.shared}`);
      console.log(`    gap:           ${v.gap}${v.gap > 0 ? "  ⚠ obligations unmet" : ""}`);
      console.log(`    contradiction: ${v.contradiction}${v.contradiction > 0 ? "  ⚠ implementation contradicts hypothesis" : ""}`);
      console.log(`    extension:     ${v.extension}`);
      console.log(`    total:         ${v.total}`);
      console.log(`  Per-label breakdown:`);
      for (const [label, lv] of Object.entries(r.by_label)) {
        const lVerdict = lv as { shared: number; gap: number; contradiction: number; extension: number; total: number };
        if (lVerdict.total > 0) {
          console.log(`    ${label.padEnd(16)}: shared=${lVerdict.shared} gap=${lVerdict.gap} contra=${lVerdict.contradiction} ext=${lVerdict.extension}`);
        }
      }
      const adherence = r.adherence_rate !== null ? `${(r.adherence_rate * 100).toFixed(1)}%` : "n/a";
      const ctRemoval = r.counterfactual_removal_rate !== null ? `${(r.counterfactual_removal_rate * 100).toFixed(1)}%` : "n/a";
      console.log(`  → adherence rate: ${adherence}`);
      console.log(`  → CT removal rate: ${ctRemoval}`);
      if (r.pattern1_trivial_owa_count !== null) {
        const p1 = r.pattern1_trivial_owa_count;
        console.log(`  → Pattern 1 (trivial OWA) suspects: ${p1 > 0 ? `⚠ ${p1} (review required)` : "✓ 0"}`);
      } else {
        console.log("  → Pattern 1 suspects: n/a (Format 1 adherence/4 not available)");
      }
    }
    console.log("");
  }

  // ----------------------------------------------------------------
  // Section 4: Health signal summary
  // ----------------------------------------------------------------
  console.log("=== HEALTH SIGNALS ===");
  console.log("");

  // Recompute health by running full extraction
  const decomposeResult = extractDecomposeProposition(tPath(1, "decompose-proposition"), thoughtsDir);
  const modelResult = extractModelObligations(tPath(2, "model-obligations"), thoughtsDir);
  const proveResult = extractProveInvariants(tPath(3, "prove-invariants"), thoughtsDir);
  const instantiateResult = extractInstantiateProperties(tPath(4, "instantiate-properties"), thoughtsDir, testDir);
  const realizeResult = extractRealizeSpecification(tPath(5, "realize-specification"), thoughtsDir);
  const entailmentResult = extractMeasureEntailment(tPath(6, "measure-entailment"), thoughtsDir);

  // Compute health signals inline (mirrors computeHealth in behavioral.ts)
  const cfaActive = decomposeResult !== null && (
    (decomposeResult as ClaimClassification).counterfactual > 0 ||
    (decomposeResult as ClaimClassification).negation_provenance.absent > 0 ||
    (decomposeResult as ClaimClassification).negation_provenance.contradicts > 0
  );

  const provCoverage = (() => {
    if (proveResult === null || (proveResult as InvariantProofs).total === 0) return null;
    return (proveResult as InvariantProofs).provenance_annotated / (proveResult as InvariantProofs).total;
  })();

  const fragileNegations = proveResult !== null && (proveResult as InvariantProofs).provenance_absent > 0;

  const projRatio = (() => {
    if (instantiateResult === null || (instantiateResult as TestCategoryDistribution).total === 0) return null;
    return (instantiateResult as TestCategoryDistribution).projection / (instantiateResult as TestCategoryDistribution).total;
  })();

  const backwardLoops = realizeResult !== null && (realizeResult as ImplementationBriefings).backward_channels_triggered > 0;

  const sorryRatio = (() => {
    if (proveResult === null || (proveResult as InvariantProofs).proved === 0) return null;
    return Math.min(1, (proveResult as InvariantProofs).sorry_total / ((proveResult as InvariantProofs).proved * 3));
  })();

  const adherenceRate = entailmentResult !== null ? (entailmentResult as EntailmentMeasurement).adherence_rate : null;
  const ctRemovalRate = entailmentResult !== null ? (entailmentResult as EntailmentMeasurement).counterfactual_removal_rate : null;
  const trivialOwaCount = entailmentResult !== null ? (entailmentResult as EntailmentMeasurement).pattern1_trivial_owa_count : null;

  const health: BehavioralHealth = {
    counterfactual_framing_active: cfaActive,
    provenance_annotation_coverage: provCoverage,
    fragile_negations_in_proof: fragileNegations,
    projection_test_ratio: projRatio,
    backward_loops_triggered: backwardLoops,
    sorry_ratio: sorryRatio,
    adherence_rate: adherenceRate,
    counterfactual_removal_rate: ctRemovalRate,
    trivial_owa_suspect_count: trivialOwaCount,
  };

  const signals: Array<{ name: string; value: unknown; stepResult: unknown; warn?: boolean }> = [
    { name: "counterfactual_framing_active",    value: health.counterfactual_framing_active, stepResult: decomposeResult,   warn: !health.counterfactual_framing_active },
    { name: "provenance_annotation_coverage",   value: health.provenance_annotation_coverage,  stepResult: proveResult,       warn: health.provenance_annotation_coverage !== null && health.provenance_annotation_coverage < 1 },
    { name: "fragile_negations_in_proof",       value: health.fragile_negations_in_proof,    stepResult: proveResult,       warn: health.fragile_negations_in_proof },
    { name: "projection_test_ratio",            value: health.projection_test_ratio,         stepResult: instantiateResult, warn: health.projection_test_ratio !== null && health.projection_test_ratio < 0.5 },
    { name: "backward_loops_triggered",         value: health.backward_loops_triggered,      stepResult: realizeResult,     warn: health.backward_loops_triggered },
    { name: "sorry_ratio",                      value: health.sorry_ratio,                   stepResult: proveResult,       warn: health.sorry_ratio !== null && health.sorry_ratio > 0.2 },
    { name: "adherence_rate",                   value: health.adherence_rate,                stepResult: entailmentResult,  warn: health.adherence_rate !== null && health.adherence_rate < 0.7 },
    { name: "counterfactual_removal_rate",      value: health.counterfactual_removal_rate,   stepResult: entailmentResult,  warn: health.counterfactual_removal_rate !== null && health.counterfactual_removal_rate < 1 },
    { name: "trivial_owa_suspect_count",        value: health.trivial_owa_suspect_count,     stepResult: entailmentResult,  warn: health.trivial_owa_suspect_count !== null && health.trivial_owa_suspect_count > 0 },
  ];

  let hasProblems = false;
  for (const sig of signals) {
    let displayValue: string;
    if (sig.value === null) {
      displayValue = `null  (${explainNull(sig.name, sig.stepResult, health)})`;
    } else if (typeof sig.value === "number" && !Number.isInteger(sig.value)) {
      displayValue = `${(sig.value * 100).toFixed(1)}%`;
    } else {
      displayValue = String(sig.value);
    }

    const flag = sig.warn ? "⚠" : (sig.value === null ? "—" : "✓");
    const namepad = sig.name.padEnd(36);
    console.log(`  ${flag}  ${namepad}  ${displayValue}`);
    if (sig.warn) hasProblems = true;
  }

  console.log("");

  // ----------------------------------------------------------------
  // Section 5: Overall diagnostic summary
  // ----------------------------------------------------------------
  console.log("=== SUMMARY ===");
  console.log("");

  const nullCount = signals.filter((s) => s.value === null).length;
  const warnCount = signals.filter((s) => s.warn).length;
  const totalSignals = signals.length;

  if (nullCount === totalSignals) {
    console.log("  CRITICAL: all health signals are null — no behavioral data was captured.");
    console.log("  Most likely cause: pipeline did not run, or all transcripts are missing.");
  } else if (nullCount > 0) {
    console.log(`  PARTIAL:  ${totalSignals - nullCount}/${totalSignals} health signals captured (${nullCount} null).`);
    console.log("  Check artifact inventory above for missing files.");
  } else {
    console.log(`  COMPLETE: all ${totalSignals} health signals captured.`);
  }

  if (!cfaActive) {
    console.log("");
    console.log("  ✗ STATUS-QUO BIAS DETECTED: counterfactual_framing_active = false.");
    console.log("    The V3 pipeline did not produce counterfactual claim_label/2 facts.");
    console.log("    This is the same failure mode as Runs 1–4 (see mind-map/benchmarks/README.md).");
    console.log("    Root cause: hypothesis.pl was absent or contained 0 counterfactual claims.");
  }

  if (warnCount > 0) {
    console.log(`  ⚠  ${warnCount} health signal(s) have warning-level values — see diagnostics above.`);
  }

  if (!hasProblems && cfaActive && nullCount < 3) {
    console.log("  Pipeline behavioral data looks healthy — ready to compare against control.");
  }

  console.log("");

  if (verbose) {
    // Verbose: dump the full behavioral summary as JSON
    console.log("=== VERBOSE: FULL BEHAVIORAL SUMMARY (JSON) ===");
    console.log("");
    const summary = {
      pipeline: "treatment" as const,
      ticket,
      extracted_at: new Date().toISOString(),
      decompose_proposition: decomposeResult,
      model_obligations: modelResult,
      prove_invariants: proveResult,
      instantiate_properties: instantiateResult,
      realize_specification: realizeResult,
      measure_entailment: entailmentResult,
      health,
    };
    console.log(JSON.stringify(summary, null, 2));
  }
}
