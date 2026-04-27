// Artemis benchmark harness — structured output schemas.
//
// These types are used ONLY for parsing and validating the structured JSON
// that `claude -p` subprocesses emit. The BAML client is never called directly.
// Codegen target: TypeScript (see generators.baml).

// ============================================================
// Grader types
// ============================================================

class Expectation {
  id string
  text string
  passed bool
  evidence string
}

class GradingSummary {
  passed int
  failed int
  total int
  pass_rate float
}

class ScopeAdjustmentDetail {
  scope_adherence int
  diff_lines int
  excess_ratio float
  scope_deficit float
  penalty float
}

class EvalFeedback {
  strengths string[]
  weaknesses string[]
  recommendations string[]
}

class GradingResult {
  expectations Expectation[]
  summary GradingSummary
  scope_adherence int
  scope_adjusted_pass_rate float
  scope_adjustment_detail ScopeAdjustmentDetail
  claims string[]
  eval_feedback EvalFeedback
}

// ============================================================
// Judge types
// ============================================================

class JudgeDimension {
  score int
  max_score int
  justification string
}

class JudgeResult {
  // Keys: property_coverage, discriminating_power, completeness, clarity, independence
  dimensions map<string, JudgeDimension>
  total int
  overall_assessment string
}

// ============================================================
// Step metadata (written to pass snapshot after each step)
// ============================================================

class StepMeta {
  pipeline string
  step_index int
  step_name string
  duration_ms int
  exit_code int
  diff_stat string
  token_input int
  token_output int
  // HEAD commit hash captured immediately after this step.
  // Used to reconstruct the per-pass diff range for grading.
  head_commit string?
  // Transcript-level metrics (extracted from step's stream-json transcript).
  // Ported from scripts/extract-metrics.py. Present for all steps; null if
  // the step ran without a transcript (e.g. dry-run or pre-transcript builds).
  token_cache_created int?      // cache_creation_input_tokens (billed)
  token_cache_read int?         // cache_read_input_tokens (discounted)
  tool_calls int?               // total tool invocations in this step
  tool_breakdown map<string, int>?  // per-tool call counts, sorted by count desc
  tool_errors int?              // tool_result blocks with is_error: true
  assistant_turns int?          // number of assistant turns (conversation depth)
}

// ============================================================
// Abstention record (written when implement step fails)
// ============================================================

class AbstentionRecord {
  pipeline string
  ticket string
  failed_at_step string
  exit_code int
  build_error string?
  test_error string?
  self_healed bool
  healed_at_step string?
}

// ============================================================
// Pass snapshot (one per grading pass)
// ============================================================

class PassSnapshot {
  ticket string
  pipeline string
  pass_number int
  grading_result GradingResult
  judge_results JudgeResult[]
  judge_median_total int
  step_meta StepMeta[]
  // Only present for treatment pipeline passes.
  // Extracted from archived stream-json transcripts by src/behavioral.ts.
  behavioral_summary BehavioralSummary?
  // HEAD commit at the grading checkpoint — the "to" side of the diff.
  // Absent for snapshots produced before this field was added.
  // Enables post-hoc re-grading against the correct checkpoint state.
  to_ref string?
}

// ============================================================
// Human review aggregate (final output per run)
// ============================================================

class PipelineComparison {
  ticket string
  treatment_final_score float
  control_final_score float
  treatment_judge_median int
  control_judge_median int
  winner string
  notes string
}

class HumanReview {
  ticket string
  run_timestamp string
  treatment_snapshots PassSnapshot[]
  control_snapshots PassSnapshot[]
  comparison PipelineComparison
}

// ============================================================
// Behavioral types (treatment pipeline only)
//
// These capture *how* the logic-focused plugin reasoned at each step,
// not just whether it produced passing code. They are extracted from
// archived stream-json transcripts and written artifacts (hypothesis.pl,
// target-world.pl, lean_proof_results.pl, etc.) by src/behavioral.ts.
//
// The signals flow into PassSnapshot.behavioral_summary and are the
// empirical foundation for the orbital agents promotion decision.
// ============================================================

class NegationProvenanceCounts {
  absent int    // CWA-absent: fact not declared; fragile against KB completeness
  contradicts int  // Explicit KB conflict: structurally necessary negation
}

class ClaimClassification {
  descriptive int     // Claims true of the existing world
  counterfactual int  // Claims that must become false for ticket goal
  prescriptive int    // Obligations that must become true
  total int
  negation_provenance NegationProvenanceCounts
}

class ObligationModelVerdicts {
  consistent int    // Properties consistent with target world
  inconsistent int  // Properties that contradict target world
  gap int           // Properties with no evidence in target world
}

class ObligationModel {
  facts_removed int         // Counterfactual facts removed from existing-world
  obligations_asserted int  // Prescriptive obligations added to target-world
  verdicts ObligationModelVerdicts
}

class ProofOutcome {
  invariant string
  proved bool
  provenance_annotated bool
  provenance_value string?  // "absent" | "contradicts" | null
  sorry_count int
}

class InvariantProofs {
  total int
  proved int
  failed int
  provenance_annotated int       // Theorems with mandatory provenance docstring
  provenance_absent int          // Proofs resting on fragile CWA-absent negations
  provenance_contradicts int     // Proofs resting on explicit KB contradictions
  sorry_total int                // Total sorry occurrences (proxy for proof incompleteness)
  outcomes ProofOutcome[]
}

class TestCategoryDistribution {
  projection int              // Tests that are point samples of proved universals
  behavioral_claim int        // New claims at TDD boundary (I/O, state, concurrency)
  total int
  removal_tests int           // Projection tests from counterfactual claims
  reintroduction_tests int    // Reintroduction tests for NECESSARY facts
}

class ImplementationBriefings {
  removal int              // Briefings: delete the source artifact
  addition int             // Briefings: write the new artifact
  engineering_judgment int // Briefings: behavioral claim, no upstream proof
  total int
  self_heal_attempts int           // Build/test retries after realize-specification failure
  backward_channels_triggered int  // Loops back to decompose-proposition
}

class AdherenceVerdicts {
  shared int           // Claims in both hypothesis and implementation
  gap int              // Hypothesis claims absent from implementation
  contradiction int    // Implementation claims that contradict hypothesis
  extension int        // New implementation claims not in hypothesis
  total int
}

class EntailmentByLabel {
  descriptive AdherenceVerdicts
  counterfactual AdherenceVerdicts
  prescriptive AdherenceVerdicts
}

class EntailmentByProvenance {
  absent AdherenceVerdicts      // Proofs resting on CWA-absent negations (fragile)
  contradicts AdherenceVerdicts // Proofs resting on explicit KB contradictions
}

class EntailmentMeasurement {
  verdicts AdherenceVerdicts
  by_label EntailmentByLabel
  by_provenance EntailmentByProvenance
  // shared / (shared + gap + contradiction); null if no claims
  adherence_rate float?
  // shared counterfactual / total counterfactual; null if no counterfactual claims
  counterfactual_removal_rate float?
  // Count of descriptive+absent+shared triples — the Pattern 1 (trivial OWA) signature.
  // Descriptive claims with absent provenance and shared verdict mean the Lean existence
  // proof was trivially satisfied by the legacy system without requiring new construction.
  // Only populated from Format 1 (adherence/4 Prolog facts); null if Format 1 was not used.
  // 0 = no Pattern 1 suspects (good); > 0 = flag for human review.
  pattern1_trivial_owa_count int?
}

class BehavioralHealth {
  // True if counterfactual framing was active (at least one counterfactual claim)
  counterfactual_framing_active bool
  // 0–1: fraction of proved invariants with mandatory provenance annotation
  // null if no proofs were attempted
  provenance_annotation_coverage float?
  // True if any absent-provenance negations reached the proof stage
  // (fragile CWA claims that depend on KB completeness)
  fragile_negations_in_proof bool
  // 0–1: fraction of generated tests that are projections of proved universals
  // null if no tests were generated
  projection_test_ratio float?
  // True if realize-specification triggered a backward loop to decompose-proposition
  backward_loops_triggered bool
  // 0–1: rough proxy for proof incompleteness via sorry usage; null if no proofs
  sorry_ratio float?
  // Terminal signal from measure-entailment: shared / (shared + gap + contradiction)
  adherence_rate float?
  // Counterfactual removal rate: were negated premises actually removed?
  counterfactual_removal_rate float?
  // Pattern 1 (trivial OWA satisfaction) suspect count from measure-entailment.
  // Descriptive claims with shared verdict and absent provenance — the Lean existence
  // proof may have been satisfied by the legacy system without requiring new code.
  // Propagated from EntailmentMeasurement.pattern1_trivial_owa_count.
  // null if Format 1 (adherence/4) was not used; 0 = no suspects (good); > 0 = review.
  trivial_owa_suspect_count int?
}

class BehavioralSummary {
  pipeline string  // always "treatment"
  ticket string
  extracted_at string
  decompose_proposition ClaimClassification?
  model_obligations ObligationModel?
  prove_invariants InvariantProofs?
  instantiate_properties TestCategoryDistribution?
  realize_specification ImplementationBriefings?
  // Terminal stage: measures adherence of implemented code against hypothesis.pl
  measure_entailment EntailmentMeasurement?
  health BehavioralHealth
}

// ============================================================
// BAML function stubs (not invoked; satisfy tooling requirements)
// These reference ClaudeSubprocess but are never called at runtime.
// ============================================================

function ParseGradingResult(raw_json: string) -> GradingResult {
  client ClaudeSubprocess
  prompt #"
    Parse this grading result JSON into the structured format:
    {{ raw_json }}
    {{ ctx.output_format }}
  "#
}

function ParseJudgeResult(raw_json: string) -> JudgeResult {
  client ClaudeSubprocess
  prompt #"
    Parse this judge result JSON into the structured format:
    {{ raw_json }}
    {{ ctx.output_format }}
  "#
}
