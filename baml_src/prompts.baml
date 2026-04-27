// Artemis benchmark harness — prompt reference templates.
//
// These are reference templates for prompt construction in ClaudeRunner.
// They document the intended prompt shape for each step; actual prompt
// strings are assembled in src/pipelines/ and passed via `claude -p`.
//
// BAML functions here are stubs — they satisfy tooling requirements
// but are NEVER called at runtime. All LLM calls go through claude CLI subprocess.

// ============================================================
// Treatment pipeline prompts (V3.5 protocol, 9 steps)
// Steps: decompose-proposition → model-obligations → prove-invariants →
//        instantiate-properties → realize-specification → measure-entailment →
//        complete → enhance → review
//
// measure-entailment (step 6) runs after realize-specification and before the
// polish passes. It is NOT a grading pass — grading fires after realize-specification
// (pass 1), complete (pass 2), enhance (pass 3), and review (pass 4).
// ============================================================

function TreatmentDecomposeProposition(
  ticket_md: string
) -> string {
  client ClaudeSubprocess
  prompt #"
    /decompose-proposition

    Ticket:
    {{ ticket_md }}

    The following files are staged in thoughts/ (read them from disk via tools):
      - thoughts/existing-world.pl          — Prolog KB of the existing system
      - thoughts/ticket-impact_facts.pl     — per-ticket impact facts (file_impact, method_change, etc.)

    Use these files as the knowledge base for decomposition.
    Apply the counterfactual lens: what in the existing world must become false,
    and what new facts must become true, for this ticket to be implemented?

    For each claim, label it as:
    - descriptive: true of the existing world
    - counterfactual: negated premise (something that must become false)
    - prescriptive: obligation (something that must become true)

    Tag every negated premise with negation_provenance: absent | contradicts.

    Output to thoughts/decompose-proposition.md and thoughts/hypothesis.pl
  "#
}

function TreatmentModelObligations(
  decompose_result: string
) -> string {
  client ClaudeSubprocess
  prompt #"
    /model-obligations

    Decomposition result (from decompose-proposition):
    {{ decompose_result }}

    The following files are staged in thoughts/ — read them from disk:
      - thoughts/existing-world.pl  — Prolog KB of the existing system (base for target-world)
      - thoughts/hypothesis.pl      — machine-readable claim_label/2 and negation_provenance/2 facts
                                      from decompose-proposition; use these to identify which facts
                                      are counterfactual (must be removed) and which are prescriptive
                                      (must be asserted)

    Construct target-world.pl by:
    1. Reading thoughts/existing-world.pl as the base
    2. Removing all facts whose identifiers appear as counterfactual in hypothesis.pl
       (claim_label(Id, counterfactual)) — these are the negated premises that must become false
    3. Asserting all prescriptive obligations from hypothesis.pl
       (claim_label(Id, prescriptive)) as Prolog facts
    4. Propagating negation_provenance/2 tags from hypothesis.pl onto any removed/asserted facts
       so the provenance chain (absent | contradicts) is preserved in target-world.pl

    Output target-world.pl to thoughts/target-world.pl
    Output obligations summary to thoughts/model-obligations.md
  "#
}

function TreatmentProveInvariants() -> string {
  client ClaudeSubprocess
  prompt #"
    /prove-invariants

    The following files are in thoughts/ — read them from disk:
      - thoughts/target-world.pl         — the target world after counterfactual removals
      - thoughts/hypothesis.pl           — hypothesis claims with epistemic labels
      - thoughts/ticket-impact_facts.pl  — per-ticket impact facts for context

    For each negated premise (counterfactual claim in hypothesis.pl), emit a necessity lemma:
    "If <premise> holds, then <ticket goal> cannot be achieved."

    Every theorem must carry a provenance(absent | contradicts) docstring block.
    Record provenance annotations as provenance_annotation/3 facts in thoughts/lean_proof_results.pl.

    Output proof results to thoughts/proof_results.md
  "#
}

function TreatmentInstantiateProperties(
  proof_results: string,
  test_rubric: string
) -> string {
  client ClaudeSubprocess
  prompt #"
    /instantiate-properties

    Proof results:
    {{ proof_results }}

    The following files are in thoughts/ — read from disk as needed:
      - thoughts/target-world.pl   — target world (counterfactuals removed, obligations asserted)
      - thoughts/hypothesis.pl     — hypothesis claims with epistemic labels and negation_provenance

    Test quality rubric:
    {{ test_rubric }}

    For each necessity lemma, emit a skipped test that:
    - Instantiates the new artifact (not the old one)
    - Asserts the behavioral contract
    - Carries test_category(projection | behavioral_claim) annotation
    - For each removed counterfactual fact: emits a removal projection test
    - For facts marked NECESSARY: emits a reintroduction test
    - Projection tests carry: sampled_from, fixture_set, unsampled_domain annotations

    Output test files to the project test directory.
    Output property list to thoughts/instantiate-properties.md
  "#
}

function TreatmentRealizeSpecification(
  instantiated_properties: string,
  proof_results: string,
  ticket_md: string
) -> string {
  client ClaudeSubprocess
  prompt #"
    /realize-specification

    Instantiated properties:
    {{ instantiated_properties }}

    Proof results:
    {{ proof_results }}

    Ticket:
    {{ ticket_md }}

    Un-skip and implement one test at a time. Route each test by (test_category, claim_label):
    - counterfactual projection → removal briefing (delete/replace source)
    - descriptive/prescriptive projection → addition briefing (write new code)
    - behavioral_claim → engineering-judgment briefing (no upstream proof)

    Record every pass in thoughts/implementation_log.md.
    Do not weaken tests. Do not touch thoughts/ beyond skip toggles and the log.
    On persistent failure: write thoughts/implementation_blocked.md and loop back.
    Build must pass. All property tests must pass.
    Commit changes.
  "#
}

function TreatmentMeasureEntailment(
  hypothesis_pl: string,
  implementation_log: string
) -> string {
  client ClaudeSubprocess
  prompt #"
    /measure-entailment

    Prime resource (hypothesis to measure adherence against):
    thoughts/hypothesis.pl

    Hypothesis content (claim_label/2 and negation_provenance/2 facts):
    {{ hypothesis_pl }}

    Target world is available at thoughts/target-world.pl — read from disk if needed for context.

    Implementation log:
    {{ implementation_log }}

    Extract claims from the implemented codebase as Prolog facts.
    Score adherence against hypothesis.pl:
    - shared: claims present in both hypothesis and implementation
    - gap: claims in hypothesis absent from implementation
    - contradiction: claims that contradict the hypothesis
    - extension: new claims in the implementation not in hypothesis

    For each claim, record:
    - claim_label (descriptive | counterfactual | prescriptive) — inherited from hypothesis
    - negation_provenance (absent | contradicts) — inherited from hypothesis where applicable
    - adherence_verdict (shared | gap | contradiction | extension)

    Output:
    - thoughts/adherence_facts.pl — per-claim Prolog facts: adherence(ClaimId, Label, Provenance, Verdict).
    - thoughts/adherence_report.md — per-label / per-provenance breakdown with counts
  "#
}

// ============================================================
// Shared polish prompts (complete / enhance / review)
// Used identically by both treatment and control.
// ============================================================

function SharedComplete(ticket_md: string, impacted_files: string) -> string {
  client ClaudeSubprocess
  prompt #"
    Complete the implementation for this ticket. Ensure:
    - Build passes (dotnet build)
    - All tests pass (dotnet test)
    - No obvious gaps in the implementation

    Ticket: {{ ticket_md }}
    Impacted files: {{ impacted_files }}

    Commit any remaining changes.
  "#
}

function SharedEnhance(ticket_md: string, impacted_files: string) -> string {
  client ClaudeSubprocess
  prompt #"
    Enhance the implementation: improve edge-case handling, error messages,
    and test coverage. Do not change behavior that is already tested.

    Ticket: {{ ticket_md }}
    Impacted files: {{ impacted_files }}

    Commit any changes.
  "#
}

function SharedReview(ticket_md: string) -> string {
  client ClaudeSubprocess
  prompt #"
    Review the implementation against the ticket requirements.
    Fix any remaining gaps. Build and tests must pass.
    Do not introduce new functionality not in scope.

    Ticket: {{ ticket_md }}

    Commit any fixes.
  "#
}

// ============================================================
// Control pipeline prompts (5 steps)
// Steps: plan → implement → complete → enhance → review
// Control uses --disable-slash-commands flag.
// ============================================================

function ControlPlan(ticket_md: string, impacted_files: string, domain_context: string) -> string {
  client ClaudeSubprocess
  prompt #"
    You are implementing a code change for the following ticket.
    Produce a detailed TDD implementation plan. List:
    1. Files to create or modify
    2. Tests to write first (with expected behavior)
    3. Implementation steps in order
    4. Any risks or dependencies

    Ticket: {{ ticket_md }}
    Impacted files: {{ impacted_files }}
    Domain context: {{ domain_context }}

    Output to thoughts/plan.md
  "#
}

function ControlImplement(plan: string, ticket_md: string) -> string {
  client ClaudeSubprocess
  prompt #"
    Follow this plan to implement the ticket. Write tests first, then implementation.
    Build must pass. All tests must pass. Commit changes.

    Plan: {{ plan }}
    Ticket: {{ ticket_md }}
  "#
}

// ============================================================
// Grader prompt
// ============================================================

function GraderPrompt(
  assertions: string,
  worktree_diff: string,
  build_log: string,
  test_log: string
) -> GradingResult {
  client ClaudeSubprocess
  prompt #"
    You are a blind grader. Score each assertion pass/fail based on the code evidence.
    Do NOT consider test quality — only whether the code satisfies each assertion.

    Assertions:
    {{ assertions }}

    Worktree diff:
    {{ worktree_diff }}

    Build log:
    {{ build_log }}

    Test log:
    {{ test_log }}

    For each assertion: provide pass/fail and file:line evidence.
    Score scope_adherence 0–5 (5 = perfectly scoped, 0 = wildly overscoped).

    {{ ctx.output_format }}
  "#
}

// ============================================================
// Judge prompt
// ============================================================

function JudgePrompt(stripped_tests: string, test_rubric: string) -> JudgeResult {
  client ClaudeSubprocess
  prompt #"
    You are a blind judge scoring test quality. You have NO access to:
    - The implementation code
    - The grader output
    - Worktree paths or method identifiers

    Score on five dimensions (weights in parentheses):
    - property_coverage (30): Do tests cover the right behavioral properties?
    - discriminating_power (25): Would these tests catch a wrong implementation?
    - completeness (20): Are edge cases and error paths covered?
    - clarity (15): Are tests readable and well-organized?
    - independence (10): Are tests independent of each other?

    Test rubric:
    {{ test_rubric }}

    Tests to evaluate (stripped of all identifiers):
    {{ stripped_tests }}

    {{ ctx.output_format }}
  "#
}
