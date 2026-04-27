// behavioral.ts — Extract per-step behavioral metrics from treatment pipeline transcripts.
//
// The harness already archives full stream-json transcripts for every step.
// This module reads those transcripts and extracts *how* the logic-focused
// plugin reasoned — not just whether it produced passing code.
//
// Behavioral signals captured:
//   decompose-proposition:  claim classification counts, negation_provenance breakdown
//   model-obligations:      counterfactual facts removed, prescriptive obligations added, verdict counts
//   prove-invariants:       per-invariant proof outcomes, provenance annotation coverage
//   instantiate-properties: test_category distribution (projection vs behavioral_claim)
//   realize-specification:  implementation briefing breakdown, self-heal attempts
//   measure-entailment:     adherence verdict counts (shared / gap / contradiction / extension),
//                           per-label and per-provenance breakdowns from adherence_facts.pl
//
// These signals are the empirical foundation for the orbital agents promotion decision.
// A skill that shows consistent, correct behavioral signals here is a candidate
// for promotion regardless of final grader scores.

import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import type { Pipeline } from "./results.js";

// ----------------------------------------------------------------
// Per-step behavioral types
// ----------------------------------------------------------------

export interface ClaimClassification {
  descriptive: number;
  counterfactual: number;
  prescriptive: number;
  total: number;
  negation_provenance: {
    absent: number;
    contradicts: number;
  };
}

export interface ObligationModel {
  facts_removed: number;
  obligations_asserted: number;
  verdicts: {
    consistent: number;
    inconsistent: number;
    gap: number;
  };
}

export interface ProofOutcome {
  invariant: string;
  proved: boolean;
  provenance_annotated: boolean;
  provenance_value: "absent" | "contradicts" | null;
  sorry_count: number;
}

export interface InvariantProofs {
  total: number;
  proved: number;
  failed: number;
  provenance_annotated: number;
  provenance_absent: number;
  provenance_contradicts: number;
  sorry_total: number;
  outcomes: ProofOutcome[];
}

export interface TestCategoryDistribution {
  projection: number;
  behavioral_claim: number;
  total: number;
  removal_tests: number;      // projection tests from counterfactual claims
  reintroduction_tests: number; // reintroduction tests for NECESSARY facts
}

export interface ImplementationBriefings {
  removal: number;
  addition: number;
  engineering_judgment: number;
  total: number;
  self_heal_attempts: number;
  backward_channels_triggered: number; // loops back to decompose-proposition
}

export interface AdherenceVerdicts {
  shared: number;       // claims present in both hypothesis and implementation
  gap: number;          // hypothesis claims absent from implementation
  contradiction: number; // implementation claims that contradict the hypothesis
  extension: number;    // new implementation claims not in hypothesis
  total: number;
}

export interface EntailmentMeasurement {
  // Overall adherence verdicts
  verdicts: AdherenceVerdicts;

  // Per-label breakdown (claims tracked by their hypothesis label)
  by_label: {
    descriptive: AdherenceVerdicts;
    counterfactual: AdherenceVerdicts;
    prescriptive: AdherenceVerdicts;
  };

  // Per-provenance breakdown (for counterfactual claims only)
  by_provenance: {
    absent: AdherenceVerdicts;
    contradicts: AdherenceVerdicts;
  };

  // Adherence rate: shared / (shared + gap + contradiction)
  // null if no claims were extracted
  adherence_rate: number | null;

  // Counterfactual removal rate: shared counterfactual claims / total counterfactual claims
  // Key metric: were the CWA-negated premises actually removed from the implementation?
  counterfactual_removal_rate: number | null;

  // Pattern 1 (trivial OWA satisfaction) suspect count.
  // Counts descriptive claims that are marked "shared" (satisfied) AND have
  // negation_provenance=absent — meaning the Lean existence proof may have been
  // trivially satisfied by the legacy system without requiring any new artifact.
  //
  // Pattern 1 occurs when:
  //   (a) A claim is labeled descriptive (true of the existing world)
  //   (b) Its provenance is absent (it was CWA-negated: "this doesn't exist")
  //   (c) It is shared (the implementation satisfies it)
  //
  // If all three hold, the Lean existence proof (OWA: ∃ artifact with property P)
  // may have been satisfied by the EXISTING legacy artifact — not by newly created
  // code. The implementation "passed" without constructing anything new.
  //
  // This is the empirical signature of trivial OWA satisfaction: the counterfactual
  // obligation was bypassed because the legacy system already satisfied the existence
  // claim. Distinct from counterfactual_removal_rate (which measures whether the old
  // artifact was removed) — Pattern 1 occurs even when removal succeeds if the Lean
  // proof was already satisfiable before removal.
  //
  // Only populated from Format 1 (adherence/4 Prolog facts) — requires explicit
  // label+provenance+verdict triple. null if no claims were extracted from Format 1.
  // A value of 0 means no Pattern 1 suspects were found (good).
  // A value > 0 is a flag for human review.
  pattern1_trivial_owa_count: number | null;
}

// ----------------------------------------------------------------
// Aggregate behavioral summary (one per pipeline run)
// ----------------------------------------------------------------

export interface BehavioralSummary {
  pipeline: Pipeline;
  ticket: string;
  extracted_at: string;

  // Step-level signals (null = transcript missing or unparseable)
  decompose_proposition: ClaimClassification | null;
  model_obligations: ObligationModel | null;
  prove_invariants: InvariantProofs | null;
  instantiate_properties: TestCategoryDistribution | null;
  realize_specification: ImplementationBriefings | null;
  // measure-entailment: adherence of the implementation to the hypothesis.
  // This is the terminal behavioral signal — did the pipeline actually implement
  // what the hypothesis obligated, or did it leave gaps / introduce contradictions?
  measure_entailment: EntailmentMeasurement | null;

  // Composite behavioral health signals
  health: BehavioralHealth;
}

export interface BehavioralHealth {
  // True if the counterfactual framing was active (at least one counterfactual claim found)
  counterfactual_framing_active: boolean;
  // Ratio of provenance-annotated proofs to total (0–1); null if no proofs attempted
  provenance_annotation_coverage: number | null;
  // True if any negation_provenance(absent) claims reached the proof stage
  // (fragile CWA negations that depend on KB completeness)
  fragile_negations_in_proof: boolean;
  // Ratio of projection tests to total tests (0–1); null if no tests generated
  projection_test_ratio: number | null;
  // True if the implementation required backward-channel loops
  backward_loops_triggered: boolean;
  // sorry_ratio: proportion of proved invariants that used sorry (0–1)
  sorry_ratio: number | null;
  // Adherence rate from measure-entailment: shared / (shared + gap + contradiction)
  // This is the terminal empirical signal for the pipeline run.
  // null if measure-entailment did not run or produced no claims.
  adherence_rate: number | null;
  // Counterfactual removal rate: were the negated premises actually removed?
  // The primary indicator of whether counterfactual framing drove the implementation.
  // null if no counterfactual claims were measured.
  counterfactual_removal_rate: number | null;
  // Pattern 1 (trivial OWA) suspect count from measure-entailment.
  // Descriptive claims with shared verdict and absent provenance — the Lean existence
  // proof may have been satisfied by the legacy system without requiring new code.
  // null if no Format-1 adherence/4 facts were extracted.
  // 0 = no Pattern 1 suspects (good); > 0 = flag for human review.
  trivial_owa_suspect_count: number | null;
}

// ----------------------------------------------------------------
// Transcript parsing helpers
// ----------------------------------------------------------------

interface StreamJsonLine {
  type: string;
  [key: string]: unknown;
}

function loadTranscript(path: string): StreamJsonLine[] {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, "utf-8");
  const lines: StreamJsonLine[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      lines.push(JSON.parse(t) as StreamJsonLine);
    } catch {
      // Non-JSON diagnostic line — skip
    }
  }
  return lines;
}

/**
 * Collect all assistant text blocks from a transcript.
 */
function extractAssistantText(transcript: StreamJsonLine[]): string {
  const texts: string[] = [];
  for (const line of transcript) {
    if (line.type === "assistant" && line.message) {
      const msg = line.message as { content?: Array<{ type: string; text?: string }> };
      if (msg.content) {
        for (const block of msg.content) {
          if (block.type === "text" && block.text) {
            texts.push(block.text);
          }
        }
      }
    }
  }
  return texts.join("\n");
}

/**
 * Collect all tool use inputs and results from a transcript.
 */
function extractToolActivity(transcript: StreamJsonLine[]): string[] {
  const activity: string[] = [];
  for (const line of transcript) {
    if (line.type === "assistant" && line.message) {
      const msg = line.message as { content?: Array<{ type: string; input?: unknown; name?: string }> };
      if (msg.content) {
        for (const block of msg.content) {
          if (block.type === "tool_use" && block.name) {
            activity.push(`TOOL:${block.name}:${JSON.stringify(block.input ?? "")}`);
          }
        }
      }
    }
    if (line.type === "tool_result") {
      const content = line.content;
      if (typeof content === "string") {
        activity.push(`RESULT:${content.slice(0, 500)}`);
      }
    }
  }
  return activity;
}

// ----------------------------------------------------------------
// Per-step extractors
// ----------------------------------------------------------------

/**
 * Extract claim classification from decompose-proposition transcript and/or
 * the hypothesis.pl artifact written to thoughts/.
 */
export function extractDecomposeProposition(
  transcriptPath: string,
  thoughtsDir: string,
): ClaimClassification | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);
  const toolActivity = extractToolActivity(transcriptLines);

  // Try to read hypothesis.pl artifact first (most reliable source)
  const hypothesisPath = join(thoughtsDir, "hypothesis.pl");
  let hypothesisContent = "";
  try { hypothesisContent = readFileSync(hypothesisPath, "utf-8"); } catch { /* absent */ }

  // Also try decompose-proposition.md
  const decomposeMdPath = join(thoughtsDir, "decompose-proposition.md");
  let decomposeMd = "";
  try { decomposeMd = readFileSync(decomposeMdPath, "utf-8"); } catch { /* absent */ }

  const corpus = [assistantText, hypothesisContent, decomposeMd, ...toolActivity].join("\n");

  if (!corpus.trim()) return null;

  // Count claim labels using two strategies, in order of reliability:
  //
  // Strategy 1 — Structured: count claim_label/2 facts from hypothesis.pl.
  //   hypothesis.pl is the canonical machine-readable output of decompose-proposition.
  //   It contains ground Prolog facts of the form:
  //     claim_label(claim_id, descriptive|counterfactual|prescriptive).
  //   These counts are noise-free — the only source is the actual structured output.
  //   This is the preferred path when hypothesis.pl exists.
  //
  // Strategy 2 — Prose fallback: count structured claim_label/2 patterns in the
  //   full corpus (transcript + markdown).  Used when hypothesis.pl was not written
  //   (e.g. the skill did not produce a structured Prolog artifact).  Bare label
  //   keywords (e.g. "counterfactual") are intentionally NOT matched in this path
  //   because they appear in prose reasoning and would inflate counts, producing
  //   false-positive counterfactual_framing_active signals — the exact failure
  //   mode observed in Runs 1–4 (status-quo bias detection failed because the
  //   model mentioned the word "counterfactual" in its reasoning without actually
  //   emitting structured counterfactual claims).
  //
  // negation_provenance/2 facts are always counted from structured Prolog syntax
  // only — they only appear in hypothesis.pl or similar Prolog output, never in
  // prose.

  let descriptive: number;
  let counterfactual: number;
  let prescriptive: number;

  if (hypothesisContent.trim()) {
    // Strategy 1: count claim_label/2 facts from hypothesis.pl only.
    // hypothesis.pl is authoritative; do not supplement from prose.
    descriptive   = countMatches(hypothesisContent, /claim_label\([^,)]+,\s*descriptive\)/gi);
    counterfactual = countMatches(hypothesisContent, /claim_label\([^,)]+,\s*counterfactual\)/gi);
    prescriptive  = countMatches(hypothesisContent, /claim_label\([^,)]+,\s*prescriptive\)/gi);
  } else {
    // Strategy 2: hypothesis.pl absent — fall back to structured patterns in full corpus.
    // Only match the claim_label/2 Prolog fact form, not bare label keywords.
    descriptive   = countMatches(corpus, /claim_label\([^,)]+,\s*descriptive\)/gi);
    counterfactual = countMatches(corpus, /claim_label\([^,)]+,\s*counterfactual\)/gi);
    prescriptive  = countMatches(corpus, /claim_label\([^,)]+,\s*prescriptive\)/gi);
  }

  // negation_provenance/2 facts only appear in structured Prolog output.
  // Search hypothesis.pl first (most authoritative); supplement from full corpus
  // in case the skill wrote provenance facts to a different file or inline.
  const provenanceSource = hypothesisContent.trim() ? hypothesisContent : corpus;
  const absent     = countMatches(provenanceSource, /negation_provenance\([^,)]+,\s*absent\)/gi);
  const contradicts = countMatches(provenanceSource, /negation_provenance\([^,)]+,\s*contradicts\)/gi);

  const total = descriptive + counterfactual + prescriptive;
  if (total === 0 && absent === 0 && contradicts === 0) return null;

  return {
    descriptive,
    counterfactual,
    prescriptive,
    total,
    negation_provenance: { absent, contradicts },
  };
}

/**
 * Extract obligation model signals from model-obligations transcript and/or
 * target-world.pl + model_results.pl artifacts.
 *
 * Two-path extraction strategy (mirrors extractDecomposeProposition):
 *
 * Path 1 — Structured (model_results.pl present):
 *   verdict/2 facts are extracted from model_results.pl only.
 *   Pattern: verdict(ClaimId, consistent|inconsistent|gap).
 *   These are noise-free: the skill writes them as ground Prolog facts.
 *   facts_removed and obligations_asserted are derived by comparing
 *   target-world.pl to existing-world.pl via counterfactual_removed/1 and
 *   obligation_asserted/1 facts if present; otherwise cross-referencing
 *   hypothesis.pl claim_label/2 counts (counterfactual = removed, prescriptive = asserted).
 *   This path avoids searching the large target-world.pl or existing-world.pl for
 *   prose signals — counts are always derived from hypothesis.pl metadata.
 *
 * Path 2 — Prose fallback (model_results.pl absent):
 *   Searches only the transcript assistant text and model-obligations.md
 *   (explicitly excludes target-world.pl and existing-world.pl which are
 *   large Prolog KBs that would inflate prose counts with unrelated facts).
 *   Only matches structured verdict/2 patterns, not bare verdict keywords.
 *   For facts_removed / obligations_asserted, falls back to counting
 *   "removed N facts" and "asserted N obligations" style prose sentences.
 */
export function extractModelObligations(
  transcriptPath: string,
  thoughtsDir: string,
): ObligationModel | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);

  const modelResultsPath = join(thoughtsDir, "model_results.pl");
  let modelResults = "";
  try { modelResults = readFileSync(modelResultsPath, "utf-8"); } catch { /* absent */ }

  const obligationsMdPath = join(thoughtsDir, "model-obligations.md");
  let obligationsMd = "";
  try { obligationsMd = readFileSync(obligationsMdPath, "utf-8"); } catch { /* absent */ }

  // Load hypothesis.pl for deriving removed/asserted counts from claim_label/2 counts.
  // counterfactual claim count → facts_removed (those must become false → removed from world)
  // prescriptive claim count  → obligations_asserted (those must become true → asserted)
  const hypothesisPath = join(thoughtsDir, "hypothesis.pl");
  let hypothesisPl = "";
  try { hypothesisPl = readFileSync(hypothesisPath, "utf-8"); } catch { /* absent */ }

  // -----------------------------------------------------------------------
  // Path 1: structured extraction from model_results.pl
  // -----------------------------------------------------------------------
  if (modelResults.trim()) {
    // Verdict counts from model_results.pl only — not the full corpus.
    // This is noise-free: verdict/2 facts only appear in structured Prolog output.
    const consistent  = countMatches(modelResults, /verdict\(\s*[^,)]+\s*,\s*consistent\s*\)/gi);
    const inconsistent = countMatches(modelResults, /verdict\(\s*[^,)]+\s*,\s*inconsistent\s*\)/gi);
    const gap          = countMatches(modelResults, /verdict\(\s*[^,)]+\s*,\s*gap\s*\)/gi);

    // Try structured removed_fact/1 and obligation_asserted/1 facts first.
    // If the skill wrote them, they are the most reliable source.
    let factsRemoved = countMatches(modelResults, /removed_fact\(\s*[^)]+\)/gi);
    let obligationsAsserted = countMatches(modelResults, /obligation_asserted\(\s*[^)]+\)/gi);

    // If no explicit removed/asserted Prolog facts: derive from hypothesis.pl counts.
    // counterfactual claims in hypothesis.pl are the facts that model-obligations removed;
    // prescriptive claims are the obligations it asserted. This is structurally correct:
    // model-obligations by definition removes every counterfactual claim and asserts every
    // prescriptive obligation from hypothesis.pl.
    if (factsRemoved === 0 && obligationsAsserted === 0 && hypothesisPl.trim()) {
      factsRemoved = countMatches(
        hypothesisPl,
        /claim_label\(\s*[^,)]+\s*,\s*counterfactual\s*\)/gi,
      );
      obligationsAsserted = countMatches(
        hypothesisPl,
        /claim_label\(\s*[^,)]+\s*,\s*prescriptive\s*\)/gi,
      );
    }

    // Supplement removed/asserted from model-obligations.md summary lines:
    // "Removed N facts" / "Asserted N obligations" (structured prose from the skill).
    // Only supplement if we still have zero (hypothesis fallback may have succeeded).
    if (factsRemoved === 0) {
      const removedMatch = obligationsMd.match(/\bremoved\s+(\d+)\s+(?:counterfactual\s+)?facts?\b/i);
      if (removedMatch) factsRemoved = parseInt(removedMatch[1]!, 10);
    }
    if (obligationsAsserted === 0) {
      const assertedMatch = obligationsMd.match(/\basserted\s+(\d+)\s+(?:prescriptive\s+)?obligations?\b/i);
      if (assertedMatch) obligationsAsserted = parseInt(assertedMatch[1]!, 10);
    }

    if (factsRemoved === 0 && obligationsAsserted === 0 && consistent === 0 && inconsistent === 0 && gap === 0) {
      return null;
    }

    return {
      facts_removed: factsRemoved,
      obligations_asserted: obligationsAsserted,
      verdicts: { consistent, inconsistent, gap },
    };
  }

  // -----------------------------------------------------------------------
  // Path 2: prose fallback (model_results.pl absent)
  //
  // Searches only assistant text and model-obligations.md — intentionally
  // excludes target-world.pl and existing-world.pl (large Prolog KBs that
  // would inflate counts with unrelated predicate names).
  // Still uses structured verdict/2 pattern (not bare keyword matching).
  // -----------------------------------------------------------------------
  const proseFallbackCorpus = [assistantText, obligationsMd].join("\n");
  if (!proseFallbackCorpus.trim() && !hypothesisPl.trim()) return null;

  // Structured verdict/2 forms may appear in prose-quoted snippets
  const consistent  = countMatches(proseFallbackCorpus, /verdict\(\s*[^,)]+\s*,\s*consistent\s*\)/gi);
  const inconsistent = countMatches(proseFallbackCorpus, /verdict\(\s*[^,)]+\s*,\s*inconsistent\s*\)/gi);
  const gap          = countMatches(proseFallbackCorpus, /verdict\(\s*[^,)]+\s*,\s*gap\s*\)/gi);

  // For counts, try specific numeric prose patterns before generic word matching.
  // "Removed N counterfactual facts" / "Removed N facts"
  let factsRemoved = 0;
  const removedMatch = proseFallbackCorpus.match(/\bremoved\s+(\d+)\s+(?:counterfactual\s+)?facts?\b/i);
  if (removedMatch) {
    factsRemoved = parseInt(removedMatch[1]!, 10);
  } else if (hypothesisPl.trim()) {
    // Fall back to hypothesis.pl count (same logic as Path 1)
    factsRemoved = countMatches(hypothesisPl, /claim_label\(\s*[^,)]+\s*,\s*counterfactual\s*\)/gi);
  }

  let obligationsAsserted = 0;
  const assertedMatch = proseFallbackCorpus.match(/\basserted\s+(\d+)\s+(?:prescriptive\s+)?obligations?\b/i);
  if (assertedMatch) {
    obligationsAsserted = parseInt(assertedMatch[1]!, 10);
  } else if (hypothesisPl.trim()) {
    obligationsAsserted = countMatches(hypothesisPl, /claim_label\(\s*[^,)]+\s*,\s*prescriptive\s*\)/gi);
  }

  if (factsRemoved === 0 && obligationsAsserted === 0 && consistent === 0 && inconsistent === 0 && gap === 0) return null;

  return {
    facts_removed: factsRemoved,
    obligations_asserted: obligationsAsserted,
    verdicts: { consistent, inconsistent, gap },
  };
}

/**
 * Extract proof outcomes from prove-invariants transcript and/or
 * lean_proof_results.pl + proof_results.md artifacts.
 */
export function extractProveInvariants(
  transcriptPath: string,
  thoughtsDir: string,
): InvariantProofs | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);
  const toolActivity = extractToolActivity(transcriptLines);

  const leanProofResultsPath = join(thoughtsDir, "lean_proof_results.pl");
  let leanProofResults = "";
  try { leanProofResults = readFileSync(leanProofResultsPath, "utf-8"); } catch { /* absent */ }

  const proofResultsMdPath = join(thoughtsDir, "proof_results.md");
  let proofResultsMd = "";
  try { proofResultsMd = readFileSync(proofResultsMdPath, "utf-8"); } catch { /* absent */ }

  const corpus = [assistantText, leanProofResults, proofResultsMd, ...toolActivity].join("\n");
  if (!corpus.trim()) return null;

  // Extract provenance_annotation/3 facts from lean_proof_results.pl
  // Pattern: provenance_annotation(TheoremName, StepName, absent|contradicts)
  const outcomes: ProofOutcome[] = [];
  const provenanceRegex = /provenance_annotation\(([^,)]+),\s*[^,)]+,\s*(absent|contradicts)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = provenanceRegex.exec(leanProofResults)) !== null) {
    const invariantName = (m[1] ?? "unknown").trim();
    const provValue = (m[2] ?? "absent").toLowerCase() as "absent" | "contradicts";
    outcomes.push({
      invariant: invariantName,
      proved: true, // presence of provenance_annotation implies the theorem compiled
      provenance_annotated: true,
      provenance_value: provValue,
      sorry_count: 0,
    });
  }

  // Count sorry occurrences in lean output (tool activity may contain lake build output)
  const sorryTotal = countMatches(corpus, /\bsorry\b/gi);

  // Count proved/failed from proof_results.md patterns
  const proved = countMatches(proofResultsMd, /✓|proved|theorem\s+proved/gi);
  const failed = countMatches(proofResultsMd, /✗|failed|could\s+not\s+prove/gi);

  // Count unannotated theorems (theorems without provenance_annotation)
  const totalTheoremMatches = countMatches(corpus, /\btheorem\s+\w+/gi);
  const total = Math.max(outcomes.length, proved + failed, totalTheoremMatches);

  if (total === 0 && proved === 0 && failed === 0) return null;

  return {
    total,
    proved: Math.max(outcomes.length, proved),
    failed,
    provenance_annotated: outcomes.filter(o => o.provenance_annotated).length,
    provenance_absent: outcomes.filter(o => o.provenance_value === "absent").length,
    provenance_contradicts: outcomes.filter(o => o.provenance_value === "contradicts").length,
    sorry_total: sorryTotal,
    outcomes,
  };
}

/**
 * Extract test category distribution from instantiate-properties transcript
 * and/or the generated test files and instantiate-properties.md.
 */
export function extractInstantiateProperties(
  transcriptPath: string,
  thoughtsDir: string,
  testDir: string,
): TestCategoryDistribution | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);
  const toolActivity = extractToolActivity(transcriptLines);

  const instMdPath = join(thoughtsDir, "instantiate-properties.md");
  let instMd = "";
  try { instMd = readFileSync(instMdPath, "utf-8"); } catch { /* absent */ }

  const corpus = [assistantText, instMd, ...toolActivity].join("\n");
  if (!corpus.trim()) return null;

  // Count test_category annotations in generated test files
  // These are comment blocks embedded by instantiate-properties
  let testFileContent = "";
  try {
    const files = readdirSync(testDir, { recursive: true })
      .filter((f): f is string => typeof f === "string" && /\.(cs|ts|js|py)$/.test(f));
    for (const f of files) {
      try { testFileContent += readFileSync(join(testDir, f), "utf-8") + "\n"; } catch { /* skip */ }
    }
  } catch { /* testDir may not exist yet */ }

  const allCorpus = [corpus, testFileContent].join("\n");

  const projectionCount = countMatches(allCorpus, /test_category[(/:].*?projection\b/gi);
  const behavioralCount = countMatches(allCorpus, /test_category[(/:].*?behavioral_claim\b/gi);
  const removalTests = countMatches(allCorpus, /removal.*?test|test.*?removal|projection.*?counterfactual/gi);
  const reintroductionTests = countMatches(allCorpus, /reintroduction.*?test|NECESSARY.*?reintroduction/gi);

  const total = projectionCount + behavioralCount;
  if (total === 0 && removalTests === 0) return null;

  return {
    projection: projectionCount,
    behavioral_claim: behavioralCount,
    total,
    removal_tests: removalTests,
    reintroduction_tests: reintroductionTests,
  };
}

/**
 * Build a zero-value AdherenceVerdicts object.
 */
function emptyVerdicts(): AdherenceVerdicts {
  return { shared: 0, gap: 0, contradiction: 0, extension: 0, total: 0 };
}

/**
 * Add two AdherenceVerdicts together (mutates target).
 */
function addVerdicts(target: AdherenceVerdicts, src: AdherenceVerdicts): void {
  target.shared += src.shared;
  target.gap += src.gap;
  target.contradiction += src.contradiction;
  target.extension += src.extension;
  target.total += src.total;
}

/**
 * Extract measure-entailment signals from the step transcript and/or
 * adherence_facts.pl + adherence_report.md artifacts.
 *
 * Three supported formats (tried in order, first successful wins):
 *
 * Format 1 — adherence/4 Prolog facts (harness-instructed format):
 *   adherence(ClaimId, Label, Provenance, Verdict).
 *   % Label: descriptive | counterfactual | prescriptive
 *   % Provenance: absent | contradicts | none
 *   % Verdict: shared | gap | contradiction | extension
 *
 * Format 2 — asserts/2 Prolog facts (measure-entailment skill natural output):
 *   asserts(hypothesis, claim_term).
 *   asserts(implementation, claim_term).
 *   Verdicts computed by comparing hypothesis vs. implementation claim sets.
 *   Per-label breakdown derived by cross-referencing hypothesis.pl
 *   (claim_label/2 and negation_provenance/2 facts).
 *
 * Format 3 — prose fallback from adherence_report.md:
 *   Parses table rows and inline counts ("Shared: 12", "Gaps: 3", etc.).
 *   Per-label breakdown parsed from Markdown tables if present.
 */
export function extractMeasureEntailment(
  transcriptPath: string,
  thoughtsDir: string,
): EntailmentMeasurement | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);

  const adherenceFactsPath = join(thoughtsDir, "adherence_facts.pl");
  let adherenceFacts = "";
  try { adherenceFacts = readFileSync(adherenceFactsPath, "utf-8"); } catch { /* absent */ }

  const adherenceReportPath = join(thoughtsDir, "adherence_report.md");
  let adherenceReport = "";
  try { adherenceReport = readFileSync(adherenceReportPath, "utf-8"); } catch { /* absent */ }

  // Load hypothesis.pl for cross-referencing claim labels in asserts/2 format
  const hypothesisPath = join(thoughtsDir, "hypothesis.pl");
  let hypothesisPl = "";
  try { hypothesisPl = readFileSync(hypothesisPath, "utf-8"); } catch { /* absent */ }

  const corpus = [assistantText, adherenceFacts, adherenceReport].join("\n");
  if (!corpus.trim()) return null;

  const overall = emptyVerdicts();
  const byLabel: EntailmentMeasurement["by_label"] = {
    descriptive: emptyVerdicts(),
    counterfactual: emptyVerdicts(),
    prescriptive: emptyVerdicts(),
  };
  const byProvenance: EntailmentMeasurement["by_provenance"] = {
    absent: emptyVerdicts(),
    contradicts: emptyVerdicts(),
  };

  // Pattern 1 (trivial OWA satisfaction) is only detectable from Format 1 adherence/4
  // facts, which carry the full (Label, Provenance, Verdict) triple. Track whether
  // Format 1 parsing ran at all so we can distinguish "no suspects" (0) from "not
  // applicable" (null, because Format 1 was not available).
  let format1Ran = false;
  // Count of descriptive+absent+shared triples — the Pattern 1 signature.
  let pattern1TrivialOwaCount = 0;

  // -----------------------------------------------------------------------
  // Format 1: adherence/4 Prolog facts (harness-instructed format)
  // adherence(ClaimId, Label, Provenance, Verdict).
  // -----------------------------------------------------------------------
  const adherenceRegex = /adherence\(\s*([^,)]+)\s*,\s*(descriptive|counterfactual|prescriptive)\s*,\s*(absent|contradicts|none)\s*,\s*(shared|gap|contradiction|extension)\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = adherenceRegex.exec(adherenceFacts)) !== null) {
    format1Ran = true;
    const label = m[2]!.toLowerCase() as keyof EntailmentMeasurement["by_label"];
    const provenance = m[3]!.toLowerCase();
    const verdict = m[4]!.toLowerCase() as keyof AdherenceVerdicts;

    overall[verdict]++;
    overall.total++;

    const labelBucket = byLabel[label];
    if (labelBucket) {
      labelBucket[verdict]++;
      labelBucket.total++;
    }

    if (provenance === "absent" || provenance === "contradicts") {
      const provBucket = byProvenance[provenance as keyof EntailmentMeasurement["by_provenance"]];
      provBucket[verdict]++;
      provBucket.total++;
    }

    // Pattern 1 (trivial OWA satisfaction) detection:
    // A descriptive claim with absent provenance and shared verdict means the
    // Lean existence proof was satisfied without requiring a new artifact — the
    // legacy system already provided whatever the proof required.
    //
    // Mechanically: label=descriptive means the claim was true of the existing
    // world. Provenance=absent means it was CWA-negated (declared absent from the
    // system under the closed-world assumption). Verdict=shared means the
    // implementation satisfies the claim. Together: the "absent" thing already
    // existed — the OWA proof was trivially satisfied.
    if (label === "descriptive" && provenance === "absent" && verdict === "shared") {
      pattern1TrivialOwaCount++;
    }
  }

  // -----------------------------------------------------------------------
  // Format 2: asserts/2 Prolog facts (measure-entailment skill natural output)
  //
  // The measure-entailment skill produces:
  //   asserts(hypothesis, claim_term).
  //   asserts(implementation, claim_term).
  //
  // We compute verdicts by comparing the two claim sets:
  //   shared      = claims in both hypothesis and implementation
  //   gap         = claims in hypothesis not in implementation
  //   extension   = claims in implementation not in hypothesis
  //   contradiction = claims where negation is detected across resources
  //
  // Per-label breakdown: cross-reference with hypothesis.pl claim_label/2 facts.
  // Per-provenance breakdown: cross-reference with negation_provenance/2 facts.
  // -----------------------------------------------------------------------
  if (overall.total === 0 && adherenceFacts.includes("asserts(")) {
    const hypothesisClaims = new Set<string>();
    const implClaims = new Set<string>();

    // Extract asserts/2 facts for each resource
    // Pattern: asserts(resource_id, claim_term).
    // The claim_term may span multiple tokens — capture up to the closing ').'
    const assertsRegex = /asserts\(\s*(hypothesis|impl(?:ementation)?)\s*,\s*(.*?)\)\s*\./gis;
    let am: RegExpExecArray | null;
    while ((am = assertsRegex.exec(adherenceFacts)) !== null) {
      const resource = am[1]!.toLowerCase();
      const claim = am[2]!.trim().toLowerCase();
      if (resource === "hypothesis") {
        hypothesisClaims.add(claim);
      } else {
        implClaims.add(claim);
      }
    }

    if (hypothesisClaims.size > 0 || implClaims.size > 0) {
      // Compute overall verdicts from set comparison
      for (const claim of hypothesisClaims) {
        if (implClaims.has(claim)) {
          overall.shared++;
        } else {
          overall.gap++;
        }
        overall.total++;
      }
      for (const claim of implClaims) {
        if (!hypothesisClaims.has(claim)) {
          overall.extension++;
          overall.total++;
        }
      }
      // Contradictions are hard to detect from set membership alone;
      // look for explicit contradiction markers in the adherence report
      const contradictionCount = parseProseCount(adherenceReport, /contradiction/i);
      overall.contradiction = contradictionCount;
      // Adjust total for contradictions (they replace some gap/extension entries
      // in the skill's accounting, so use the report value if larger)
      if (contradictionCount > 0) {
        overall.total = overall.shared + overall.gap + overall.contradiction + overall.extension;
      }

      // Per-label breakdown: look up each hypothesis claim in hypothesis.pl
      // claim_label(ClaimId, Label) and negation_provenance(ClaimId, Provenance)
      if (hypothesisPl) {
        const claimLabelMap = buildClaimLabelMap(hypothesisPl);
        const provenanceMap = buildProvenanceMap(hypothesisPl);

        for (const claim of hypothesisClaims) {
          const verdict: keyof AdherenceVerdicts = implClaims.has(claim) ? "shared" : "gap";
          const label = resolveClaimLabel(claim, claimLabelMap);
          const provenance = resolveProvenance(claim, provenanceMap);

          if (label) {
            const labelBucket = byLabel[label as keyof EntailmentMeasurement["by_label"]];
            if (labelBucket) {
              labelBucket[verdict]++;
              labelBucket.total++;
            }
          }
          if (provenance === "absent" || provenance === "contradicts") {
            byProvenance[provenance].shared += verdict === "shared" ? 1 : 0;
            byProvenance[provenance].gap += verdict === "gap" ? 1 : 0;
            byProvenance[provenance].total++;
          }
        }
        // Extension claims have no hypothesis entry — label as prescriptive (new obligations fulfilled)
        for (const claim of implClaims) {
          if (!hypothesisClaims.has(claim)) {
            byLabel.prescriptive.extension++;
            byLabel.prescriptive.total++;
          }
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // Format 3: prose/table fallback from adherence_report.md
  //
  // Parses inline counts and Markdown table rows.
  // Covers the case where neither adherence/4 nor asserts/2 facts are available.
  //
  // Also supplements Format 2 for per-label/per-provenance if asserts/2 parsing
  // populated overall counts but hypothesis.pl cross-reference failed to fill
  // the breakdown tables.
  // -----------------------------------------------------------------------
  if (overall.total === 0) {
    // Overall counts from prose
    overall.shared = parseProseCount(corpus, /\bshared\s*[:=]\s*/i);
    overall.gap = parseProseCount(corpus, /\bgap\s*[:=]\s*/i);
    overall.contradiction = parseProseCount(corpus, /\bcontradiction\s*[:=]\s*/i);
    overall.extension = parseProseCount(corpus, /\bextension\s*[:=]\s*/i);
    overall.total = overall.shared + overall.gap + overall.contradiction + overall.extension;
  }

  // Supplement per-label breakdown from Markdown table rows in adherence_report.md
  // Table pattern (pipeline-terminal mode report):
  //   | Label | Shared | Gap | Contradiction | Extension |
  //   | descriptive | N | N | N | N |
  if (adherenceReport && byLabel.descriptive.total === 0 && byLabel.counterfactual.total === 0) {
    parseLabelTable(adherenceReport, byLabel);
  }

  if (overall.total === 0) return null;

  // Adherence rate: shared / (shared + gap + contradiction)
  // extension is excluded (it's not a failure, just extra)
  const adherenceDenominator = overall.shared + overall.gap + overall.contradiction;
  const adherenceRate = adherenceDenominator > 0 ? overall.shared / adherenceDenominator : null;

  // Counterfactual removal rate: shared counterfactual / total counterfactual
  const ctTotal = byLabel.counterfactual.total;
  const counterfactualRemovalRate = ctTotal > 0 ? byLabel.counterfactual.shared / ctTotal : null;

  // Pattern 1 (trivial OWA) suspect count.
  // Only meaningful when Format 1 adherence/4 facts were available (format1Ran).
  // If Format 1 did not run, we cannot distinguish "no suspects" from "not measured".
  const pattern1Count = format1Ran ? pattern1TrivialOwaCount : null;

  return {
    verdicts: overall,
    by_label: byLabel,
    by_provenance: byProvenance,
    adherence_rate: adherenceRate,
    counterfactual_removal_rate: counterfactualRemovalRate,
    pattern1_trivial_owa_count: pattern1Count,
  };
}

/**
 * Extract implementation briefing breakdown from realize-specification transcript
 * and/or implementation_log.md.
 *
 * Two-path extraction strategy:
 *
 * Path 1 — Structured (implementation_log.md present):
 *   The realize-specification skill logs every pass to implementation_log.md.
 *   The skill's SKILL.md specifies structured log entries of the form:
 *     PASS <n>: [removal|addition|engineering-judgment] — <test_name> — <result>
 *   or:
 *     - [REMOVAL] <test_name>: <status>
 *     - [ADDITION] <test_name>: <status>
 *     - [ENGINEERING-JUDGMENT] <test_name>: <status>
 *   Count matching lines as the structured source.
 *   Self-heal is detected by counting FAIL→PASS transitions in log entries:
 *   a test that appears with FAIL followed later by PASS indicates a retry.
 *   Backward channels are detected by the presence of implementation_blocked.md
 *   (the skill writes this file only when looping back to upstream stages).
 *
 * Path 2 — Prose fallback (implementation_log.md absent or no structured entries):
 *   Falls back to transcript and prose matching.
 *   Uses stricter multi-word patterns to reduce noise.
 */
export function extractRealizeSpecification(
  transcriptPath: string,
  thoughtsDir: string,
): ImplementationBriefings | null {
  const transcriptLines = loadTranscript(transcriptPath);
  const assistantText = extractAssistantText(transcriptLines);
  const toolActivity = extractToolActivity(transcriptLines);

  const implLogPath = join(thoughtsDir, "implementation_log.md");
  let implLog = "";
  try { implLog = readFileSync(implLogPath, "utf-8"); } catch { /* absent */ }

  const implBlockedPath = join(thoughtsDir, "implementation_blocked.md");
  let implBlocked = "";
  try { implBlocked = readFileSync(implBlockedPath, "utf-8"); } catch { /* absent */ }

  // Backward channel: presence of implementation_blocked.md is the authoritative signal.
  // The skill writes this file only when it cannot proceed and must loop back to
  // decompose-proposition. Checking file existence is more reliable than prose matching.
  const backwardChannels = implBlocked.trim() ? 1 : 0;

  // -----------------------------------------------------------------------
  // Path 1: structured extraction from implementation_log.md
  //
  // Matches structured briefing-type annotations in the log.
  // Patterns accepted (case-insensitive):
  //   [REMOVAL]             → removal briefing
  //   [ADDITION]            → addition briefing
  //   [ENGINEERING-JUDGMENT] or [ENGINEERING_JUDGMENT] or [BEHAVIORAL-CLAIM]
  //                         → engineering-judgment briefing
  //   "PASS N: removal"     → removal briefing
  //   "briefing_type: removal" → removal briefing
  // -----------------------------------------------------------------------
  if (implLog.trim()) {
    const removalStructured = countMatches(
      implLog,
      /\[REMOVAL\]|briefing_type[:\s]+removal|\bPASS\s+\d+[^:]*:\s*removal\b/gi,
    );
    const additionStructured = countMatches(
      implLog,
      /\[ADDITION\]|briefing_type[:\s]+addition|\bPASS\s+\d+[^:]*:\s*addition\b/gi,
    );
    const ejStructured = countMatches(
      implLog,
      /\[ENGINEERING[-_]JUDGMENT\]|\[BEHAVIORAL[-_]CLAIM\]|briefing_type[:\s]+engineering[-_]judgment|\bPASS\s+\d+[^:]*:\s*engineering[-_]judgment\b/gi,
    );

    const totalStructured = removalStructured + additionStructured + ejStructured;

    if (totalStructured > 0) {
      // Self-heal: count FAIL→PASS transitions in the log.
      // A test name that appears in a FAIL line and later in a PASS line = 1 self-heal.
      // Simplified heuristic: count lines matching "FAIL" that are followed by a "PASS"
      // line mentioning the same test elsewhere, or count "retry" / "re-run" keywords
      // in structured log lines.
      const failLines = implLog.match(/\bFAIL\b|\bfailed\b/gi) ?? [];
      const passLines = implLog.match(/\bPASS\b|\bpassed\b/gi) ?? [];
      // Crude proxy: min(fails, passes) where there are both — each fail+pass pair
      // is one likely self-heal. Cap at a reasonable maximum.
      const selfHealAttempts = Math.min(failLines.length, passLines.length);

      return {
        removal: removalStructured,
        addition: additionStructured,
        engineering_judgment: ejStructured,
        total: totalStructured,
        self_heal_attempts: selfHealAttempts,
        backward_channels_triggered: backwardChannels,
      };
    }
  }

  // -----------------------------------------------------------------------
  // Path 2: prose fallback
  //
  // Searches assistant text and tool activity from the transcript.
  // Uses stricter multi-word patterns to reduce false-positive matches.
  // -----------------------------------------------------------------------
  const proseFallbackCorpus = [assistantText, implLog, ...toolActivity].join("\n");
  if (!proseFallbackCorpus.trim() && backwardChannels === 0) return null;

  // Stricter patterns: require the word "briefing" to be adjacent to the type,
  // or require a multi-word phrase that uniquely identifies the context.
  const removal = countMatches(
    proseFallbackCorpus,
    /removal\s+briefing|deletion\s+briefing|counterfactual\s+projection\s+test/gi,
  );
  const addition = countMatches(
    proseFallbackCorpus,
    /addition\s+briefing|prescriptive\s+projection\s+test|new\s+artifact\s+briefing/gi,
  );
  const engineeringJudgment = countMatches(
    proseFallbackCorpus,
    /engineering[-_\s]judgment\s+briefing|behavioral\s+claim\s+briefing|no\s+upstream\s+proof\s+briefing/gi,
  );
  const total = removal + addition + engineeringJudgment;

  // Self-heal: look for tool activity showing build/test failure followed by retry.
  // "TOOL:Bash:..." entries in the tool activity indicate CLI invocations.
  // Two consecutive build-related tool calls separated by an error signal = 1 self-heal.
  const buildInvocations = toolActivity.filter((a) =>
    /TOOL:Bash.*dotnet\s+build|TOOL:Bash.*dotnet\s+test/i.test(a)
  ).length;
  // More than one build invocation in a single step usually means a retry after failure.
  const selfHealAttempts = buildInvocations > 1 ? buildInvocations - 1 : 0;

  if (total === 0 && selfHealAttempts === 0 && backwardChannels === 0) return null;

  return {
    removal,
    addition,
    engineering_judgment: engineeringJudgment,
    total,
    self_heal_attempts: selfHealAttempts,
    backward_channels_triggered: backwardChannels,
  };
}

// ----------------------------------------------------------------
// Top-level extractor
// ----------------------------------------------------------------

/**
 * Extract behavioral summary from all treatment pipeline step transcripts.
 *
 * @param resultsDir  Base results directory (e.g. ./results)
 * @param ticket      Ticket ID (e.g. "2312")
 * @param worktree    Absolute path to the treatment worktree
 * @param testDir     Absolute path to the test directory within the worktree
 */
export function extractBehavioralSummary(
  resultsDir: string,
  ticket: string,
  worktree: string,
  testDir: string,
): BehavioralSummary {
  const pipelineDir = join(resultsDir, ticket, "treatment");
  const thoughtsDir = join(worktree, "thoughts");

  const tPath = (stepIdx: number, stepName: string) =>
    join(pipelineDir, `step-${String(stepIdx).padStart(2, "0")}-${stepName}.stream.jsonl`);

  const decomposeResult = extractDecomposeProposition(tPath(1, "decompose-proposition"), thoughtsDir);
  const modelResult = extractModelObligations(tPath(2, "model-obligations"), thoughtsDir);
  const proveResult = extractProveInvariants(tPath(3, "prove-invariants"), thoughtsDir);
  const instantiateResult = extractInstantiateProperties(tPath(4, "instantiate-properties"), thoughtsDir, testDir);
  const realizeResult = extractRealizeSpecification(tPath(5, "realize-specification"), thoughtsDir);
  // Step 6: measure-entailment — terminal adherence signal
  const entailmentResult = extractMeasureEntailment(tPath(6, "measure-entailment"), thoughtsDir);

  const health = computeHealth(decomposeResult, proveResult, instantiateResult, realizeResult, entailmentResult);

  return {
    pipeline: "treatment",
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
}

// ----------------------------------------------------------------
// Health signal computation
// ----------------------------------------------------------------

function computeHealth(
  decompose: ClaimClassification | null,
  prove: InvariantProofs | null,
  instantiate: TestCategoryDistribution | null,
  realize: ImplementationBriefings | null,
  entailment: EntailmentMeasurement | null,
): BehavioralHealth {
  const counterfactualFramingActive =
    decompose !== null &&
    (decompose.counterfactual > 0 ||
      decompose.negation_provenance.absent > 0 ||
      decompose.negation_provenance.contradicts > 0);

  let provenanceAnnotationCoverage: number | null = null;
  if (prove !== null && prove.total > 0) {
    provenanceAnnotationCoverage = prove.provenance_annotated / prove.total;
  }

  const fragileNegationsInProof =
    prove !== null && prove.provenance_absent > 0;

  let projectionTestRatio: number | null = null;
  if (instantiate !== null && instantiate.total > 0) {
    projectionTestRatio = instantiate.projection / instantiate.total;
  }

  const backwardLoopsTriggered =
    realize !== null && realize.backward_channels_triggered > 0;

  let sorryRatio: number | null = null;
  if (prove !== null && prove.proved > 0) {
    sorryRatio = Math.min(1, prove.sorry_total / (prove.proved * 3)); // rough heuristic: ~3 sorry per proof is concerning
  }

  return {
    counterfactual_framing_active: counterfactualFramingActive,
    provenance_annotation_coverage: provenanceAnnotationCoverage,
    fragile_negations_in_proof: fragileNegationsInProof,
    projection_test_ratio: projectionTestRatio,
    backward_loops_triggered: backwardLoopsTriggered,
    sorry_ratio: sorryRatio,
    adherence_rate: entailment?.adherence_rate ?? null,
    counterfactual_removal_rate: entailment?.counterfactual_removal_rate ?? null,
    trivial_owa_suspect_count: entailment?.pattern1_trivial_owa_count ?? null,
  };
}

// ----------------------------------------------------------------
// Utility
// ----------------------------------------------------------------

function countMatches(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

/**
 * Parse a prose count from text using a label prefix pattern.
 * Matches patterns like: "Shared: 12", "shared = 3", "**Shared** | 7 |"
 * Returns 0 if not found.
 */
function parseProseCount(text: string, labelPattern: RegExp): number {
  // Build a regex that finds the label prefix followed by a number
  const src = labelPattern.source;
  const combined = new RegExp(src + "(\\d+)", "i");
  const m = text.match(combined);
  return m ? parseInt(m[1]!, 10) : 0;
}

/**
 * Build a map from claim term fragments to their label (descriptive | counterfactual | prescriptive).
 *
 * hypothesis.pl contains facts like:
 *   claim_label(claim_id_atom, descriptive).
 *   claim_label(claim_id_atom, counterfactual).
 *
 * We can't reliably match free-form claim terms to claim IDs without a Prolog evaluator,
 * so we track label distribution: for each unique label in the KB, record the total count.
 * When resolving a claim, we return the most common label as a best-effort approximation
 * for claims that can't be matched by ID.
 *
 * For exact matching, the claim term would need to be a ground Prolog atom in the KB,
 * which is only reliable when asserts/2 uses the same atom as claim_label/2's first arg.
 */
function buildClaimLabelMap(hypothesisPl: string): Map<string, string> {
  const map = new Map<string, string>();
  // claim_label(ClaimId, Label).
  const regex = /claim_label\(\s*([^,)]+)\s*,\s*(descriptive|counterfactual|prescriptive)\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(hypothesisPl)) !== null) {
    const claimId = m[1]!.trim().toLowerCase().replace(/['"]/g, "");
    const label = m[2]!.toLowerCase();
    map.set(claimId, label);
  }
  return map;
}

/**
 * Build a map from claim ID to negation provenance (absent | contradicts).
 *
 * hypothesis.pl contains facts like:
 *   negation_provenance(claim_id_atom, absent).
 *   negation_provenance(claim_id_atom, contradicts).
 */
function buildProvenanceMap(hypothesisPl: string): Map<string, string> {
  const map = new Map<string, string>();
  const regex = /negation_provenance\(\s*([^,)]+)\s*,\s*(absent|contradicts)\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(hypothesisPl)) !== null) {
    const claimId = m[1]!.trim().toLowerCase().replace(/['"]/g, "");
    const provenance = m[2]!.toLowerCase();
    map.set(claimId, provenance);
  }
  return map;
}

/**
 * Resolve the label for a claim term.
 *
 * Strategy:
 * 1. If the claim term directly matches a claim_label ID in the map, use that.
 * 2. If the claim contains a recognizable predicate name that matches a claim ID
 *    (e.g., the claim is `template_engine(physical_mail, lob)` and there's a
 *    claim ID `template_engine_lob`), attempt a fuzzy match.
 * 3. Return null if no match found (caller will skip per-label tallying).
 */
function resolveClaimLabel(claimTerm: string, labelMap: Map<string, string>): string | null {
  // Direct match
  if (labelMap.has(claimTerm)) return labelMap.get(claimTerm)!;

  // Fuzzy: extract the main predicate name and check for partial key match
  const predicateMatch = claimTerm.match(/^(\w+)/);
  if (predicateMatch) {
    const pred = predicateMatch[1]!;
    for (const [key, label] of labelMap) {
      if (key.includes(pred) || pred.includes(key)) return label;
    }
  }
  return null;
}

/**
 * Resolve the provenance for a claim term using the same fuzzy strategy.
 */
function resolveProvenance(claimTerm: string, provenanceMap: Map<string, string>): string | null {
  if (provenanceMap.has(claimTerm)) return provenanceMap.get(claimTerm)!;
  const predicateMatch = claimTerm.match(/^(\w+)/);
  if (predicateMatch) {
    const pred = predicateMatch[1]!;
    for (const [key, prov] of provenanceMap) {
      if (key.includes(pred) || pred.includes(key)) return prov;
    }
  }
  return null;
}

/**
 * Parse per-label verdict counts from a Markdown table in adherence_report.md.
 *
 * Expected table shape (from pipeline-terminal mode report):
 *   | Label | Shared | Gap | Contradiction | Extension |
 *   |-------|--------|-----|---------------|-----------|
 *   | descriptive   | 5 | 2 | 0 | 1 |
 *   | counterfactual | 3 | 1 | 0 | 0 |
 *   | prescriptive  | 4 | 2 | 1 | 2 |
 *
 * Fills in `byLabel` in place.
 */
function parseLabelTable(
  reportMd: string,
  byLabel: EntailmentMeasurement["by_label"],
): void {
  const labelKeys: Array<keyof EntailmentMeasurement["by_label"]> = [
    "descriptive", "counterfactual", "prescriptive",
  ];

  for (const label of labelKeys) {
    // Look for a table row starting with the label name
    // Pattern: | descriptive | N | N | N | N |  (order: shared, gap, contradiction, extension)
    const rowRegex = new RegExp(
      `\\|\\s*${label}\\s*\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|`,
      "i",
    );
    const m = reportMd.match(rowRegex);
    if (m) {
      const shared = parseInt(m[1]!, 10);
      const gap = parseInt(m[2]!, 10);
      const contradiction = parseInt(m[3]!, 10);
      const extension = parseInt(m[4]!, 10);
      byLabel[label].shared = shared;
      byLabel[label].gap = gap;
      byLabel[label].contradiction = contradiction;
      byLabel[label].extension = extension;
      byLabel[label].total = shared + gap + contradiction + extension;
    }
  }
}
