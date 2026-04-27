% ============================================================
% Domain: Benchmark Harness — logic-focused vs. vanilla pipelines
% Source: src/pipelines/treatment.ts, src/pipelines/control.ts,
%         src/runners/grader.ts, src/runners/judge.ts,
%         src/behavioral.ts, src/scoring.ts, src/config.ts
% Updated: 2026-04-25 — V3.25 behavioral_field/C40a correction (pattern1_trivial_owa_count)
%
% V3.25 changes from V3.24:
%   - Section 31: added missing behavioral_field declaration for
%     EntailmentMeasurement.pattern1_trivial_owa_count (integer_or_null).
%
%     The V3.24 changelog stated that "these fields were already tracked in the KB
%     (behavioral_field/3, ...)" — this was incorrect. Only trivial_owa_suspect_count
%     (the BehavioralHealth propagated field) was declared in Section 31.
%     pattern1_trivial_owa_count (the EntailmentMeasurement source field) was absent.
%
%     The two fields are distinct:
%       EntailmentMeasurement.pattern1_trivial_owa_count — raw count from adherence/4
%         Format 1 parsing; null if Format 1 not used; 0 = no suspects found.
%       BehavioralHealth.trivial_owa_suspect_count — propagated from above;
%         identical value; null if Format 1 not available.
%
%     Both exist in TypeScript (behavioral.ts) and BAML (schemas.baml) since V3.21.
%     The KB model in Section 31 was missing pattern1_trivial_owa_count.
%
%   - Constraint C40a corrected: the constraint body now checks for
%     behavioral_field('measure-entailment', pattern1_trivial_owa_count, _)
%     as the comment always said it should. C40b unchanged.
%
%     The V3.24 C40a body incorrectly checked trivial_owa_suspect_count
%     (the same field C40b checks via health_signal/3). C40a and C40b were
%     therefore redundant rather than checking the two distinct V3.21 fields.
%
%   - No TypeScript source changes. No BAML schema changes. No behavior change.
%     This is a KB-only documentation correction.
%
% V3.24 changes from V3.23:
%   - baml_src/schemas.baml synced to V3.21+ TypeScript behavioral types.
%
%     Two fields were missing from the BAML schemas after V3.21 added Pattern 1
%     (trivial OWA satisfaction) detection to behavioral.ts and BehavioralHealth:
%
%     1. EntailmentMeasurement.pattern1_trivial_owa_count (int?) — V3.21 addition.
%        Counts descriptive+absent+shared triples: the Pattern 1 signature where
%        the Lean existence proof was trivially satisfied by the legacy system.
%        Only populated from Format 1 (adherence/4 Prolog facts); null otherwise.
%        Now declared in the BAML EntailmentMeasurement class.
%
%     2. BehavioralHealth.trivial_owa_suspect_count (int?) — V3.21 addition.
%        Propagated from EntailmentMeasurement.pattern1_trivial_owa_count.
%        0 = no Pattern 1 suspects (good); > 0 = flag for human review;
%        null if Format 1 adherence/4 was not available.
%        Now declared in the BAML BehavioralHealth class.
%
%     These fields were already tracked in the KB (behavioral_field/3, health_signal/3,
%     behavioral_claim_extraction_policy/3, trivial_owa_suspect_predicate/4, C37) and
%     fully implemented in the TypeScript sources since V3.21. The BAML schemas are
%     documentation artifacts — their lag did not affect runtime behavior (the harness
%     uses direct JSON.parse, not BAML codegen for response parsing). The sync closes
%     the documentation gap so that BAML-generated TypeScript types, if used by tooling,
%     match the actual runtime types.
%
%   - No TypeScript source changes. No new constraints. No behavior change.
%   - Constraint C40 added: BAML behavioral types must declare trivial_owa fields.
%     Prevents future drift between BAML schemas and V3.21+ behavioral type additions.
%
% V3.23 changes from V3.22:
%   - src/config.ts: ArtemisConfig gains optional field priorWaveTreatmentTargetWorld.
%     When present, `artemis reset` stages this file as thoughts/existing-world.pl in
%     the treatment worktree instead of the static prologKb content.
%
%     Motivation (cwa-owa-tension.md, Pattern 3 — KB staleness):
%       After a wave's treatment pipeline runs, the existing-world.pl that served as
%       the base KB is stale with respect to the implementation. The pipeline produced
%       target-world.pl (counterfactuals applied, prescriptive obligations asserted)
%       which represents the target state the implementation was supposed to achieve.
%       In subsequent waves, decompose-proposition should reason against this target
%       world, not the original pre-wave-1 world. Failing to forward the KB state means
%       wave 2+ pipelines open with a counterfactual landscape that doesn't reflect
%       what wave 1 already removed and asserted.
%
%     Mechanism: priorWaveTreatmentTargetWorld is set in wave 2+ artemis JSON configs
%       to the absolute path of the previous wave's treatment worktree
%       thoughts/target-world.pl after that wave completes. On `artemis reset`:
%         1. If the file exists → copy it as existing-world.pl (KB continuity).
%         2. If missing → warn and fall back to static prologKb (safe default).
%       Only applies to the treatment worktree. Control has no Prolog KB.
%
%     verify.ts Check 11: new pre-flight check warns when ticket != "2312" and
%       priorWaveTreatmentTargetWorld is absent (Pattern 3 configuration gap).
%       FAIL if priorWaveTreatmentTargetWorld is set but the file doesn't exist.
%
%   - Section 20: config_optional(prior_wave_treatment_target_world, fallback_to(prolog_kb))
%     added. Absence is meaningful (wave 1); presence overrides prologKb staging.
%
%   - Constraint C39 added: if priorWaveTreatmentTargetWorld is set as a config_optional,
%     its fallback_to/1 must name an existing required or optional config key. This
%     structural constraint prevents typos in the fallback declaration from silently
%     breaking the KB staging logic.
%
%   - cli_subcommand(verify, ...) description updated: "10 checks" (was "17 checks" which
%     referred to the number of individual check assertions, not top-level check groups;
%     updated to the canonical count of 10 top-level checks including the new KB continuity
%     check).
%
% V3.22 changes from V3.21:
%   - src/commands/behavioral.ts (new): `artemis behavioral` diagnostic command.
%
%     Addresses the gap identified in mind-map/TODAY.md (2026-04-24):
%       "Full stream-json transcripts are already archived — the extraction and
%        analysis layer needs work."
%
%     The command re-runs all six per-step behavioral extractors against existing
%     archived transcripts and worktree artifacts, then reports:
%
%     1. Artifact inventory: which thoughts/ files exist, their sizes, and whether
%        they are empty. Missing artifacts are the primary cause of null health signals.
%
%     2. Transcript inventory: which step-NN-*.stream.jsonl files were archived
%        for the treatment pipeline, with byte sizes and line counts.
%
%     3. Per-step extraction diagnostics: for each of the six treatment steps,
%        - which extraction path was used (structured vs. prose fallback), and why
%        - exact counts extracted (counterfactual claims, verdicts, projection tests, etc.)
%        - warning flags for pathological values (CFA=0, unprovenanced proofs, etc.)
%
%     4. Health signal summary: all nine BehavioralHealth fields with their values,
%        warning flags, and a plain-language nullability explanation for any null.
%
%     5. Overall summary: null count, status-quo-bias detection, and a readiness verdict.
%
%     6. Verbose mode (--verbose): dumps the full BehavioralSummary as JSON.
%
%     Unlike `artemis grade` (which spawns new Claude subprocesses for grading/judging),
%     `artemis behavioral` is pure TypeScript — it reads and parses existing files,
%     runs no LLM calls, and modifies nothing. Exit 0 always.
%
%     Extraction path detection:
%       decompose-proposition: hypothesis.pl present/non-empty → PATH 1 (structured)
%                              hypothesis.pl absent/empty      → PATH 2 (prose fallback)
%       model-obligations:     model_results.pl present        → PATH 1 (structured)
%                              model_results.pl absent         → PATH 2 (prose fallback)
%       realize-specification: implementation_log.md with [TYPE] entries → PATH 1
%                              no structured entries or absent → PATH 2
%       measure-entailment:    adherence/4 facts in adherence_facts.pl → FORMAT 1
%                              asserts/2 facts in adherence_facts.pl  → FORMAT 2
%                              neither (or absent)                      → PATH 3 (prose)
%
%     Pattern-specific warnings:
%       CFA=false: "STATUS-QUO BIAS DETECTED" with root cause guidance
%       provenance_annotation_coverage < 1.0: unannotated proofs (rule C1 violation)
%       fragile_negations_in_proof=true: absent-provenance proofs (KB-completeness risk)
%       projection_test_ratio < 0.5: most tests are behavioral_claim (ungrounded)
%       adherence_rate < 0.7: more than 30% of hypothesis claims unimplemented
%       trivial_owa_suspect_count > 0: Pattern 1 flag for human review
%
%   - Section 29: cli_subcommand(behavioral, ...) added.
%   - Constraint C38 added: behavioral subcommand must be declared as a cli_subcommand
%     in Section 29. Documents the command at the KB level for consistency.
%
% V3.21 changes from V3.20:
%   - behavioral.ts EntailmentMeasurement: new field pattern1_trivial_owa_count.
%     Counts descriptive claims with shared verdict and absent provenance
%     (detected from Format 1 adherence/4 facts only — null if Format 1 was
%     not available; 0 = no suspects; > 0 = Pattern 1 flag for human review).
%
%   - behavioral.ts BehavioralHealth: new field trivial_owa_suspect_count
%     (propagated from EntailmentMeasurement.pattern1_trivial_owa_count).
%
%   - report.ts CFA trend table: new "P1 OWA" column showing trivial_owa_suspect_count.
%     Per-pass detail table: new row "Pattern 1 (trivial OWA) suspects".
%
%   - Section 36 (new): documents the Pattern 1 detection fact:
%     trivial_owa_suspect_predicate/4 — (label, provenance, verdict, explanation)
%
%   - health_signal(trivial_owa_suspect_count, ...) added to Section 31.
%
%   - behavioral_claim_extraction_policy('measure-entailment', trivial_owa, structured_only)
%     added to Section 31a. Pattern 1 detection is format-1-only (structured);
%     prose fallback (Format 3) cannot provide the full label+provenance+verdict triple
%     needed to detect Pattern 1 without false positives.
%
%   - Constraint C37 added: trivial_owa_suspect_count health signal must be
%     grounded in measure-entailment and use structured_only extraction policy.
%     Rationale: prose fallback for Pattern 1 would produce false positives
%     (any mention of "descriptive" + "shared" in a prose table could match).
%     C37 enforces the same discipline as C30 does for CFA detection.
%
% V3.20 changes from V3.19:
%   - behavioral.ts extractModelObligations: rewritten to use a two-path structured
%     extraction strategy, mirroring the approach in extractDecomposeProposition (V3.14).
%
%     The previous implementation used prose heuristics to count facts_removed and
%     obligations_asserted (matching words like "removed?", "retracted?", "assert",
%     "obligation"). These patterns produced highly unreliable counts because:
%       (a) The full corpus included target-world.pl and existing-world.pl — large
%           Prolog KBs where these words appear in predicate names and comments,
%           producing false-positive inflation.
%       (b) "assert", "obligation", "remove" are common English words that appear
%           in prose reasoning about any subject, not just fact count reporting.
%       (c) The verdict/2 pattern was searched in the full corpus (including
%           target-world.pl), which could match incidentally named predicates.
%
%     New two-path strategy:
%
%     Path 1 — Structured (model_results.pl present):
%       verdict/2 facts from model_results.pl only (noise-free).
%       facts_removed / obligations_asserted: prefer removed_fact/1 and
%       obligation_asserted/1 Prolog facts from model_results.pl, then
%       derive from hypothesis.pl claim_label/2 counts (counterfactual count =
%       facts_removed, prescriptive count = obligations_asserted). This is
%       structurally correct: model-obligations removes every counterfactual
%       claim and asserts every prescriptive obligation from hypothesis.pl.
%       Supplement from model-obligations.md "Removed N facts" / "Asserted N
%       obligations" sentences if Prolog sources give zero.
%
%     Path 2 — Prose fallback (model_results.pl absent):
%       Searches only assistant text and model-obligations.md.
%       Explicitly excludes target-world.pl and existing-world.pl.
%       Uses structured verdict/2 patterns (not bare keywords).
%       Uses numeric prose patterns ("Removed N facts") not generic word matching.
%       Falls back to hypothesis.pl claim_label/2 counts for removed/asserted.
%
%   - behavioral.ts extractRealizeSpecification: rewritten to use a two-path
%     structured extraction strategy.
%
%     The previous implementation used prose heuristics matching phrases like
%     "removal briefing", "self.heal", "build failed.*retry". These were unreliable
%     because:
%       (a) "removal" and "addition" appear in many implementation contexts unrelated
%           to briefing type routing in realize-specification.
%       (b) Self-heal detection from prose ("self.heal") misses retries that
%           manifest as repeated build/test invocations in the transcript.
%
%     New two-path strategy:
%
%     Path 1 — Structured (implementation_log.md with structured entries):
%       Counts [REMOVAL], [ADDITION], [ENGINEERING-JUDGMENT] annotation patterns
%       in implementation_log.md. These are the canonical log entry format that
%       realize-specification is instructed to write.
%       Self-heal: counts FAIL→PASS transitions in the log (min(fails, passes)).
%       Backward channels: file existence of implementation_blocked.md (authoritative
%       signal — the skill writes this file only when looping back).
%
%     Path 2 — Prose fallback (no structured log entries):
%       Stricter multi-word patterns (requires "briefing" adjacent to type word).
%       Self-heal: counts repeated build/test tool invocations in transcript
%       (>1 build invocation = self-heal attempts = buildInvocations - 1).
%       Backward channels: still detected from implementation_blocked.md existence.
%
%   - Section 35 (new): model_obligations_extraction_policy/3 and
%     realize_spec_extraction_policy/3 facts documenting the two-path strategies.
%   - Constraint C35 added: model-obligations extraction must use structured
%     model_results.pl path when available (not prose-only).
%   - Constraint C36 added: realize-specification backward channel detection must
%     be grounded in implementation_blocked.md (file existence), not prose keywords.
%
% V3.19 changes from V3.18:
%   - ArtemisConfig gains two optional fields: treatmentResetCommit and
%     controlResetCommit. When present, `artemis reset` resets each worktree
%     to the specified commit instead of baseCommit.
%
%   - Motivation: the wave dependency chain (2312 → 2313 → 2314 → 1115) requires
%     each wave's worktrees to start from the previous wave's completed implementation.
%     Without this, `artemis reset --config artemis-2313.json` would reset the 2313
%     worktrees to cc6eb504c (pre-wave-1), wiping out the 2312 implementation that
%     2313 depends on.
%
%   - Design: treatmentResetCommit and controlResetCommit are the HEAD commits of
%     the previous wave's treatment and control pipelines respectively. They are
%     set in the per-ticket config files AFTER the previous wave completes:
%
%       Wave 1 (2312): both absent — resets to baseCommit (cc6eb504c). Correct: no
%                      dependency on a prior wave.
%       Wave 2 (2313): set after wave 1 run completes:
%                      treatmentResetCommit = HEAD of 2312 treatment worktree
%                      controlResetCommit   = HEAD of 2312 control worktree
%       Wave 3 (2314): set after wave 2 run completes, pointing to 2313 HEADs.
%       Wave 4 (1115): set after wave 3 run completes, pointing to 2314 HEADs.
%
%   - baseCommit (cc6eb504c) is unchanged. It is the scoring diff baseline for
%     ALL four waves — the grader always diffs baseCommit..HEAD to see the total
%     changes from the original codebase, not just the incremental wave changes.
%
%   - Section 20 (config_key): treatmentResetCommit and controlResetCommit added
%     as optional config keys (no default — absence is meaningful: fall back to
%     baseCommit). Section 24 (reset_step) updated to reflect the new behavior.
%
%   - Constraint C34 added: if treatmentResetCommit is set, it must not equal
%     baseCommit (that would be a no-op and is almost certainly a config error).
%     Same for controlResetCommit.
%
% V3.18 changes from V3.17:
%   - Per-ticket config files created at bench/ level:
%       artemis.json       — ticket 2312 (wave 1, default, auto-discovered by findConfig)
%       artemis-2313.json  — ticket 2313 (wave 2, HTML-to-PDF + Azure blob storage)
%       artemis-2314.json  — ticket 2314 (wave 3, PDF download endpoints)
%       artemis-1115.json  — ticket 1115 (wave 4, Hangfire job wiring)
%     All configs share the same factsKb (ticket-impact_facts.pl covers all four
%     tickets), prologKb, benchmarkFacts, testRubric, buildCommand, testCommand,
%     baseCommit (cc6eb504c), model, effort, resultsDir, and scoring constants.
%     Each config differs only in ticket (the .md path), controlWorktree, and
%     treatmentWorktree (which point to the per-ticket worktrees at wt/BE/{N} and
%     wt/BE/{N}-control).
%
%   - Rationale: the harness has always declared all four ticket IDs (Section 21)
%     but previously had no mechanism to run waves 2–4 — only artemis.json existed.
%     The wave dependency chain (2312 → 2313 → 2314 → 1115) means each ticket runs
%     in a clean worktree that already contains the previous ticket's implementation
%     (worktrees were branched from cc6eb504c before any changes). The separate
%     config files allow each ticket to be run, reset, and graded independently.
%
%   - Section 21 updated: worktree_configured_via/1 replaced by
%     ticket_config_file/2 facts (one per ticket), plus the naming convention
%     fact config_naming_convention/1. Constraint C33 added: every declared
%     ticket must have a ticket_config_file/2 entry.
%
% V3.17 changes from V3.16:
%   - src/runners/grader.ts: GraderOptions gains optional adherenceReportPath field.
%     When the file exists (treatment pipeline after measure-entailment step 6),
%     it is read and appended to the grader prompt as "Pattern-2-aware context".
%     The grader receives three anti-pattern flags derived from the adherence breakdown:
%
%       COEXISTENCE (Pattern 2): counterfactual claims with "gap" adherence verdict.
%         The old artifact was likely not removed — only added alongside (OWA coexistence
%         satisfies the Lean existence proof but does not fulfill the CWA removal obligation).
%         The grader is instructed to check that assertions requiring removal actually FAIL
%         rather than passing because the new artifact was added beside the old one.
%
%       MISSING_ARTIFACT: prescriptive claims with "gap" adherence verdict.
%         The new artifact was not constructed at all. Assertions requiring new behavior
%         should FAIL.
%
%       TRIVIAL_OWA (Pattern 1): descriptive claims with "shared" adherence verdict and
%         negation_provenance=absent in the adherence report. The Lean existence proof may
%         have been trivially satisfied by the legacy system (the new artifact was not
%         required because the old one already satisfied the OWA construction claim).
%
%     Motivation: cwa-owa-tension.md (Open Questions, Lean→TDD boundary) asks:
%       "Can the test classification feed back into the grader? A grader that reads
%       test_category could apply different failure semantics — projection failure as
%       implementation bug, behavioral_claim failure as contract failure — and weight
%       negation_provenance(absent) projections more cautiously."
%     V3.17 closes this gap at the grader level. The adherence_report.md produced by
%     measure-entailment already classifies all claims; feeding it to the grader makes
%     the pattern detection mechanical rather than requiring human review of the report.
%
%   - The adherence context is OPTIONAL and does NOT override diff evidence.
%     The grader is explicitly instructed to use it as anti-pattern context, not as
%     authoritative scoring evidence. A grader that finds no coexistence in the diff
%     should not score differently just because the adherence report flags a gap.
%
%   - Control pipeline: adherenceReportPath is always undefined (no formal reasoning,
%     no measure-entailment step, no adherence report). The grader prompt is unchanged
%     for control passes — this preserves experimental isolation.
%
%   - src/commands/run.ts: gradeAllPasses passes adherenceReportPath for treatment,
%     undefined for control.
%   - src/commands/grade.ts: commandGrade (standalone re-grading) does the same.
%
%   - Section 34 (new): grader_adherence_context/2 facts documenting the three
%     anti-pattern flags and their source adherence verdicts.
%   - Constraint C32 added: grader_adherence_context facts must reference known
%     adherence verdict atoms. This closes the KB-to-implementation drift:
%     if the adherence schema changes, C32 will fail until the KB is updated.
%
% V3.16 changes from V3.15:
%   - src/commands/verify.ts: Check 9 added — V3 logic-focused skills available.
%     The treatment pipeline invokes six V3 skill names as slash commands:
%       /decompose-proposition, /model-obligations, /prove-invariants,
%       /instantiate-properties, /realize-specification, /measure-entailment
%     The check searches for SKILL.md files in four locations (priority order):
%       1. Project-local:  <treatmentWorktree>/.claude/skills/<name>/SKILL.md
%       2. User global:    ~/.claude/skills/<name>/SKILL.md
%       3. Plugin cache:   ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills/<name>/SKILL.md
%          (scans all marketplace/plugin/version directories for the latest)
%       4. Plugin marketplace: ~/.claude/plugins/marketplaces/*/plugins/*/skills/<name>/SKILL.md
%     If any skill is missing from all locations, the check FAILS (not warns).
%     Motivation: a missing V3 skill causes silent failure — the treatment step
%     runs but produces no logic-focused output, replicating the status-quo-bias
%     failure mode from Runs 1–4. This is worse than a loud failure because the
%     grader would score it as if logic-focused reasoning had been attempted.
%   - Section 29: verify check count updated (8 → 9 checks, 15 → 16 total outputs).
%     The V3.15 header said "Exit 0 if all 15 checks pass" — now 16.
%   - Section 33 (new): required_v3_skill/1 facts for the six skills.
%   - Constraint C31 added: every required_v3_skill must be declared as a
%     step_prompt_fn for the treatment pipeline. This verifies KB consistency:
%     if a skill is declared required in Section 33 but not referenced in Section 9
%     as a treatment step prompt, the KB is internally inconsistent.
%
% V3.15 changes from V3.14:
%   - src/commands/verify.ts added: pre-flight check subcommand.
%     Validates all preconditions before investing in a full pipeline run:
%       (1) claude CLI in PATH                — LLM calls will work
%       (2) swipl in PATH                     — KB constraint validation works
%       (3) harness_facts.pl KB constraints   — swipl -l harness_facts.pl -g halt
%                                               runs all C1–C30 constraints at load time
%       (4) treatment worktree exists         — baseCommit reachable
%       (5) control worktree exists           — baseCommit reachable
%       (6) input files exist and non-empty   — ticket.md, benchmark-facts.pl, etc.
%       (7) assertion/4 facts present         — grader will have something to score
%       (8) build tool in PATH                — dotnet (or configurable binary)
%
%     Exit 0 if all 15 checks pass; exit 1 if any fail.
%     Outputs human-readable PASS/FAIL per check.
%
%     Motivation: Wave 1 results (Runs 1–4) were destroyed by a runaway session
%     before complete aggregation (benchmarks/README.md). A verify pass before
%     `artemis run` surfaces misconfiguration before wasting a multi-hour pipeline.
%
%   - Section 29: cli_subcommand(verify, ...) fact added. No constraint added
%     because verify has no ordering requirements — it can run at any time.
%
% V3.14 changes from V3.13:
%   - behavioral.ts extractDecomposeProposition: claim_label counting is now
%     structured-only (no bare keyword matching).
%
%     Previous extraction: regex matched EITHER claim_label(Id, counterfactual) Prolog
%     facts OR the bare word "counterfactual" anywhere in the corpus (transcript prose,
%     assistant reasoning text, decompose-proposition.md). This produced inflated counts:
%     a model that wrote "I will decompose the counterfactual claims..." in its reasoning
%     would register counterfactual > 0, making counterfactual_framing_active = true
%     even when NO claim_label/2 facts were emitted.
%
%     New extraction strategy (two paths, in order of reliability):
%
%     Path 1 — Structured (hypothesis.pl present):
%       Count claim_label/2 facts from hypothesis.pl only.
%       hypothesis.pl is the authoritative machine-readable output of
%       decompose-proposition. Ground Prolog facts are noise-free.
%       Bare keyword matches are suppressed entirely.
%
%     Path 2 — Prose fallback (hypothesis.pl absent):
%       Count claim_label/2 structural patterns in the full corpus
%       (transcript + markdown). Still structured-form only — bare keywords
%       like "counterfactual" are NOT matched.
%
%     negation_provenance/2 facts are always counted from structured Prolog syntax.
%     When hypothesis.pl exists, only hypothesis.pl is searched.
%     When absent, the full corpus is searched (negation_provenance/2 only appears
%     in Prolog output, not in prose, so this is noise-free regardless).
%
%   - Motivation: counterfactual_framing_active is the primary health signal for
%     detecting status-quo bias — the failure mode from Runs 1–4. In those runs,
%     the model used the old forward-hypothesize skill, which confirmed the existing
%     KB rather than identifying what must become false. The signal must accurately
%     distinguish "the skill produced claim_label(Id, counterfactual) facts" from
%     "the model mentioned the concept of counterfactuals in its prose." Only the
%     former is evidence of the V3 counterfactual framing behavior.
%
%   - The extractModelObligations, extractProveInvariants, and extractMeasureEntailment
%     extractors already use structured-form patterns for their primary signals.
%     This change brings extractDecomposeProposition into consistency.
%
%   - KB impact: behavioral_claim_extraction_policy/3 fact added below (Section 31a)
%     to formally declare the two-path strategy. C24 still holds: every health_signal
%     has at least one behavioral_field declared for its source step, and the field
%     declarations are unchanged. The extraction logic change does not affect KB structure.
%
%   - Constraint C30 added: verifies that the counterfactual health signal detection
%     is grounded in structured Prolog facts only (claim_label/2), not prose keywords.
%     This is a documentation constraint — it asserts the behavioral_claim_extraction_policy
%     for counterfactual facts must declare structured_only, not prose_keywords.
%
% V3.13 changes from V3.12:
%   - behavioral.ts extractMeasureEntailment now supports three output formats:
%
%     Format 1 (existing): adherence/4 Prolog facts:
%       adherence(ClaimId, Label, Provenance, Verdict).
%       This is the harness-instructed format (step 6 prompt).
%
%     Format 2 (new): asserts/2 Prolog facts — the measure-entailment skill's
%       natural output. The skill's adherence.pl module uses asserts(resource, claim)
%       internally. When the skill follows its own SKILL.md rather than the harness
%       prompt's explicit format instruction, adherence_facts.pl will contain:
%         asserts(hypothesis, claim_term).
%         asserts(implementation, claim_term).
%       Verdicts are computed by set comparison: shared = in both, gap = in hypothesis
%       not in impl, extension = in impl not in hypothesis. Contradiction count is
%       supplemented from adherence_report.md prose. Per-label breakdown is derived
%       by cross-referencing hypothesis.pl claim_label/2 and negation_provenance/2.
%
%     Format 3 (existing, enhanced): prose/table fallback from adherence_report.md.
%       Now also parses per-label Markdown table rows in the pipeline-terminal report:
%         | Label | Shared | Gap | Contradiction | Extension |
%         | descriptive | N | N | N | N |
%       This fills byLabel breakdown even when structured Prolog facts are absent.
%
%   - Motivation: the measure-entailment SKILL.md documents asserts/2 as its
%     canonical intermediate format; the step 6 harness prompt instructs adherence/4.
%     The model may follow either depending on whether skill SKILL.md or harness prompt
%     wins in context. Previously: only Format 1 was parsed; Format 2 produced zero
%     overall.total, triggering the prose fallback which only captured total counts
%     (no per-label breakdown). Result: the three terminal behavioral signals —
%     adherence_rate, counterfactual_removal_rate, and the by_label breakdown —
%     were silently zero for any run where the skill used asserts/2 format.
%
%   - New helpers added to behavioral.ts:
%       parseProseCount(text, labelPattern)  — extracts a count after a label prefix
%       buildClaimLabelMap(hypothesisPl)     — maps claim IDs to labels from hypothesis.pl
%       buildProvenanceMap(hypothesisPl)     — maps claim IDs to provenance values
%       resolveClaimLabel(claimTerm, map)    — fuzzy ID lookup for asserts/2 claims
%       resolveProvenance(claimTerm, map)    — fuzzy ID lookup for provenance
%       parseLabelTable(reportMd, byLabel)   — parses per-label Markdown table
%
%   - No KB structural changes. The behavioral_field declarations in Section 31
%     and the health_signal declarations remain unchanged. This is a parsing
%     robustness fix, not a schema change.
%
%   - Constraint C29 added (below): verifies that the three canonical output
%     artifact paths for measure-entailment are all declared as artifact/4 outputs
%     and that behavioral.ts explicitly handles them: adherence_facts.pl (structured
%     Prolog facts, Format 1 or Format 2) and adherence_report.md (prose/table
%     fallback, Format 3). Both are required for robust extraction.
%
% V3.12 changes from V3.11:
%   - Section 12: meta_json_field facts updated to include transcript-level metrics
%     that are extracted from each step's stream-json transcript by ClaudeRunner.
%     Previously the KB only declared token_input, token_output, duration_ms,
%     exit_code, diff_stat, and head_commit (9 fields). The implemented
%     TranscriptMetrics interface (src/runners/claude-runner.ts) and the BAML
%     StepMeta class (baml_src/schemas.baml) have always included 6 additional
%     fields: token_cache_created, token_cache_read, tool_calls, tool_breakdown,
%     tool_errors, assistant_turns. These were silently absent from the KB,
%     making Section 12 structurally inconsistent with the actual pass snapshot
%     schema and the report.ts appendTranscriptMetricsTable output.
%   - Section 28: new transcript_metrics_field/2 facts added as a subtype of
%     metrics_field, explicitly declaring all fields from TranscriptMetrics.
%     The original metrics_field/2 facts covered only the result-event token
%     counts; the new predicate covers the full set including per-turn cache
%     tokens, tool activity, and conversation shape. The distinction matters:
%     token_input/output come from the "result" event (authoritative totals);
%     token_cache_created/read come from per-turn assistant "usage" objects.
%   - Constraint C28 added: verifies that the canonical transcript metric fields
%     declared in transcript_metrics_field/2 are a superset of the original
%     metrics_field/2 facts (i.e. the old fields remain declared), and that
%     every transcript_metrics_field is also declared as a meta_json_field.
%     This closes the KB-to-implementation drift: if ClaudeRunner adds a new
%     metric field in the future, C28 will fail until the KB is updated.
%
% V3.11 changes from V3.10:
%   - model-obligations step (treatment step 2) now receives hypothesis.pl as disk_ref.
%     Previously the step only received decompose-proposition.md (prose) and existing-world.pl.
%     hypothesis.pl carries the machine-readable claim_label/2 and negation_provenance/2
%     Prolog facts produced by decompose-proposition. These are the authoritative structured
%     input for identifying which facts to remove (counterfactual) and which to assert
%     (prescriptive) when constructing target-world.pl.
%
%     Without hypothesis.pl, model-obligations had to re-derive structure from prose — which
%     is error-prone and breaks the typed artifact contract (negation_provenance tags would
%     not reliably propagate into target-world.pl). This closes a latent inconsistency in
%     the provenance chain: decompose-proposition → hypothesis.pl → model-obligations →
%     target-world.pl. The negation_provenance/2 annotations must be visible to
%     model-obligations as machine-readable Prolog facts, not only as prose.
%
%     The model-obligations prompt is updated to:
%       (a) reference thoughts/hypothesis.pl as disk_ref alongside existing-world.pl,
%       (b) instruct the skill to use claim_label/2 and negation_provenance/2 from
%           hypothesis.pl to drive fact removal and assertion, and
%       (c) explicitly require propagation of negation_provenance/2 tags onto
%           removed/asserted facts in target-world.pl.
%
%   - artifact/4 updated: hypothesis.pl added as input for model-obligations.
%     It was previously missing from the dependency graph even though it is the
%     primary structured output of decompose-proposition and the primary structured
%     input for model-obligations's removal/assertion logic.
%   - prompt_context_policy updated: hypothesis.pl added as disk_ref for model-obligations.
%   - Constraint C27 added: hypothesis.pl must be declared as both an artifact/4 input
%     for model-obligations AND a prompt_context_policy disk_ref for model-obligations.
%     This enforces that the provenance chain from decompose-proposition into
%     target-world.pl is mediated by the machine-readable hypothesis.pl artifact,
%     not re-derived from prose. C27 also verifies the new policy entry passes C22.
%
% V3.10 changes from V3.9:
%   - Constraint C25 added: experimental integrity guard — the control pipeline's
%     staged_input entries must not include any Prolog KB files (existing-world.pl,
%     ticket-impact_facts.pl).  The benchmark comparison is only valid if the variable
%     is the reasoning process, not information access.  If control received the Prolog
%     KB, both pipelines would have equivalent formal context and the experiment would
%     be contaminated.  C25 verifies that no staged_input(control, F, _) fact exists
%     where F is a .pl file.
%   - Constraint C26 added: grading-pass/abstention-gate alignment — the first grading
%     pass (passIndex = 1) must fire at or after the abstention gate step for each
%     pipeline.  Specifically: pass_after_step(P, AbstentionStep, 1) must hold for
%     both pipelines.  Misalignment would mean the first grader sees code that has not
%     yet reached the abstention gate, producing a misleading pass-1 score.
%   - Duplicate SECTION 32 label fixed: C19–C21 were incorrectly labeled as
%     "SECTION 32 — Constraints" when Section 32 was already used for Typed Artifact
%     Enforcement Rules.  The constraint block is now labeled as part of Section 30
%     (constraints), consistent with C23/C24 which were already in Section 30.
%
% V3.9 changes from V3.8:
%   - Constraint C23 added: verifies the counterfactual_framing_active health signal
%     grounding chain is complete and internally consistent.
%     The mind-map (benchmarks/README.md) identifies status-quo-bias (CFA = false) as
%     the primary failure mode from Runs 1–4, and counterfactual_framing_required/2
%     declares CFA must be true for the treatment pipeline.  C23 verifies:
%       (a) counterfactual_framing_active is declared as a health_signal,
%       (b) its source step is decompose-proposition,
%       (c) decompose-proposition has behavioral_field entries for counterfactual,
%           negation_provenance_absent, and negation_provenance_contradicts,
%       (d) counterfactual_framing_required(treatment, true) is declared.
%     If any link breaks, the benchmark cannot detect the CFA failure mode it was
%     built to expose — a silent correctness regression in the evaluation pipeline.
%   - Constraint C24 added: every health_signal must have at least one behavioral_field
%     declared for its source step.  A health signal derivable from a step with no
%     behavioral_field declarations is unobservable — behavioral.ts cannot extract it.
%     This closes the gap between the health_signal vocabulary (declared intent) and
%     the behavioral_field vocabulary (observable output structure).
%
% V3.8 changes from V3.7:
%   - Section 11: hypothesis.pl added as input artifact for prove-invariants and
%     instantiate-properties. It was already declared in prompt_context_policy (Section 25a)
%     as disk_ref for both steps, but was absent from the authoritative artifact/4 facts.
%     This was a latent inconsistency: prompt_context_policy declared the usage but
%     artifact/4 (the structural dependency graph) did not, making the KB internally
%     contradictory at those two steps.
%   - Constraint C22 added: every prompt_context_policy input artifact must be declared
%     as an artifact/4 input or output for the same step. This prevents future drift
%     between the prompt context policy (Section 25a) and the artifact dependency graph
%     (Section 11). Note: prompt_context_policy covers only treatment steps that use
%     inline vs. disk_ref context; control steps are excluded.
%
% V3.7 changes from V3.6:
%   - Section 32 added: Typed Artifact Enforcement Rules.
%     Three epistemic boundary rules from mind-map/philosophy/cwa-owa-tension.md
%     are now first-class Prolog facts:
%       cwa_negation_neq_lean_proof
%       lean_universal_neq_test_verified
%       behavioral_claim_neq_proven_property
%     Declared as epistemic_enforcement_rule/3 with name, boundary, and semantics.
%     artifact_boundary/4 facts map each rule to the pipeline stage that enforces it
%     and the two artifact types crossing the boundary.
%     enforcement_mechanism/3 facts describe HOW each rule is enforced in the harness
%     (via provenance annotation, test_category label, behavioral_witness logging).
%   - Constraints C19–C21 added, verifying the KB is internally self-consistent
%     with respect to the three rules:
%       C19: every epistemic_enforcement_rule has at least one artifact_boundary fact
%       C20: every artifact_boundary enforcement_mechanism exists for the rule
%       C21: behavioral_claim and projection test categories are mutually exclusive
%            in the schema (no test_category that maps to both simultaneously)
%   - These facts close the open question in mind-map/philosophy/cwa-owa-tension.md:
%     "Can the three enforcement rules be expressed as Prolog facts and validated
%     by the KB, so the pipeline is self-enforcing at artifact boundaries rather
%     than at human-review boundaries?"
%     Answer: yes, at the KB declaration level; full runtime enforcement still
%     requires behavioral.ts extraction of provenance_annotation_coverage and
%     projection_test_ratio health signals.
%
% V3.6 changes from V3.5:
%   - Treatment pipeline prompts no longer inline large Prolog KB files.
%     Affected steps: decompose-proposition (1), model-obligations (2),
%     prove-invariants (3), instantiate-properties (4), measure-entailment (6).
%   - existing-world.pl (19K+ lines, ~200K tokens) was inlined in steps 1 and 2.
%     Now referenced by path: skills read from disk via swipl / Read tool.
%   - ticket-impact_facts.pl (1,474 lines) was inlined in steps 1 and 3.
%     Now referenced by path.
%   - target-world.pl (derived from existing-world, may be equally large) was
%     inlined in steps 3 and 4. Now referenced by path.
%   - hypothesis.pl (small generated artifact, ~50–200 lines) remains inlined
%     where semantically needed (steps 4, 6) to anchor skill context.
%   - proof_results.md and instantiate-properties.md (small generated artifacts)
%     remain inlined as they are the primary reasoning context for each step.
%   - Step 1 prompt now explicitly asks for output to BOTH
%     thoughts/decompose-proposition.md AND thoughts/hypothesis.pl.
%   - prompts.baml updated: function signatures trimmed to match (large Prolog
%     parameters removed; file-path references added to prompt bodies).
%   - Rationale: inlining 19K+ lines in a prompt exhausts context window before
%     the skill can reason. The skill reads KB from disk anyway (via swipl +
%     agent-of-questions sub-agent). Inlining was redundant and harmful.
%
% prompt_context_policy/3 facts added below to document the inline vs. disk policy.
%
% V3.5 changes from V3.4:
%   - Treatment pipeline expanded from 8 to 9 steps.
%     New step 6: measure-entailment (between realize-specification and complete).
%     Steps renumbered: complete=7, enhance=8, review=9.
%   - C3 constraint updated: treatment step count 8 → 9.
%   - step/3 facts updated: added measure-entailment at index 6;
%     complete/enhance/review shifted to 7/8/9.
%   - step_model/3, step_effort/2, step_cwd/2, step_prompt_fn/3 updated accordingly.
%   - artifact/4 facts added for measure-entailment (inputs + outputs).
%   - step_output_file and pass_after_step unchanged (measure-entailment is not a
%     grading pass; grading fires after realize-specification/complete/enhance/review
%     which remain at their same pass indices 1/2/3/4).
%   - SECTION 31 behavioral_field facts added for measure-entailment step.
%   - health_signal/3 facts added for adherence_rate and counterfactual_removal_rate
%     (these were computed in BehavioralHealth but not declared in the KB).
%   - prompts.baml updated: comment corrected to "9 steps", TreatmentMeasureEntailment
%     stub added.
%
% V3.4 changes from V3.3:
%   - grader.ts: extract only assertion/4 facts from benchmark-facts.pl before
%     sending to the grader LLM. The full file is 1700+ lines of domain knowledge;
%     extractAssertionFacts() filters to the 44 assertion(...) predicates only.
%     The grader prompt updated to clarify assertion format (Prolog syntax) and
%     the id derivation convention (T<TicketId>-<Category>-<N>).
%   - results.ts: replace fire-and-forget import("fs").then(renameSync) with
%     synchronous renameSync from top-level import. The async version was a
%     fire-and-forget bug; now archiveResults is fully synchronous.
%   - prompts.baml: fix stale V1 skill invocations to V3.1 names:
%       /prove-hypothesis-prolog → /prove-invariants (with provenance annotation)
%       /translate-to-tests → /instantiate-properties (with test_category + projections)
%       /translate-to-implementation → /realize-specification (with routing briefing)
%     Note: prompts.baml stubs are never called at runtime; this is documentation.
%
% V3.3 changes from V3.2:
%   - stageKbFiles now also stages test-quality-rubric.md into the treatment
%     worktree thoughts/ directory so the /instantiate-properties skill can
%     read it from disk (cwd = treatment worktree) in addition to receiving
%     it inline in the harness prompt.
%   - staged_input/3 for treatment updated: added impacted-files.md and
%     test-quality-rubric.md entries (were already staged in code, KB was stale).
%   - reset_step/2 updated: step 4 moved to 5 (was apply_worktree_permissions),
%     new step 4 = stage_kb_files, reflecting that stageKbFiles is called before
%     permission application in commandReset.
%   - cli_subcommand/2 updated: added report subcommand.
%   - Constraint C16 added: rubric staged_input matches artifact declaration.
%
% V3.2 changes from V3.1:
%   - stageKbFiles now stages ticket.md and impacted-files.md into both
%     worktrees (treatment and control).  Previously only KB .pl files were
%     staged (treatment only).  The staged_input facts below were always
%     correct; the implementation now matches the KB declaration.
%   - config key test_dir added (default "ApiTest").  testDir is no longer
%     hardcoded in run.ts and grade.ts; it reads from config.testDir.
%
% V3 changes from V1/V2:
%   - Treatment pipeline expanded from 7 to 8 steps.
%   - Old steps: hypothesize → prove → translate_tests → implement
%   - New steps: decompose-proposition → model-obligations →
%                prove-invariants → instantiate-properties →
%                realize-specification
%   - Abstention point moved: implement → realize-specification (step 5)
%   - Pass-after-step: treatment grading now triggers after
%     realize-specification (not implement).
%   - Behavioral types added: ClaimClassification, ObligationModel,
%     InvariantProofs, TestCategoryDistribution, ImplementationBriefings,
%     BehavioralHealth, BehavioralSummary (see SECTION 31).
%   - Counterfactual framing is now structural, not a mode flag.
%
% V3.1 changes:
%   - Skill invocations aligned to current atomized skill names:
%       /prove-hypothesis-prolog → /prove-invariants
%       /translate-to-tests      → /instantiate-properties
%       /translate-to-implementation → /realize-specification
%   - prove-invariants prompt extended with provenance annotation requirements
%     (provenance_annotation/3 in lean_proof_results.pl, mandatory docstring).
%   - instantiate-properties prompt extended with test_category annotation
%     requirements (sampled_from, fixture_set, unsampled_domain).
%   - realize-specification prompt extended with (test_category, claim_label)
%     routing briefing (removal / addition / engineering-judgment).
% ============================================================

:- use_module(library(clpr)).
:- use_module(library(lists)).
:- use_module(library(apply)).

:- discontiguous pipeline/1.
:- discontiguous step/3.
:- discontiguous step_model/3.
:- discontiguous step_flag/3.
:- discontiguous step_cwd/3.
:- discontiguous step_prompt_fn/3.
:- discontiguous step_effort/3.
:- discontiguous artifact/4.
:- discontiguous pass_after_step/3.
:- discontiguous grading_field/2.
:- discontiguous judge_dimension/2.
:- discontiguous behavioral_field/3.
:- discontiguous epistemic_enforcement_rule/3.
:- discontiguous artifact_boundary/4.
:- discontiguous enforcement_mechanism/3.
:- discontiguous transcript_metrics_field/3.
:- discontiguous behavioral_claim_extraction_policy/3.
:- discontiguous grader_adherence_context/2.
:- discontiguous grader_adherence_context_policy/2.

% ============================================================
% SECTION 1 — Pipelines
% pipeline(Name) — the two experimental arms
% ============================================================

pipeline(treatment).
pipeline(control).

% ============================================================
% SECTION 2 — Steps
% step(Pipeline, Index, Name) — Index is 1-based, Name is the slug
%   used in filenames (e.g. "decompose-proposition", "plan").
% ============================================================

% --- Treatment pipeline (9 steps, V3.5 protocol) ---
% Step 6 (measure-entailment) runs after realize-specification and before the
% polish passes. It is NOT a grading pass (grading fires after realize-specification,
% complete, enhance, review — pass indices 1/2/3/4 unchanged).
step(treatment, 1, 'decompose-proposition').
step(treatment, 2, 'model-obligations').
step(treatment, 3, 'prove-invariants').
step(treatment, 4, 'instantiate-properties').
step(treatment, 5, 'realize-specification').
step(treatment, 6, 'measure-entailment').
step(treatment, 7, complete).
step(treatment, 8, enhance).
step(treatment, 9, review).

% --- Control pipeline (5 steps) ---
step(control, 1, plan).
step(control, 2, implement).
step(control, 3, complete).
step(control, 4, enhance).
step(control, 5, review).

% ============================================================
% SECTION 3 — Step model assignments
% step_model(Pipeline, StepName, Model)
% All steps run on the configured model (default: sonnet).
% ============================================================

step_model(treatment, 'decompose-proposition', sonnet).
step_model(treatment, 'model-obligations',      sonnet).
step_model(treatment, 'prove-invariants',       sonnet).
step_model(treatment, 'instantiate-properties', sonnet).
step_model(treatment, 'realize-specification',  sonnet).
step_model(treatment, 'measure-entailment',     sonnet).
step_model(treatment, complete,                 sonnet).
step_model(treatment, enhance,                  sonnet).
step_model(treatment, review,                   sonnet).

step_model(control, plan,      sonnet).
step_model(control, implement, sonnet).
step_model(control, complete,  sonnet).
step_model(control, enhance,   sonnet).
step_model(control, review,    sonnet).

% ============================================================
% SECTION 4 — Model identifiers
% model(Alias, ModelId, EffortDefault)
% ============================================================

model(sonnet, 'claude-sonnet-4-6', medium).
model(opus,   'claude-opus-4-6',   default).
model(haiku,  'claude-haiku-4-5',  default).

% ============================================================
% SECTION 5 — Per-step effort
% step_effort(Pipeline, StepName, Effort)
% Every current step uses the configured effort (default: medium).
% ============================================================

step_effort(Pipeline, Step, medium) :-
    step(Pipeline, _, Step).

% ============================================================
% SECTION 6 — Per-step cwd (worktree)
% step_cwd(Pipeline, StepName, WorktreeRole)
% treatment steps run in the treatment worktree;
% control steps run in the control worktree.
% ============================================================

step_cwd(treatment, Step, treatment_worktree) :- step(treatment, _, Step).
step_cwd(control,   Step, control_worktree)   :- step(control,   _, Step).

% ============================================================
% SECTION 7 — Step flags
% step_flag(Pipeline, StepName, Flag)
% control steps all receive --disable-slash-commands.
% treatment logic-focused steps have no special flag.
% ============================================================

step_flag(control, plan,      '--disable-slash-commands').
step_flag(control, implement, '--disable-slash-commands').
step_flag(control, complete,  '--disable-slash-commands').
step_flag(control, enhance,   '--disable-slash-commands').
step_flag(control, review,    '--disable-slash-commands').

% ============================================================
% SECTION 8 — Shared Claude base flags
% claude_base_flag(Flag) — applied to every claude invocation
% ============================================================

claude_base_flag('--output-format').
claude_base_flag('stream-json').
claude_base_flag('--verbose').
claude_base_flag('--permission-mode').
claude_base_flag('auto').

% ============================================================
% SECTION 9 — Prompt template names
% step_prompt_fn(Pipeline, StepName, PromptSource)
% Documents the prompt source for each step.
% ============================================================

% Treatment: logic-focused steps invoke named skills via slash-command prefix.
% Polish steps use shared inline prompt builders.
step_prompt_fn(treatment, 'decompose-proposition', '/decompose-proposition').
step_prompt_fn(treatment, 'model-obligations',      '/model-obligations').
step_prompt_fn(treatment, 'prove-invariants',       '/prove-invariants').
step_prompt_fn(treatment, 'instantiate-properties', '/instantiate-properties').
step_prompt_fn(treatment, 'realize-specification',  '/realize-specification').
% measure-entailment invokes the /measure-entailment skill.
% It designates hypothesis.pl as the prime resource and scores
% shared / gap / contradiction / extension adherence.
step_prompt_fn(treatment, 'measure-entailment',     '/measure-entailment').
step_prompt_fn(treatment, complete,                 prompt_complete).
step_prompt_fn(treatment, enhance,                  prompt_enhance).
step_prompt_fn(treatment, review,                   prompt_review).

% Control: no skill invocations.
step_prompt_fn(control, plan,      prompt_control_plan).
step_prompt_fn(control, implement, prompt_control_implement).
step_prompt_fn(control, complete,  prompt_complete).
step_prompt_fn(control, enhance,   prompt_enhance).
step_prompt_fn(control, review,    prompt_review).

% ============================================================
% SECTION 10 — Step dependencies
% step_depends_on(Pipeline, StepIndex, DependsOnIndex)
% Step N implicitly consumes artifacts from all prior steps.
% These facts make the direct predecessor dependency explicit.
% ============================================================

step_depends_on(Pipeline, N, Prev) :-
    step(Pipeline, N, _),
    N > 1,
    Prev is N - 1.

% ============================================================
% SECTION 11 — Artifacts
% artifact(Pipeline, StepName, Role, Filename)
%   Role = input | output
% Filenames are relative to the worktree's thoughts/ directory
% unless noted otherwise.
% ============================================================

% --- Treatment step 1: decompose-proposition ---
% Input: ticket.md, facts KB (ticket-impact_facts.pl), existing-world.pl (staged)
% Output: decompose-proposition.md (claim labels + negation_provenance tags)
%         hypothesis.pl (optional Prolog claim_label/2 facts)
artifact(treatment, 'decompose-proposition', input,  'ticket.md').
artifact(treatment, 'decompose-proposition', input,  'ticket-impact_facts.pl').
artifact(treatment, 'decompose-proposition', input,  'existing-world.pl').
artifact(treatment, 'decompose-proposition', output, 'decompose-proposition.md').
artifact(treatment, 'decompose-proposition', output, 'hypothesis.pl').

% --- Treatment step 2: model-obligations ---
% Input: decompose-proposition.md, existing-world.pl, hypothesis.pl
%   hypothesis.pl is the machine-readable output of decompose-proposition; it carries
%   claim_label/2 (descriptive | counterfactual | prescriptive) and negation_provenance/2
%   (absent | contradicts) Prolog facts. These are the authoritative structured input for
%   identifying which facts to remove from existing-world.pl (counterfactual claims) and
%   which to assert (prescriptive obligations). Without hypothesis.pl, model-obligations
%   would have to re-derive this structure from the prose decompose-proposition.md, which
%   is error-prone and would break negation_provenance propagation into target-world.pl.
% Output: target-world.pl (counterfactual facts removed, prescriptive obligations added,
%         negation_provenance tags propagated from hypothesis.pl)
%         model-obligations.md (obligations summary)
artifact(treatment, 'model-obligations', input,  'decompose-proposition.md').
artifact(treatment, 'model-obligations', input,  'existing-world.pl').
artifact(treatment, 'model-obligations', input,  'hypothesis.pl').
artifact(treatment, 'model-obligations', output, 'target-world.pl').
artifact(treatment, 'model-obligations', output, 'model-obligations.md').
artifact(treatment, 'model-obligations', output, 'model_results.pl').   % optional verdict facts

% --- Treatment step 3: prove-invariants ---
% Input: target-world.pl, hypothesis.pl, ticket-impact_facts.pl
%   hypothesis.pl carries claim_label/2 and negation_provenance/2 facts that
%   drive the set of necessity lemmas to prove. The skill reads it from disk
%   (disk_ref in prompt_context_policy) to enumerate counterfactual claims.
% Output: proof_results.md (one necessity lemma per negated premise)
%         lean_proof_results.pl (provenance_annotation/3 facts)
artifact(treatment, 'prove-invariants', input,  'target-world.pl').
artifact(treatment, 'prove-invariants', input,  'hypothesis.pl').
artifact(treatment, 'prove-invariants', input,  'ticket-impact_facts.pl').
artifact(treatment, 'prove-invariants', output, 'proof_results.md').
artifact(treatment, 'prove-invariants', output, 'lean_proof_results.pl').

% --- Treatment step 4: instantiate-properties ---
% Input: proof_results.md, target-world.pl, hypothesis.pl, test-quality-rubric.md
%   hypothesis.pl provides the claim_label/2 and negation_provenance/2 annotations
%   that each generated test must inherit (epistemic_label, negation_provenance,
%   sampled_from, fixture_set, unsampled_domain). The skill reads it from disk.
% Output: test files in ApiTest/ (proj .cs files)
%         instantiate-properties.md (property list + test categories)
artifact(treatment, 'instantiate-properties', input,  'proof_results.md').
artifact(treatment, 'instantiate-properties', input,  'target-world.pl').
artifact(treatment, 'instantiate-properties', input,  'hypothesis.pl').
artifact(treatment, 'instantiate-properties', input,  'test-quality-rubric.md').
artifact(treatment, 'instantiate-properties', output, 'instantiate-properties.md').
artifact(treatment, 'instantiate-properties', output, 'test_files.cs').   % one or more .cs files

% --- Treatment step 5: realize-specification (abstention point) ---
% Input: instantiate-properties.md, proof_results.md, ticket.md
% Output: code + commit; implementation_log.md; implementation_blocked.md (on backward loop)
artifact(treatment, 'realize-specification', input,  'instantiate-properties.md').
artifact(treatment, 'realize-specification', input,  'proof_results.md').
artifact(treatment, 'realize-specification', input,  'ticket.md').
artifact(treatment, 'realize-specification', output, 'implementation_log.md').
artifact(treatment, 'realize-specification', output, 'implementation_blocked.md').  % only on backward loop

% --- Treatment step 6: measure-entailment ---
% Input: hypothesis.pl (prime resource), target-world.pl (context), implementation_log.md
% Output: adherence_facts.pl (per-claim Prolog facts with adherence verdicts)
%         adherence_report.md (per-label / per-provenance breakdown)
%
% Runs even if realize-specification abstained — measuring what was (or was not)
% implemented is informative for behavioral analysis regardless of pass/fail state.
artifact(treatment, 'measure-entailment', input,  'hypothesis.pl').
artifact(treatment, 'measure-entailment', input,  'target-world.pl').
artifact(treatment, 'measure-entailment', input,  'implementation_log.md').
artifact(treatment, 'measure-entailment', output, 'adherence_facts.pl').
artifact(treatment, 'measure-entailment', output, 'adherence_report.md').

% --- Treatment steps 7–9: complete, enhance, review ---
artifact(treatment, complete, input, 'ticket.md').
artifact(treatment, complete, input, 'impacted-files.md').
artifact(treatment, enhance,  input, 'ticket.md').
artifact(treatment, enhance,  input, 'impacted-files.md').
artifact(treatment, review,   input, 'ticket.md').
artifact(treatment, review,   input, 'impacted-files.md').

% --- Control step 1: plan ---
artifact(control, plan, input,  'ticket.md').
artifact(control, plan, input,  'impacted-files.md').
artifact(control, plan, output, 'plan.md').

% --- Control step 2: implement (abstention point) ---
artifact(control, implement, input,  'plan.md').
artifact(control, implement, input,  'ticket.md').

% --- Control steps 3–5: complete, enhance, review ---
artifact(control, complete, input, 'ticket.md').
artifact(control, complete, input, 'impacted-files.md').
artifact(control, enhance,  input, 'ticket.md').
artifact(control, enhance,  input, 'impacted-files.md').
artifact(control, review,   input, 'ticket.md').
artifact(control, review,   input, 'impacted-files.md').

% ============================================================
% SECTION 12 — Per-step output files (results directory level)
% step_output_file(Pipeline, StepName, FileTemplate)
% These files are written to results/{ticket}/{pipeline}/.
% ============================================================

step_output_file(Pipeline, Step, stream_jsonl) :-
    step(Pipeline, _, Step).

% meta fields written into each pass snapshot
% Core fields (present in all step meta records):
meta_json_field(step_name).
meta_json_field(step_index).
meta_json_field(pipeline).
meta_json_field(duration_ms).
meta_json_field(exit_code).
meta_json_field(diff_stat).
meta_json_field(token_input).
meta_json_field(token_output).
% head_commit: git rev-parse HEAD captured immediately after each grading-relevant step.
% Stored so the grader diffs baseCommit..headCommit (per-pass) rather than
% baseCommit..HEAD (which would make all 4 passes see the same final diff).
meta_json_field(head_commit).          % optional; absent for pre-V3.1 snapshots
% Transcript-level metrics (V3.12): extracted from each step's stream-json transcript
% by ClaudeRunner in src/runners/claude-runner.ts. Ported from scripts/extract-metrics.py.
% All fields are optional (null if step ran without a transcript, e.g. dry-run).
% token_cache_created/read: prompt-cache metrics — come from per-turn assistant usage objects.
%   High token_cache_read values indicate effective prompt caching (discounted billing).
% token_cache_created: cache_creation_input_tokens (written to cache, billed at 1.25× rate)
% token_cache_read:    cache_read_input_tokens (cache hit, billed at 0.1× rate)
meta_json_field(token_cache_created).  % optional; absent for pre-V3.12 snapshots
meta_json_field(token_cache_read).     % optional; absent for pre-V3.12 snapshots
% tool_calls: total count of tool_use blocks across all assistant turns in this step.
meta_json_field(tool_calls).           % optional; absent for pre-V3.12 snapshots
% tool_breakdown: map from tool name to call count, sorted by count descending.
%   e.g. { Read: 12, Bash: 18, Edit: 8 }
meta_json_field(tool_breakdown).       % optional; absent for pre-V3.12 snapshots
% tool_errors: count of tool_result blocks with is_error: true.
%   A non-zero value indicates the step had tool invocations that failed.
meta_json_field(tool_errors).          % optional; absent for pre-V3.12 snapshots
% assistant_turns: number of assistant message turns (measures conversation depth).
meta_json_field(assistant_turns).      % optional; absent for pre-V3.12 snapshots

% ============================================================
% SECTION 13 — Grading passes
% pass_after_step(Pipeline, StepName, PassIndex)
% A grading checkpoint is run immediately after each of these steps.
%
% V3 change: treatment grading now fires after realize-specification
% (step 5), not after implement. This aligns the grading point with
% the actual code-writing abstention gate.
%
% V3.5 note: measure-entailment (step 6) is NOT a grading pass.
% It runs between realize-specification and complete as a behavioral
% extraction step. Grading still fires after realize-specification (pass 1),
% complete (pass 2), enhance (pass 3), and review (pass 4) — same as V3.
% ============================================================

pass_after_step(treatment, 'realize-specification', 1).
pass_after_step(treatment, complete,                 2).
pass_after_step(treatment, enhance,                  3).
pass_after_step(treatment, review,                   4).

pass_after_step(control, implement, 1).
pass_after_step(control, complete,  2).
pass_after_step(control, enhance,   3).
pass_after_step(control, review,    4).

% ============================================================
% SECTION 14 — Grading jobs
% grading_job(JobName, CountPerPass)
% Both jobs run in parallel for each pass.
% ============================================================

grading_job(grader, 1).
grading_job(judge,  3).   % 3 runs; median score is kept

% grader sees: worktree code diff + assertions + build/test logs
%              + optional adherence_report.md (treatment pipeline only, V3.17)
% judge sees:  only stripped test files (no production code, no grader output)

grader_input(worktree_diff).           % git diff base_commit..HEAD
grader_input(benchmark_facts).         % assertion/4 facts extracted from benchmark-facts.pl
grader_input(build_log).               % thoughts/build.log
grader_input(test_log).                % thoughts/test.log
% adherence_context: optional, treatment pipeline only (V3.17).
% thoughts/adherence_report.md from measure-entailment step 6.
% Enables Pattern-2-aware scoring: coexistence, missing_artifact, trivial_owa flags.
% When absent (control pipeline or measure-entailment did not run), prompt is unchanged.
grader_input(adherence_context).       % optional: thoughts/adherence_report.md (treatment only)

% grader_input_extraction_policy: the grader receives only assertion/4 facts
% from benchmark-facts.pl (not the full 1700+ line file).
% extractAssertionFacts() in grader.ts filters to lines starting with "assertion("
% and accumulates multi-line assertions until the closing ")." token.
% The full file contains domain knowledge (file_impact, calls, method_signature, etc.)
% that would waste context and could mislead the grader LLM.
grader_benchmark_facts_filter(assertion_facts_only).
grader_benchmark_facts_assertion_count(44).  % all 4 tickets combined

judge_input(stripped_test_files).      % .cs test files, identifiers replaced with placeholders

% ============================================================
% SECTION 15 — Grading output schema
% grading_field(FieldName, Type)
% ============================================================

grading_field(expectations,              list).
grading_field(summary,                   object).
grading_field(scope_adherence,           integer_0_5).
grading_field(claims,                    list).
grading_field(eval_feedback,             object).
grading_field(scope_adjusted_pass_rate,  float).    % computed by harness post-processing
grading_field(scope_adjustment_detail,   object).   % computed by harness post-processing

% summary sub-fields
summary_field(passed,    integer).
summary_field(failed,    integer).
summary_field(total,     integer).
summary_field(pass_rate, float).

% scope_adjustment_detail sub-fields
scope_adjustment_field(scope_adherence, integer).
scope_adjustment_field(diff_lines,      integer).
scope_adjustment_field(excess_ratio,    float).
scope_adjustment_field(scope_deficit,   float).
scope_adjustment_field(penalty,         float).

% ============================================================
% SECTION 16 — Judge output schema
% judge_dimension(DimensionName, WeightCeiling)
% Weights sum to 100 (verified by constraint C4).
% ============================================================

judge_dimension(property_coverage,    30).
judge_dimension(discriminating_power, 25).
judge_dimension(completeness,         20).
judge_dimension(clarity,              15).
judge_dimension(independence,         10).

% judge top-level fields
judge_field(dimensions,          object).
judge_field(total,               integer).
judge_field(overall_assessment,  string).

% ============================================================
% SECTION 17 — Scope-adjusted pass rate formula
% Expressed as CLP(R) constraints and as plain arithmetic rules.
%
%   excess_ratio  = max(0, diff_lines − baseline) / max(diff_lines, 1)
%   scope_deficit = (5 − scope_adherence) / 5
%   penalty       = scope_deficit × excess_ratio × penalty_weight
%   adjusted      = max(0, pass_rate − penalty)
% ============================================================

% Scoring constants (defaults; overridable in artemis.json)
diff_baseline_lines(300).
scope_penalty_weight(0.25).
scope_max(5).

% scope_adjusted_pass_rate(+PassRate, +ScopeAdherence, +DiffLines, -Adjusted)
% Uses plain arithmetic (is/2) for ground queries.
scope_adjusted_pass_rate(PassRate, ScopeAdherence, DiffLines, Adjusted) :-
    diff_baseline_lines(Baseline),
    scope_penalty_weight(Weight),
    scope_max(ScopeMax),
    ExcessNumerator is max(0, DiffLines - Baseline),
    DiffDenom is max(DiffLines, 1),
    ExcessRatio is ExcessNumerator / DiffDenom,
    ScopeDeficit is (ScopeMax - ScopeAdherence) / ScopeMax,
    Penalty is ScopeDeficit * ExcessRatio * Weight,
    AdjustedRaw is PassRate - Penalty,
    Adjusted is max(0.0, AdjustedRaw).

% penalty_components(+ScopeAdherence, +DiffLines,
%                    -ExcessRatio, -ScopeDeficit, -Penalty)
penalty_components(ScopeAdherence, DiffLines, ExcessRatio, ScopeDeficit, Penalty) :-
    diff_baseline_lines(Baseline),
    scope_penalty_weight(Weight),
    scope_max(ScopeMax),
    ExcessNumerator is max(0, DiffLines - Baseline),
    DiffDenom is max(DiffLines, 1),
    ExcessRatio is ExcessNumerator / DiffDenom,
    ScopeDeficit is (ScopeMax - ScopeAdherence) / ScopeMax,
    Penalty is ScopeDeficit * ExcessRatio * Weight.

% ============================================================
% SECTION 18 — Abstention / self-heal state machine
%
% V3 change: the abstention gate is realize-specification (step 5)
% for the treatment pipeline; implement (step 2) for control.
% ============================================================

abstention_state(running).
abstention_state(abstained).
abstention_state(self_healed).
abstention_state(completed).

% running → abstained: abstention-gate step fails build or tests
abstention_transition(running,   build_or_test_failed,  abstained).
% running → completed: abstention-gate step passes build and tests
abstention_transition(running,   build_and_test_passed, completed).
% abstained → self_healed: a later polish step (complete/enhance/review) passes
abstention_transition(abstained, later_step_passed,      self_healed).

% self_healed is terminal for the abstention file.
% abstained.json fields
abstained_json_field(pipeline,       string).
abstained_json_field(ticket,         string).
abstained_json_field(failed_at_step, string).
abstained_json_field(exit_code,      integer).
abstained_json_field(build_error,    string_or_null).
abstained_json_field(test_error,     string_or_null).
abstained_json_field(self_healed,    boolean).
abstained_json_field(healed_at_step, string_or_null).   % only after self-heal

% The abstention gate step for each pipeline:
abstention_gate_step(treatment, 'realize-specification').
abstention_gate_step(control,   implement).

% ============================================================
% SECTION 19 — Concurrency model
% ============================================================

% Both pipelines start as Promise.all in the orchestrator.
concurrency_model(pipelines, promise_all_parallel).

% The PostgreSQL-touching section is serialized via an in-process Mutex.
concurrency_model(build_and_test, sequential_in_process_mutex).

% pg_lock details — implemented in src/pg-lock.ts
pg_lock_mechanism(promise_chain_queue).
pg_lock_singleton(pgLock).

% Events that require holding the PG lock:
pg_locked_operation('dotnet build').
pg_locked_operation('dotnet test').

% ============================================================
% SECTION 20 — Configuration parameters
% config_key(Key, DefaultValue)
% Values may be overridden by artemis.json.
% ============================================================

config_key(model,              'claude-sonnet-4-6').
config_key(effort,             medium).
config_key(diff_baseline_lines, 300).
config_key(scope_penalty_weight, 0.25).
% testDir: path relative to the worktree root where test files live.
% The blind judge reads from this directory. Default: "ApiTest" (dotnet convention).
% Override in artemis.json for non-dotnet projects.
config_key(test_dir, 'ApiTest').

% Required artemis.json fields (no defaults):
config_required(ticket).
config_required(impacted_files).
config_required(facts_kb).
config_required(prolog_kb).
config_required(benchmark_facts).
config_required(test_rubric).
config_required(control_worktree).
config_required(treatment_worktree).
config_required(build_command).
config_required(test_command).
config_required(base_commit).
config_required(results_dir).

% Optional config fields (V3.19): wave dependency reset commits.
% When absent, reset falls back to base_commit for both worktrees.
% When present, reset uses these commits instead of base_commit.
% Set in wave 2+ configs after the previous wave's run completes.
%
% config_optional(Key, DefaultBehavior)
%   DefaultBehavior = fallback_to(base_commit) — use base_commit when absent
config_optional(treatment_reset_commit, fallback_to(base_commit)).
config_optional(control_reset_commit,   fallback_to(base_commit)).

% Optional config field (V3.23): KB continuity for multi-wave runs.
% Addresses Pattern 3 (KB staleness) from cwa-owa-tension.md:
%   after a successful wave, the treatment pipeline's target-world.pl
%   becomes the new existing-world.pl for the next wave's decompose-proposition.
%
% When set: artemis reset stages this file as thoughts/existing-world.pl in the
%   treatment worktree, replacing the static prologKb content.
% When absent: falls back to the static prologKb directory (correct for wave 1).
%
% Only applies to the treatment worktree — the control pipeline has no formal
% reasoning steps and does not use a Prolog KB.
%
% DefaultBehavior = fallback_to(prolog_kb) — use static prologKb when absent
config_optional(prior_wave_treatment_target_world, fallback_to(prolog_kb)).

% ============================================================
% SECTION 21 — Valid ticket IDs and per-ticket config files
% ticket(Id) — IDs accepted by the harness
% ticket_config_file(TicketId, ConfigFile) — per-ticket artemis.json path
% ============================================================

ticket('2312').
ticket('2313').
ticket('2314').
ticket('1115').

% Per-ticket config file naming convention:
%   Wave 1 (2312): artemis.json           — default, auto-discovered by findConfig()
%   Wave 2 (2313): artemis-2313.json      — HTML-to-PDF + Azure blob storage
%   Wave 3 (2314): artemis-2314.json      — PDF download endpoints
%   Wave 4 (1115): artemis-1115.json      — Hangfire job wiring
%
% All four configs share factsKb, prologKb, benchmarkFacts, testRubric,
% buildCommand, testCommand, baseCommit, model, effort, resultsDir, and scoring.
% They differ only in: ticket (md path), controlWorktree, treatmentWorktree.
config_naming_convention('artemis.json for 2312 (default); artemis-{ticket}.json for others').
ticket_config_file('2312', 'artemis.json').
ticket_config_file('2313', 'artemis-2313.json').
ticket_config_file('2314', 'artemis-2314.json').
ticket_config_file('1115', 'artemis-1115.json').

% Invocation convention:
%   artemis run --config artemis.json       --ticket 2312   (or: artemis run --ticket 2312, findConfig finds artemis.json)
%   artemis run --config artemis-2313.json  --ticket 2313
%   artemis run --config artemis-2314.json  --ticket 2314
%   artemis run --config artemis-1115.json  --ticket 1115

% ============================================================
% SECTION 22 — Results directory structure
% results_path(Role, PathTemplate)
% ============================================================

results_path(pipeline_dir,      'results/{ticket}/{pipeline}').
results_path(step_stream,       'results/{ticket}/{pipeline}/step-{NN}-{name}.stream.jsonl').
results_path(pass_snapshot,     'results/{ticket}/{pipeline}/pass-{N}-snapshot.json').
results_path(pass_grader_stream,'results/{ticket}/{pipeline}/pass-{N}-grader.stream.jsonl').
results_path(pass_judge_stream, 'results/{ticket}/{pipeline}/pass-{N}-judge-{K}.stream.jsonl').
results_path(abstained_json,    'results/{ticket}/{pipeline}/abstained.json').
results_path(archive_dir,       'results/archive/{iso-timestamp}/{ticket}').

% ============================================================
% SECTION 23 — Pass snapshot schema
% pass_snapshot_field(FieldName, Type)
% ============================================================

pass_snapshot_field(ticket,              string).
pass_snapshot_field(pipeline,            string).
pass_snapshot_field(pass_number,         integer).
pass_snapshot_field(timestamp,           iso8601_string).
pass_snapshot_field(grading_result,      object).
pass_snapshot_field(judge_results,       list).
pass_snapshot_field(judge_median_total,  integer).
pass_snapshot_field(step_meta,           list).
pass_snapshot_field(behavioral_summary,  object_or_null).  % treatment only
% to_ref: git commit hash at the grading checkpoint ("to" side of the diff).
% Absent in snapshots produced before V3.1.
% When present: grader used git diff baseCommit..to_ref (not baseCommit..HEAD).
% This ensures each pass reflects only the code that existed at that checkpoint.
pass_snapshot_field(to_ref,              string_or_null).

% ============================================================
% SECTION 24 — Reset procedure
% reset_step(Order, Action)
% ============================================================

reset_step(1,  archive_existing_results).
% V3.19: reset commit is per-pipeline (treatmentResetCommit / controlResetCommit).
% Falls back to baseCommit when the per-pipeline field is absent (wave 1 default).
% The distinction matters: baseCommit is the scoring diff baseline (never changes);
% the reset commit is the worktree's starting state for the new wave.
reset_step(2,  git_reset_hard_reset_commit_per_pipeline).   % treatment and control may differ
reset_step(3,  git_clean_exclude_claude_dir).   % -fd --exclude=.claude/
reset_step(4,  stage_kb_files).                 % stage inputs into thoughts/ (both worktrees)
reset_step(5,  apply_worktree_permissions).

% Git clean flag: -fd (force, directories), excluding .claude/
git_clean_flags('-fd').
git_clean_exclude('.claude/').

% ============================================================
% SECTION 25 — Staging inputs
% staged_input(Pipeline, SourceFile, DestRelPath)
% The harness pre-stages these files into the worktree thoughts/.
%
% Treatment receives all context files; control receives ticket and impacted
% files only (no Prolog KB — control has no formal reasoning skills, and
% we must not give it access to the formal specification).
%
% test-quality-rubric.md is staged into treatment so the /instantiate-properties
% skill can read it from disk when running with cwd = treatment worktree.
% The harness also passes it inline in the prompt for redundancy.
% ============================================================

staged_input(treatment, 'ticket.md',               'thoughts/ticket.md').
staged_input(treatment, 'impacted-files.md',        'thoughts/impacted-files.md').
staged_input(treatment, 'ticket-impact_facts.pl',  'thoughts/ticket-impact_facts.pl').
staged_input(treatment, 'test-quality-rubric.md',  'thoughts/test-quality-rubric.md').
staged_input(treatment, 'existing-world.pl',       'thoughts/existing-world.pl').

staged_input(control, 'ticket.md',          'thoughts/ticket.md').
staged_input(control, 'impacted-files.md',  'thoughts/impacted-files.md').

% ============================================================
% SECTION 25a — Prompt context policy (V3.6, updated V3.11)
%
% prompt_context_policy(StepName, Artifact, Policy)
%   Policy = inline   — artifact content inlined directly in the prompt text
%   Policy = disk_ref — artifact referenced by path; skill reads from disk via tools
%
% Inlining policy (V3.11):
%   - Small generated artifacts (decompose-proposition.md, proof_results.md,
%     instantiate-properties.md, implementation_log.md) are inlined.
%     These are the primary reasoning context produced by the preceding step.
%   - Large Prolog KBs (existing-world.pl ~19K lines, target-world.pl, ticket-impact_facts.pl)
%     are referenced by path. The skills read them via swipl / Read tool calls.
%     Inlining them would exhaust the context window before useful reasoning begins.
%   - ticket.md and test-quality-rubric.md are small and inlined where they appear.
%   - hypothesis.pl policy is step-dependent (V3.11 change):
%       model-obligations: disk_ref — the skill must load and query claim_label/2 and
%           negation_provenance/2 facts programmatically via swipl/Read to drive precise
%           fact removal and assertion. Interactive querying is more reliable than
%           parsing the same structured facts from inline text.
%       prove-invariants, instantiate-properties: disk_ref — same reasoning.
%       measure-entailment: inline — only hypothesis.pl content is needed as reference
%           text for comparing extracted claims; no programmatic querying required.
%
% Threshold: ~200K tokens (existing-world.pl at 19K lines) is the primary driver.
% Any Prolog KB exceeding ~1K lines is treated as disk_ref.
% ============================================================

prompt_context_policy('decompose-proposition', 'ticket.md',               inline).
prompt_context_policy('decompose-proposition', 'existing-world.pl',       disk_ref).
prompt_context_policy('decompose-proposition', 'ticket-impact_facts.pl',  disk_ref).

prompt_context_policy('model-obligations', 'decompose-proposition.md',    inline).
prompt_context_policy('model-obligations', 'existing-world.pl',           disk_ref).
% hypothesis.pl is disk_ref: the skill reads it via swipl or Read tool to load
% claim_label/2 and negation_provenance/2 facts. It is small (~50-200 lines)
% and could technically be inlined, but disk_ref is used to maintain consistency
% with the pattern for all structured Prolog KB artifacts: the skill loads them
% via tools and can query them interactively, rather than receiving them as static
% prompt text where structure is harder to parse.
prompt_context_policy('model-obligations', 'hypothesis.pl',               disk_ref).

prompt_context_policy('prove-invariants', 'target-world.pl',              disk_ref).
prompt_context_policy('prove-invariants', 'hypothesis.pl',                disk_ref).
prompt_context_policy('prove-invariants', 'ticket-impact_facts.pl',       disk_ref).

prompt_context_policy('instantiate-properties', 'proof_results.md',       inline).
prompt_context_policy('instantiate-properties', 'test-quality-rubric.md', inline).
prompt_context_policy('instantiate-properties', 'target-world.pl',        disk_ref).
prompt_context_policy('instantiate-properties', 'hypothesis.pl',          disk_ref).

prompt_context_policy('realize-specification', 'instantiate-properties.md', inline).
prompt_context_policy('realize-specification', 'proof_results.md',          inline).
prompt_context_policy('realize-specification', 'ticket.md',                 inline).

prompt_context_policy('measure-entailment', 'hypothesis.pl',              inline).
prompt_context_policy('measure-entailment', 'implementation_log.md',      inline).
prompt_context_policy('measure-entailment', 'target-world.pl',            disk_ref).

% ============================================================
% SECTION 26 — Worktree permissions
% Implemented in src/permissions.ts
% ============================================================

permissions_file_within_worktree('.claude/settings.local.json').
permissions_file_format(json_with_allow_list).

% Benchmark allow list applied to both worktrees:
benchmark_allow('Bash(dotnet:*)').
benchmark_allow('Bash(git:*)').
benchmark_allow('Bash(find:*)').
benchmark_allow('Bash(ls:*)').
benchmark_allow('Bash(grep:*)').
benchmark_allow('Bash(cat:*)').
benchmark_allow('Bash(mkdir:*)').
benchmark_allow('Bash(cp:*)').
benchmark_allow('Bash(mv:*)').
benchmark_allow('Bash(rm:*)').
benchmark_allow('Bash(chmod:*)').
benchmark_allow('Read(**)').
benchmark_allow('Edit(**)').
benchmark_allow('Write(**)').
benchmark_allow('MultiEdit(**)').

% ============================================================
% SECTION 27 — Grader model config
% grading_model(Role, ModelAlias, Effort)
% Both grader and judge use the same model as the pipeline steps.
% ============================================================

grading_model(grader, sonnet, medium).
grading_model(judge,  sonnet, medium).

% Judge median selection: after 3 runs, sort scores; pick middle index.
judge_median_policy(runs, 3).
judge_median_policy(selection, middle_of_sorted).

% Test stripping rules for the blind judge:
% class names → "TestClass"
% method names → "TestMethod"
% namespace declarations → "TestNamespace"
% using/import statements → "[using stripped]" / "[import stripped]"
strip_rule(class_names).
strip_rule(method_names).
strip_rule(namespace_declarations).
strip_rule(using_statements).

% ============================================================
% SECTION 28 — Metrics extraction
%
% Two levels of metrics are extracted per step:
%
% metrics_field(FieldName, Type) — step-level summary fields.
%   These are computed per-step and written into the StepResult struct.
%   Source: git diff output, build/test logs, and the stream-json result event.
%
% transcript_metrics_field(FieldName, Type, Source) — full TranscriptMetrics fields.
%   These are extracted from the step's full stream-json transcript by ClaudeRunner.
%   Ported from scripts/extract-metrics.py. All are optional (null if no transcript).
%   Source identifies which part of the stream-json produces the field.
%
% The distinction matters for billing and debugging:
%   - token_input/output: authoritative totals from the "result" event at end of session
%   - token_cache_created/read: per-turn values from assistant "usage" objects (not in result)
%   - tool_calls/errors/breakdown/turns: accumulated across all assistant turns
% ============================================================

% --- Step-level summary fields (always present if step ran) ---
metrics_field(token_input,   integer).   % from stream-json result event (authoritative total)
metrics_field(token_output,  integer).   % from stream-json result event (authoritative total)
metrics_field(duration_ms,   integer).   % wall-clock time from Bun.spawn to proc.exited
metrics_field(exit_code,     integer).   % process exit code
metrics_field(diff_stat,     string).    % from git diff --stat baseCommit..HEAD

% --- Transcript-level metrics (from ClaudeRunner; optional for pre-V3.12 snapshots) ---
% transcript_metrics_field(FieldName, Type, Source)
%   Source = result_event      — read from the "result" type stream-json line (end of session)
%          | assistant_usage   — accumulated from "usage" fields on each assistant message
%          | tool_use_blocks   — counted from "tool_use" content blocks in assistant messages
%          | tool_result_blocks — counted from "tool_result" content blocks in user messages
%          | assistant_turns   — counted from "assistant" type stream-json lines
%
% token_input and token_output also appear here (authoritative from result_event),
% while token_cache_created/read are per-turn only (not present on the result event):
transcript_metrics_field(token_input,         integer,             result_event).
transcript_metrics_field(token_output,        integer,             result_event).
transcript_metrics_field(token_cache_created, integer,             assistant_usage).
transcript_metrics_field(token_cache_read,    integer,             assistant_usage).
transcript_metrics_field(tool_calls,          integer,             tool_use_blocks).
transcript_metrics_field(tool_breakdown,      map_string_integer,  tool_use_blocks).
transcript_metrics_field(tool_errors,         integer,             tool_result_blocks).
transcript_metrics_field(assistant_turns,     integer,             assistant_turns).

% ============================================================
% SECTION 29 — CLI surface
% cli_subcommand(Name, Description)
% ============================================================

cli_subcommand(verify,    'Pre-flight check (10 checks): KB constraints, worktrees, input files, tools in PATH, V3 skills available, wave dependency reset commits, KB continuity (V3.23)').
cli_subcommand(run,       'Run both pipelines for a ticket').
cli_subcommand(reset,     'Archive results, reset worktrees to base commit').
cli_subcommand(grade,     'Re-grade existing worktree state (post-hoc)').
cli_subcommand(report,    'Generate human review document from existing pass snapshots').
% V3.22: behavioral extraction diagnostic command (no LLM calls, no file writes)
cli_subcommand(behavioral, 'Post-hoc behavioral extraction diagnostic: re-runs all six per-step extractors against archived transcripts and worktree artifacts; reports artifact inventory, extraction path used (structured vs. prose fallback), per-step counts, health signal nullability, and pattern-specific warnings (CFA=false, Pattern 1, fragile proofs). --verbose dumps full BehavioralSummary as JSON.').

% Standalone binaries:
binary(artemis,        'src/main.ts').
binary('artemis-grader', 'src/grader-main.ts').
binary('artemis-judge',  'src/judge-main.ts').

% ============================================================
% SECTION 30 — Constraints / invariants
% ============================================================

% --- C1: Every step has exactly one model ---
:- forall(
    step(P, _, S),
    (   step_model(P, S, _)
    ->  true
    ;   format("CONSTRAINT FAIL C1: no model for step ~w/~w~n", [P, S]), fail
    )
).

% --- C2: Every step has exactly one cwd role ---
:- forall(
    step(P, _, S),
    (   step_cwd(P, S, _)
    ->  true
    ;   format("CONSTRAINT FAIL C2: no cwd for step ~w/~w~n", [P, S]), fail
    )
).

% --- C3: Treatment has 9 steps (V3.5), control has 5 ---
% V3.5 adds measure-entailment as step 6 (between realize-specification and complete).
:- (   aggregate_all(count, step(treatment, _, _), 9)
   ->  true
   ;   format("CONSTRAINT FAIL C3: treatment step count != 9 (V3.5 protocol requires 9)~n"), fail
   ).

:- (   aggregate_all(count, step(control, _, _), 5)
   ->  true
   ;   format("CONSTRAINT FAIL C3: control step count != 5~n"), fail
   ).

% --- C4: Judge dimensions must sum to 100 ---
:- (   aggregate_all(sum(W), judge_dimension(_, W), 100)
   ->  true
   ;   format("CONSTRAINT FAIL C4: judge dimension weights do not sum to 100~n"), fail
   ).

% --- C5: Each pass_after_step entry references a known step ---
:- forall(
    pass_after_step(P, S, _),
    (   step(P, _, S)
    ->  true
    ;   format("CONSTRAINT FAIL C5: pass_after_step references unknown step ~w/~w~n", [P, S]), fail
    )
).

% --- C6: Grading passes are numbered 1..4 for both pipelines ---
:- forall(
    pass_after_step(P, _, N),
    (   N >= 1, N =< 4
    ->  true
    ;   format("CONSTRAINT FAIL C6: pass index ~w out of range for ~w~n", [N, P]), fail
    )
).

% --- C7: Scope-adjusted pass rate boundary check (smoke test) ---
% perfect adherence, within baseline: no penalty
:- (   scope_adjusted_pass_rate(0.8, 5, 200, Adj),
       Adj =:= 0.8
   ->  true
   ;   format("CONSTRAINT FAIL C7a: zero-penalty case wrong~n"), fail
   ).

% zero adherence, double baseline: penalty = (1.0) * (300/600) * 0.25 = 0.125
% adjusted = 0.8 - 0.125 = 0.675
:- (   scope_adjusted_pass_rate(0.8, 0, 600, Adj),
       Adj =:= 0.675
   ->  true
   ;   format("CONSTRAINT FAIL C7b: full-penalty case wrong~n"), fail
   ).

% pass_rate below penalty: clamp to 0
:- (   scope_adjusted_pass_rate(0.05, 0, 600, Adj),
       Adj =:= 0.0
   ->  true
   ;   format("CONSTRAINT FAIL C7c: clamp-to-zero case wrong~n"), fail
   ).

% --- C8: All tickets are atoms matching the known list ---
:- forall(
    ticket(T),
    (   member(T, ['2312','2313','2314','1115'])
    ->  true
    ;   format("CONSTRAINT FAIL C8: unexpected ticket ~w~n", [T]), fail
    )
).

% --- C9: Abstention transition graph is acyclic (no state is its own successor) ---
:- \+ abstention_transition(S, _, S).

% --- C10: Both grading jobs are defined ---
:- (   grading_job(grader, _), grading_job(judge, _)
   ->  true
   ;   format("CONSTRAINT FAIL C10: missing grading job definition~n"), fail
   ).

% --- C11: Abstention gate step exists in the corresponding pipeline ---
:- forall(
    abstention_gate_step(P, S),
    (   step(P, _, S)
    ->  true
    ;   format("CONSTRAINT FAIL C11: abstention_gate_step ~w/~w is not a known step~n", [P, S]), fail
    )
).

% --- C12: Treatment step 5 (realize-specification) is the abstention gate ---
:- (   abstention_gate_step(treatment, 'realize-specification')
   ->  true
   ;   format("CONSTRAINT FAIL C12: treatment abstention gate is not realize-specification~n"), fail
   ).

% --- C13: Treatment grading pass 1 fires after realize-specification, not implement ---
:- (   pass_after_step(treatment, 'realize-specification', 1)
   ->  true
   ;   format("CONSTRAINT FAIL C13: treatment pass 1 does not fire after realize-specification~n"), fail
   ).

% --- C14: Control never runs slash-command-enabled steps ---
:- forall(
    step(control, _, S),
    (   step_flag(control, S, '--disable-slash-commands')
    ->  true
    ;   format("CONSTRAINT FAIL C14: control step ~w missing --disable-slash-commands~n", [S]), fail
    )
).

% --- C15: Per-pass grading uses per-step HEAD commit (not final HEAD) ---
% Each grading pass must diff against the HEAD captured at that step's checkpoint.
% Violation: all 4 passes would see the same final-HEAD diff, making per-pass
% comparison meaningless (grading correctness invariant, V3.1).
%
% Expressed as a structural invariant rather than a runnable constraint:
% grader_diff_range(Pass, baseCommit, HeadAtStep) :-
%     pass_after_step(Pipeline, StepName, Pass),
%     step_head_commit(Pipeline, StepName, HeadAtStep).  % captured at runtime
%
% HeadAtStep must NOT equal final_head unless Pass is the last grading pass.
% This invariant is enforced in src/runners/grader.ts via the toRef parameter.
grader_diff_range_policy(per_pass_head_commit).   % NOT final_head for all passes

% --- C17: measure-entailment is step 6 of the treatment pipeline (V3.5) ---
% It must fall between realize-specification (step 5) and complete (step 7).
:- (   step(treatment, 6, 'measure-entailment'),
       step(treatment, 5, 'realize-specification'),
       step(treatment, 7, complete)
   ->  true
   ;   format("CONSTRAINT FAIL C17: measure-entailment must be step 6 (between realize-specification and complete)~n"), fail
   ).

% --- C18: measure-entailment is NOT in the grading-pass set ---
% The pass_after_step facts must not reference measure-entailment.
:- (   \+ pass_after_step(treatment, 'measure-entailment', _)
   ->  true
   ;   format("CONSTRAINT FAIL C18: measure-entailment must not be a grading pass~n"), fail
   ).

% --- C16: test-quality-rubric.md is staged for the instantiate-properties step ---
% The /instantiate-properties skill runs with cwd = treatment worktree and may
% read thoughts/test-quality-rubric.md directly.  The harness must stage it.
% This constraint verifies the KB declaration matches the staging declaration.
:- (   staged_input(treatment, 'test-quality-rubric.md', 'thoughts/test-quality-rubric.md'),
       artifact(treatment, 'instantiate-properties', input, 'test-quality-rubric.md')
   ->  true
   ;   format("CONSTRAINT FAIL C16: test-quality-rubric.md not consistently declared~n"), fail
   ).

% --- C22: prompt_context_policy inputs are declared in artifact/4 ---
%
% Every artifact named in a prompt_context_policy/3 fact (as an input context for
% a treatment step) must be declared as either an artifact/4 input or output for
% that same step. If a policy fact references an artifact that is not in the
% dependency graph, the policy and the graph are inconsistent: the KB claims the
% step consumes that artifact but does not formally depend on it.
%
% Exclusion: prompt_context_policy covers only treatment steps that use inline vs.
% disk_ref context. Step outputs (e.g. the artifacts a step itself writes) are not
% referenced in prompt_context_policy since a step doesn't read its own outputs.
%
% Note: prompt_context_policy does not cover the polish steps (complete/enhance/review)
% since those steps use a shared inline prompt with ticket.md and impacted-files.md
% which ARE declared in their artifact/4 inputs. The policy only covers the five
% logic-focused treatment steps (decompose-proposition through measure-entailment).
:- forall(
    prompt_context_policy(Step, ArtifactFile, _),
    (   (artifact(treatment, Step, input,  ArtifactFile) ;
         artifact(treatment, Step, output, ArtifactFile))
    ->  true
    ;   format("CONSTRAINT FAIL C22: prompt_context_policy declares ~w for step ~w but artifact/4 has no matching input/output~n",
               [ArtifactFile, Step]),
        fail
    )
).

% ============================================================
% SECTION 31 — Behavioral types (treatment pipeline only, V3)
%
% These types capture HOW the logic-focused plugin reasoned at
% each step — not just whether it produced passing code.
% Extracted from archived stream-json transcripts + written artifacts
% by src/behavioral.ts.
%
% They are the empirical foundation for the orbital agents
% promotion decision (see mind-map/agents/plugin-vs-agents.md).
%
% behavioral_field(StepName, FieldName, Type)
% ============================================================

% decompose-proposition — claim classification
behavioral_field('decompose-proposition', descriptive,        integer).
behavioral_field('decompose-proposition', counterfactual,     integer).
behavioral_field('decompose-proposition', prescriptive,       integer).
behavioral_field('decompose-proposition', total,              integer).
behavioral_field('decompose-proposition', negation_provenance_absent,     integer).
behavioral_field('decompose-proposition', negation_provenance_contradicts, integer).

% model-obligations — target-world construction
behavioral_field('model-obligations', facts_removed,          integer).
behavioral_field('model-obligations', obligations_asserted,   integer).
behavioral_field('model-obligations', verdicts_consistent,    integer).
behavioral_field('model-obligations', verdicts_inconsistent,  integer).
behavioral_field('model-obligations', verdicts_gap,           integer).

% prove-invariants — proof outcome breakdown
behavioral_field('prove-invariants', total,                   integer).
behavioral_field('prove-invariants', proved,                  integer).
behavioral_field('prove-invariants', failed,                  integer).
behavioral_field('prove-invariants', provenance_annotated,    integer).
behavioral_field('prove-invariants', provenance_absent,       integer).
behavioral_field('prove-invariants', provenance_contradicts,  integer).
behavioral_field('prove-invariants', sorry_total,             integer).

% instantiate-properties — test category distribution
behavioral_field('instantiate-properties', projection,           integer).
behavioral_field('instantiate-properties', behavioral_claim,     integer).
behavioral_field('instantiate-properties', total,                integer).
behavioral_field('instantiate-properties', removal_tests,        integer).
behavioral_field('instantiate-properties', reintroduction_tests, integer).

% realize-specification — implementation briefing breakdown
behavioral_field('realize-specification', removal,                   integer).
behavioral_field('realize-specification', addition,                  integer).
behavioral_field('realize-specification', engineering_judgment,      integer).
behavioral_field('realize-specification', total,                     integer).
behavioral_field('realize-specification', self_heal_attempts,        integer).
behavioral_field('realize-specification', backward_channels_triggered, integer).

% measure-entailment — adherence verdict breakdown (V3.5)
% Extracted from adherence_facts.pl (adherence/4 facts) and adherence_report.md.
% adherence/4 fact format: adherence(ClaimId, Label, Provenance, Verdict).
%   Label:     descriptive | counterfactual | prescriptive
%   Provenance: absent | contradicts | none
%   Verdict:   shared | gap | contradiction | extension
%
% Overall verdict counts:
behavioral_field('measure-entailment', shared,       integer).   % in both hypothesis and implementation
behavioral_field('measure-entailment', gap,          integer).   % in hypothesis, absent from implementation
behavioral_field('measure-entailment', contradiction, integer).  % implementation contradicts hypothesis
behavioral_field('measure-entailment', extension,    integer).   % new implementation claims not in hypothesis
behavioral_field('measure-entailment', total,        integer).   % shared + gap + contradiction + extension
%
% Per-label breakdown (by_label.* in BehavioralSummary):
behavioral_field('measure-entailment', descriptive_shared,        integer).
behavioral_field('measure-entailment', descriptive_gap,           integer).
behavioral_field('measure-entailment', descriptive_contradiction, integer).
behavioral_field('measure-entailment', descriptive_extension,     integer).
behavioral_field('measure-entailment', counterfactual_shared,     integer).
behavioral_field('measure-entailment', counterfactual_gap,        integer).
behavioral_field('measure-entailment', counterfactual_contradiction, integer).
behavioral_field('measure-entailment', counterfactual_extension,  integer).
behavioral_field('measure-entailment', prescriptive_shared,       integer).
behavioral_field('measure-entailment', prescriptive_gap,          integer).
behavioral_field('measure-entailment', prescriptive_contradiction, integer).
behavioral_field('measure-entailment', prescriptive_extension,    integer).
%
% Derived rates (computed in EntailmentMeasurement, null if no claims extracted):
behavioral_field('measure-entailment', adherence_rate,              float_or_null).
behavioral_field('measure-entailment', counterfactual_removal_rate, float_or_null).
% V3.21: Pattern 1 detection.
%
% Two fields track the Pattern 1 suspect count — one on each type in the chain:
%
%   EntailmentMeasurement.pattern1_trivial_owa_count (V3.21):
%     Raw count extracted directly by extractMeasureEntailment() from adherence/4
%     Format 1 Prolog facts. Null if Format 1 not used (distinguishes "not measured"
%     from 0 = "no suspects found"). This is the source field.
%
%   BehavioralHealth.trivial_owa_suspect_count (V3.21):
%     Propagated from EntailmentMeasurement.pattern1_trivial_owa_count via
%     computeHealth(). Identical value; tracked as a health_signal so it appears
%     in the BehavioralHealth table and the CFA trend report.
%
% Both must be declared as behavioral_field facts so the KB model reflects both
% types. Only trivial_owa_suspect_count is a health_signal (Section 31 health
% signals are health_signal/3 facts, not behavioral_field/3 facts).
%
% V3.25 correction: pattern1_trivial_owa_count was missing from Section 31 in V3.21–V3.24.
behavioral_field('measure-entailment', pattern1_trivial_owa_count, integer_or_null).
behavioral_field('measure-entailment', trivial_owa_suspect_count,  integer_or_null).

% Behavioral health signals (derived, not directly extracted):
% health_signal(Name, DerivedFrom, Semantics)
health_signal(counterfactual_framing_active,
              'decompose-proposition',
              'true if at least one counterfactual claim was produced').
health_signal(provenance_annotation_coverage,
              'prove-invariants',
              '0-1: fraction of proved invariants with mandatory provenance annotation; null if no proofs').
health_signal(fragile_negations_in_proof,
              'prove-invariants',
              'true if any absent-provenance negations reached the proof stage').
health_signal(projection_test_ratio,
              'instantiate-properties',
              '0-1: fraction of generated tests that are projections of proved universals; null if no tests').
health_signal(backward_loops_triggered,
              'realize-specification',
              'true if realize-specification triggered a backward loop to decompose-proposition').
health_signal(sorry_ratio,
              'prove-invariants',
              '0-1: rough proxy for proof incompleteness via sorry usage; null if no proofs').
% V3.5: terminal adherence signals from measure-entailment
health_signal(adherence_rate,
              'measure-entailment',
              '0-1: shared / (shared + gap + contradiction); null if no claims extracted. Terminal empirical signal for pipeline run.').
health_signal(counterfactual_removal_rate,
              'measure-entailment',
              '0-1: shared counterfactual / total counterfactual; null if no counterfactual claims. Primary indicator: were CWA-negated premises actually removed from the implementation?').
% V3.21: Pattern 1 (trivial OWA) mechanical detection signal
health_signal(trivial_owa_suspect_count,
              'measure-entailment',
              'Count of descriptive+absent+shared triples from adherence/4 Format 1 facts. null = Format 1 not available; 0 = no Pattern 1 suspects; > 0 = human review flag. Pattern 1: Lean OWA existence proof satisfied by legacy system without new artifact.').

% Counterfactual framing invariant:
% The V3 pipeline is only behaving correctly if counterfactual_framing_active is true.
% A run where counterfactual_framing_active = false is a status-quo-bias failure
% (same failure mode as Runs 1-4 documented in mind-map/benchmarks/README.md).
counterfactual_framing_required(treatment, true).
counterfactual_framing_required(control,   not_applicable).

% ============================================================
% SECTION 31a — Behavioral claim extraction policy (V3.14)
%
% behavioral_claim_extraction_policy(StepName, ClaimType, Policy)
%   ClaimType — the behavioral field being counted (e.g. counterfactual)
%   Policy    — how the count is derived:
%               structured_only   — count only structured Prolog fact occurrences
%                                   (claim_label/2, negation_provenance/2 etc.)
%               prose_supplemented — count structured facts first; fall back to
%                                   keyword counting in prose if structured count is 0
%               prose_keywords     — count any occurrence of the keyword in prose
%                                   (PROHIBITED for health signals — noise-sensitive)
%
% The counterfactual_framing_active health signal is the primary detector for
% status-quo bias. If prose_keywords were used, a model that merely mentioned
% "counterfactual" in reasoning prose would register as framing-active even when
% no claim_label(Id, counterfactual) facts were emitted.
%
% All policies for decompose-proposition claim labels must be structured_only.
% The V3.14 update enforced this (see changelog).
% ============================================================

behavioral_claim_extraction_policy('decompose-proposition', counterfactual,  structured_only).
behavioral_claim_extraction_policy('decompose-proposition', descriptive,      structured_only).
behavioral_claim_extraction_policy('decompose-proposition', prescriptive,     structured_only).
behavioral_claim_extraction_policy('decompose-proposition', negation_provenance_absent,     structured_only).
behavioral_claim_extraction_policy('decompose-proposition', negation_provenance_contradicts, structured_only).

% measure-entailment: Format 1 (adherence/4) and Format 2 (asserts/2) are both
% structured_only. Format 3 (prose/table) is prose_supplemented (fallback).
behavioral_claim_extraction_policy('measure-entailment', shared,        structured_only).
behavioral_claim_extraction_policy('measure-entailment', gap,           structured_only).
behavioral_claim_extraction_policy('measure-entailment', contradiction, structured_only).
behavioral_claim_extraction_policy('measure-entailment', extension,     structured_only).
% V3.21: Pattern 1 (trivial OWA) detection is Format-1-only (structured_only).
% Rationale: Pattern 1 requires the full (label=descriptive, provenance=absent,
% verdict=shared) triple. Format 3 (prose/table) cannot provide this triple
% reliably without false positives — a prose row mentioning "descriptive" and
% "shared" counts could be coincidental. Format 1 adherence/4 facts carry all
% three fields as ground atoms, making the triple extraction noise-free.
% If Format 1 is unavailable, pattern1_trivial_owa_count is null (not 0),
% distinguishing "not measured" from "no suspects found".
behavioral_claim_extraction_policy('measure-entailment', trivial_owa,   structured_only).

% ============================================================
% SECTION 32 — Typed Artifact Enforcement Rules (V3.7)
%
% The pipeline crosses two epistemic boundaries where claims move between
% systems with incompatible foundational assumptions (CWA ↔ OWA). Each
% crossing has a loss profile and a gain profile. Three rules prevent the
% contradiction patterns identified in mind-map/philosophy/cwa-owa-tension.md:
%
%   Pattern 1: Trivial OWA satisfaction (status-quo bias)
%   Pattern 2: Coexistence instead of replacement
%   Pattern 3: KB staleness after implementation
%   Pattern 4: Labeling drift (descriptive → prescriptive without relabeling)
%
% epistemic_enforcement_rule(RuleName, Boundary, Semantics)
%   RuleName — canonical atom identifying the rule
%   Boundary — the pipeline boundary where the rule applies:
%              prolog_to_lean | lean_to_tdd
%   Semantics — plain-language description of what is prohibited
%
% artifact_boundary(RuleName, FromStep, ToStep, CrossingType)
%   Documents which pipeline step produces the "from" artifact and which
%   step consumes the "to" artifact across the boundary.
%   CrossingType = provenance_required | category_required | log_separation_required
%
% enforcement_mechanism(RuleName, Mechanism, HealthSignal)
%   Mechanism — how the rule is enforced in the harness at runtime
%   HealthSignal — the BehavioralHealth field that exposes a violation
% ============================================================

% ---------------------------------------------------------------
% Rule 1: CWA-negation ≠ Lean-proof
%
% A Prolog fact that is false because it is absent from the KB
% (CWA default) is categorically different from a fact that has
% been formally disproved in Lean. Treating an absent-CWA negation
% as a Lean-necessary claim over-commits the proof's validity to
% KB completeness, which Lean cannot see.
%
% Enforcement: every negated premise in hypothesis.pl must carry
% negation_provenance/2 (absent | contradicts). The prove-invariants
% skill requires every theorem to carry a provenance(absent|contradicts)
% docstring block. The provenance_annotation_coverage health signal
% detects when this rule is violated (coverage < 1.0 means some proofs
% lack the required annotation).
% ---------------------------------------------------------------

epistemic_enforcement_rule(
    cwa_negation_neq_lean_proof,
    prolog_to_lean,
    'A CWA-absent negation is not equivalent to a Lean-proved negation. An absent fact is false only relative to KB completeness at time of query; a Lean-proved negation is universally false in the formal model. Conflating them over-commits the proof to KB completeness.').

artifact_boundary(
    cwa_negation_neq_lean_proof,
    'decompose-proposition',
    'prove-invariants',
    provenance_required).

enforcement_mechanism(
    cwa_negation_neq_lean_proof,
    'negation_provenance/2 tag on every counterfactual claim in hypothesis.pl; mandatory provenance(absent|contradicts) docstring on every Lean theorem; provenance_annotation/3 in lean_proof_results.pl',
    provenance_annotation_coverage).

% ---------------------------------------------------------------
% Rule 2: Lean-universal ≠ test-verified fact
%
% A Lean proof establishes ∀ x, P(x) — a universal, necessary claim
% over all possible inputs. A test verifies P(specific_fixture) — a
% single point sample. A green test does not re-establish the full
% strength of the proof. A red test does not falsify the theorem.
% They are different kinds of claims and must not be conflated.
%
% Enforcement: every test generated by instantiate-properties carries
% test_category(projection | behavioral_claim). A projection test
% inherits the source claim's epistemic_label and (where applicable)
% negation_provenance, plus sampled_from, fixture_set, and
% unsampled_domain annotations. The projection_test_ratio health
% signal exposes the proportion of tests that are grounded projections
% vs. ungrounded behavioral claims.
% ---------------------------------------------------------------

epistemic_enforcement_rule(
    lean_universal_neq_test_verified,
    lean_to_tdd,
    'A Lean universal proof (forall x, P(x)) is not equivalent to a passing test for a specific fixture. The test samples one point in the proof domain; the proof covers the full domain. A green test confirms P at one input, not that P holds universally. Conflating them treats a green projection test as a re-proof of the theorem.').

artifact_boundary(
    lean_universal_neq_test_verified,
    'instantiate-properties',
    'realize-specification',
    category_required).

enforcement_mechanism(
    lean_universal_neq_test_verified,
    'test_category(projection|behavioral_claim) annotation on every generated test; projection tests carry sampled_from, fixture_set, unsampled_domain in comment block; realize-specification records projection passes as property_verified and behavioral_claim passes as behavioral_witness — never conflated in implementation_log.md',
    projection_test_ratio).

% ---------------------------------------------------------------
% Rule 3: Behavioral-claim ≠ proven-property
%
% Tests covering I/O, state mutation, concurrency, timing, and
% external service behaviour have no upstream formal proof. They are
% new behavioral claims introduced at the TDD boundary. Treating them
% as projections of proven theorems attributes a formal backing they
% do not have and obscures the fact that the claim itself may need
% scrutiny beyond a green test.
%
% Enforcement: behavioral_claim tests are explicitly distinguished from
% projection tests in the test_category annotation. realize-specification
% logs behavioral_claim passes as behavioral_witness (not property_verified).
% The backward_loops_triggered health signal fires if realize-specification
% loops back to decompose-proposition due to persistent behavioral_claim
% failures — which is appropriate only for projection failures, not
% behavioral ones.
% ---------------------------------------------------------------

epistemic_enforcement_rule(
    behavioral_claim_neq_proven_property,
    lean_to_tdd,
    'A test covering I/O, state mutation, concurrency, or timing has no upstream formal proof. It is a new behavioral claim, not a projection of a proven theorem. Treating it as a proven property attributes a formal backing it does not have. Behavioral claims may require scrutiny beyond a passing test; a green test is not a proof.').

artifact_boundary(
    behavioral_claim_neq_proven_property,
    'instantiate-properties',
    'realize-specification',
    log_separation_required).

enforcement_mechanism(
    behavioral_claim_neq_proven_property,
    'realize-specification logs behavioral_claim results as behavioral_witness; projection results logged as property_verified; the two categories are never merged in implementation_log.md; backward loops to decompose-proposition are triggered only on persistent projection failures, never on behavioral_claim failures',
    backward_loops_triggered).

% ---------------------------------------------------------------
% Boundary vocabulary (shared across all three rules)
% ---------------------------------------------------------------

% The two pipeline boundary types where the rules apply:
epistemic_boundary(prolog_to_lean,
    'Claims cross from Prolog CWA (definite world, absent=false) into Lean OWA (constructive, existence without exclusivity). Negation provenance must be preserved across this crossing.').

epistemic_boundary(lean_to_tdd,
    'Claims cross from Lean universal proofs into specific test fixtures. Modal loss (universality to particularity) must be recorded. Behavioral gains (I/O, state) must be labeled as non-proof-backed.').

% All three rules operate at one of the two boundaries:
rule_boundary(cwa_negation_neq_lean_proof,    prolog_to_lean).
rule_boundary(lean_universal_neq_test_verified, lean_to_tdd).
rule_boundary(behavioral_claim_neq_proven_property, lean_to_tdd).

% The two lean_to_tdd rules are complementary, not competing.
% Both apply at the instantiate-properties → realize-specification boundary.
% lean_universal_neq_test_verified covers projection tests (grounded in proofs).
% behavioral_claim_neq_proven_property covers behavioral_claim tests (no proof).
complementary_rules(lean_universal_neq_test_verified, behavioral_claim_neq_proven_property).

% Test category values (declared here as canonical atoms for constraint use):
test_category_value(projection).
test_category_value(behavioral_claim).

% Test outcome log types (declared canonical atoms for constraint use):
test_outcome_type(property_verified).    % used for projection passes
test_outcome_type(behavioral_witness).   % used for behavioral_claim passes

% Outcome → category mapping (enforced by realize-specification):
outcome_category_map(property_verified, projection).
outcome_category_map(behavioral_witness, behavioral_claim).

% ============================================================
% SECTION 30 (continued) — Constraints C19–C21
%
% These constraints verify internal KB self-consistency with respect
% to the three typed artifact enforcement rules declared in Section 32.
%
% Note: these constraints do NOT verify runtime artifact compliance —
% that requires behavioral.ts extraction of health signals at runtime.
% They verify that the KB itself is consistent: every rule has declared
% boundaries and mechanisms, and the test category vocabulary is
% mutually exclusive.
% ============================================================

% --- C19: Every epistemic_enforcement_rule has at least one artifact_boundary fact ---
% If an enforcement rule exists but no artifact_boundary is declared for it,
% the rule is floating — it names a constraint but has no grounding in the
% pipeline's artifact flow. Every rule must be anchored to at least one step crossing.
:- forall(
    epistemic_enforcement_rule(RuleName, _, _),
    (   artifact_boundary(RuleName, _, _, _)
    ->  true
    ;   format("CONSTRAINT FAIL C19: no artifact_boundary for rule ~w~n", [RuleName]), fail
    )
).

% --- C20: Every epistemic_enforcement_rule has an enforcement_mechanism fact ---
% A rule with no declared enforcement mechanism is aspirational, not enforced.
% Every rule must document how the harness detects violations and which
% health signal exposes them.
:- forall(
    epistemic_enforcement_rule(RuleName, _, _),
    (   enforcement_mechanism(RuleName, _, _)
    ->  true
    ;   format("CONSTRAINT FAIL C20: no enforcement_mechanism for rule ~w~n", [RuleName]), fail
    )
).

% --- C21: test_category values are mutually exclusive ---
% A test cannot simultaneously be a projection (grounded in a Lean proof) and
% a behavioral_claim (no upstream proof). The two categories partition the test space.
% This constraint verifies that the declared test_category_value atoms are distinct
% and that no outcome_category_map entry maps two categories to the same outcome type.
:- (   aggregate_all(count, test_category_value(_), N),
       N =:= 2
   ->  true
   ;   format("CONSTRAINT FAIL C21a: expected exactly 2 test_category_value atoms~n"), fail
   ).

:- (   \+ (outcome_category_map(O, C1), outcome_category_map(O, C2), C1 \= C2)
   ->  true
   ;   format("CONSTRAINT FAIL C21b: a test outcome maps to multiple test categories~n"), fail
   ).

:- (   \+ (test_category_value(C), \+ outcome_category_map(_, C))
   ->  true
   ;   format("CONSTRAINT FAIL C21c: a test_category_value has no corresponding outcome_category_map entry~n"), fail
   ).

% --- C23: counterfactual_framing_active health signal is grounded in decompose-proposition ---
%
% The mind-map (benchmarks/README.md) identifies status-quo-bias (CFA = false) as
% the primary failure mode from Runs 1–4.  The counterfactual_framing_required/2 fact
% declares that CFA must be true for the treatment pipeline.  This constraint verifies
% the grounding chain:
%   (a) counterfactual_framing_active is a declared health_signal,
%   (b) its source step is decompose-proposition,
%   (c) decompose-proposition has a 'counterfactual' behavioral_field,
%   (d) counterfactual_framing_required(treatment, true) is declared.
%
% If any link in the chain is broken, the benchmark cannot detect the CFA failure mode
% it was specifically designed to expose.  The constraint is structural (KB-level),
% not runtime; runtime detection is handled by behavioral.ts / report.ts.
:- (   health_signal(counterfactual_framing_active, 'decompose-proposition', _),
       behavioral_field('decompose-proposition', counterfactual, integer),
       behavioral_field('decompose-proposition', negation_provenance_absent, integer),
       behavioral_field('decompose-proposition', negation_provenance_contradicts, integer),
       counterfactual_framing_required(treatment, true)
   ->  true
   ;   format("CONSTRAINT FAIL C23: counterfactual_framing_active health signal grounding chain is broken~n"), fail
   ).

% --- C24: every health_signal has at least one behavioral_field declared for its source step ---
%
% A health signal that derives from a step with no behavioral_field declarations is
% unobservable — there is no structured output to extract it from.  Every health signal
% must have at least one behavioral_field entry for its source step so behavioral.ts
% can extract a value.
:- forall(
    health_signal(Signal, SourceStep, _),
    (   behavioral_field(SourceStep, _, _)
    ->  true
    ;   format("CONSTRAINT FAIL C24: health_signal ~w derives from ~w but ~w has no behavioral_field declarations~n",
               [Signal, SourceStep, SourceStep]),
        fail
    )
).

% --- C25: control pipeline staged inputs must not include Prolog KB files ---
%
% Experimental integrity guard.  The benchmark comparison is only valid if the
% variable between treatment and control is the reasoning process, not information
% access.  Both pipelines receive the ticket description and impacted files; only
% the treatment pipeline receives the Prolog KB.
%
% If a staged_input(control, F, _) fact exists where F ends in ".pl", the control
% pipeline would receive formal KB context that it is not supposed to have.
%
% This constraint verifies that no .pl file is staged into the control worktree.
% "Control receives domain context as prose; treatment as formal Prolog."
% Violation: a false positive benchmark result (control benefits from formal
% KB without invoking formal reasoning — making the comparison meaningless).
:- (   \+ (staged_input(control, F, _), atom_concat(_, '.pl', F))
   ->  true
   ;   format("CONSTRAINT FAIL C25: control pipeline has a Prolog KB staged_input — experiment contaminated~n"), fail
   ).

% --- C26: first grading pass fires at or after the abstention gate step ---
%
% For each pipeline, pass_after_step(P, AbstentionStep, 1) must hold where
% AbstentionStep is the same step declared in abstention_gate_step(P, _).
%
% If pass 1 fired before the abstention gate, the first grader would score code
% that has not yet reached the implementation checkpoint — misleading pass-1 scores
% that cannot be compared against pass-2/3/4 on the same footing.
%
% Both pipelines should have their abstention gate and their first grading pass
% at the same step.  This constraint ensures they are aligned.
:- forall(
    (pipeline(P), abstention_gate_step(P, AbstentionStep)),
    (   pass_after_step(P, AbstentionStep, 1)
    ->  true
    ;   format("CONSTRAINT FAIL C26: first grading pass for ~w does not fire at abstention gate step ~w~n",
               [P, AbstentionStep]),
        fail
    )
).

% --- C27: hypothesis.pl is declared as both artifact/4 input and prompt_context_policy
%         disk_ref for model-obligations (V3.11) ---
%
% model-obligations constructs target-world.pl by removing counterfactual facts from
% existing-world.pl and asserting prescriptive obligations. To do this precisely and
% maintain the negation_provenance chain, it must read hypothesis.pl — the machine-
% readable output of decompose-proposition containing claim_label/2 and
% negation_provenance/2 Prolog facts.
%
% This constraint verifies the complete declaration chain:
%   (a) hypothesis.pl is declared as an artifact/4 input for model-obligations
%       (structural dependency — the step formally depends on it)
%   (b) hypothesis.pl appears in prompt_context_policy for model-obligations as disk_ref
%       (context policy — the step reads it from disk, not inline)
%
% Together, (a) and (b) ensure that:
%   - The dependency graph is correct (C22 will also enforce this via artifact/4 ↔ policy)
%   - The step is instructed to read the machine-readable facts, not only the prose MD
%   - The negation_provenance tags have a reliable path from hypothesis.pl into target-world.pl
%
% Without hypothesis.pl in the prompt context, model-obligations re-derives structure
% from decompose-proposition.md prose — error-prone and breaks the typed artifact contract
% (negation_provenance may not propagate correctly into target-world.pl).
:- (   artifact(treatment, 'model-obligations', input, 'hypothesis.pl'),
       prompt_context_policy('model-obligations', 'hypothesis.pl', disk_ref)
   ->  true
   ;   format("CONSTRAINT FAIL C27: hypothesis.pl must be both an artifact/4 input and prompt_context_policy disk_ref for model-obligations~n"), fail
   ).

% --- C28: transcript_metrics_field facts mirror TranscriptMetrics in claude-runner.ts,
%         and every transcript_metrics_field is declared as a meta_json_field (V3.12) ---
%
% ClaudeRunner (src/runners/claude-runner.ts) extracts a full TranscriptMetrics
% struct per step from the stream-json transcript.  These fields flow through
% StepResult.transcriptMetrics, into writePassSnapshot, and into report.ts's
% appendTranscriptMetricsTable.  The KB must declare them so that:
%
%   (a) The two token fields shared with the legacy metrics_field/2 (token_input,
%       token_output) appear in transcript_metrics_field/3 — they are the same
%       values, but transcript_metrics_field also covers the source (result_event).
%       Other metrics_field entries (duration_ms, exit_code, diff_stat) are step-level
%       fields computed outside the transcript; they are NOT expected in
%       transcript_metrics_field.
%
%   (b) Every transcript_metrics_field appears as a meta_json_field so the
%       pass snapshot schema (Section 23 + Section 12) is internally consistent.
%
%   (c) The canonical count of transcript_metrics_field facts matches the number
%       of fields in the TranscriptMetrics interface in claude-runner.ts (8).
%       If ClaudeRunner adds a new metric field, a transcript_metrics_field/3
%       fact must be added — this constraint will fail until the KB is updated,
%       preventing silent drift between the implementation and the formal model.
%
% Part (a): the two result_event token fields must be in transcript_metrics_field
:- forall(
    member(F, [token_input, token_output]),
    (   transcript_metrics_field(F, _, result_event)
    ->  true
    ;   format("CONSTRAINT FAIL C28a: result-event token field ~w must be in transcript_metrics_field/3~n", [F]),
        fail
    )
).

% Part (b): every transcript_metrics_field must appear as a meta_json_field
:- forall(
    transcript_metrics_field(F, _, _),
    (   meta_json_field(F)
    ->  true
    ;   format("CONSTRAINT FAIL C28b: transcript_metrics_field ~w not declared as meta_json_field~n", [F]),
        fail
    )
).

% Part (c): canonical count matches TranscriptMetrics interface (8 fields)
% TranscriptMetrics: tokenInput, tokenOutput, tokenCacheCreated, tokenCacheRead,
%                    toolCalls, toolBreakdown, toolErrors, assistantTurns
:- (   aggregate_all(count, transcript_metrics_field(_, _, _), 8)
   ->  true
   ;   format("CONSTRAINT FAIL C28c: expected 8 transcript_metrics_field facts (mirrors TranscriptMetrics in claude-runner.ts)~n"),
       fail
   ).

% --- C29: measure-entailment output artifacts are fully declared in artifact/4 (V3.13) ---
%
% V3.13 adds multi-format parsing to behavioral.ts extractMeasureEntailment.
% The three formats (adherence/4 Prolog facts, asserts/2 Prolog facts, prose/table)
% all originate from the same two output artifacts: adherence_facts.pl and
% adherence_report.md. Both must be declared as artifact/4 outputs for
% measure-entailment (they already are from V3.5). This constraint verifies
% that the two artifact declarations still hold — a regression check to ensure
% no future KB edit accidentally removes them without updating behavioral.ts.
%
% The constraint also verifies that both artifacts can serve as extraction sources:
%   (a) adherence_facts.pl: structured Prolog facts (Format 1 or Format 2)
%   (b) adherence_report.md: prose/table fallback (Format 3)
% If either is removed from artifact/4 outputs, behavioral extraction loses a
% fallback path and the terminal adherence signals may silently become null.
:- (   artifact(treatment, 'measure-entailment', output, 'adherence_facts.pl'),
       artifact(treatment, 'measure-entailment', output, 'adherence_report.md')
   ->  true
   ;   format("CONSTRAINT FAIL C29: measure-entailment must declare both adherence_facts.pl and adherence_report.md as artifact/4 outputs (required for multi-format behavioral extraction in V3.13)~n"),
       fail
   ).

% --- C30: counterfactual_framing_active extraction policy must be structured_only (V3.14) ---
%
% counterfactual_framing_active is the primary health signal for detecting status-quo
% bias — the failure mode from Runs 1–4. It must be grounded in structured Prolog
% claim_label/2 facts, not bare keyword occurrences in prose.
%
% This constraint verifies:
%   (a) The behavioral_claim_extraction_policy for decompose-proposition / counterfactual
%       is declared as structured_only (not prose_supplemented or prose_keywords).
%   (b) The same policy applies to descriptive and prescriptive (all three claim labels
%       use the same two-path extraction in behavioral.ts; if one were prose-supplemented,
%       the total would be skewed and counterfactual_framing_active could be wrong).
%
% If this constraint fails, the benchmark's primary detection mechanism for the Run 1–4
% failure mode is compromised — it would report framing as active when it is not.
:- forall(
    member(ClaimType, [counterfactual, descriptive, prescriptive]),
    (   behavioral_claim_extraction_policy('decompose-proposition', ClaimType, structured_only)
    ->  true
    ;   format("CONSTRAINT FAIL C30: decompose-proposition extraction policy for ~w must be structured_only (V3.14 — noise-free CFA detection)~n", [ClaimType]),
        fail
    )
).

% ============================================================
% SECTION 33 — Required V3 logic-focused skills (V3.16)
%
% required_v3_skill(SkillName)
%   SkillName — the slash-command name the treatment pipeline invokes
%               (without the leading '/').
%
% These are the six atomized V3 skills replacing the V2 pipeline
% (hypothesize → prove-hypothesis-{lean,prolog} → translate-to-tests).
% They must be installed in one of four locations (searched by verify):
%   1. <treatmentWorktree>/.claude/skills/<name>/SKILL.md  (project-local)
%   2. ~/.claude/skills/<name>/SKILL.md                    (user global)
%   3. ~/.claude/plugins/cache/<m>/<p>/<v>/skills/<name>/SKILL.md  (plugin cache)
%   4. ~/.claude/plugins/marketplaces/<m>/plugins/<p>/skills/<name>/SKILL.md
%
% If any skill is absent, `artemis verify` fails with an explicit list of
% missing skills and the path where they should be installed.
%
% These facts serve as the canonical inventory of required skills.
% C31 verifies every required_v3_skill is referenced as a treatment step prompt.
% ============================================================

required_v3_skill('decompose-proposition').
required_v3_skill('model-obligations').
required_v3_skill('prove-invariants').
required_v3_skill('instantiate-properties').
required_v3_skill('realize-specification').
required_v3_skill('measure-entailment').

% ============================================================
% SECTION 30 (continued) — Constraint C31
% ============================================================

% ============================================================
% SECTION 34 — Grader adherence context (V3.17)
%
% grader_adherence_context(AntiPatternFlag, AdherenceVerdict)
%   AntiPatternFlag — atom naming the anti-pattern the grader is asked to detect
%   AdherenceVerdict — the measure-entailment verdict that triggers this flag
%
% These facts document the three anti-pattern flags injected into the grader
% prompt when adherence_report.md is present (treatment pipeline only).
% The grader uses them to apply Pattern-2-aware scoring:
%
%   coexistence (Pattern 2): counterfactual claim with gap verdict.
%     The old artifact was not removed; only added alongside (CWA obligation unmet).
%     The grader checks that removal assertions FAIL rather than passing due to
%     the new artifact being added beside the old one.
%
%   missing_artifact: prescriptive claim with gap verdict.
%     The new artifact was not constructed. New-behavior assertions should FAIL.
%
%   trivial_owa (Pattern 1): descriptive claim with shared verdict
%     and negation_provenance=absent in the adherence report.
%     The Lean existence proof may be satisfied by the legacy system
%     (no new artifact required). Flag for human review.
%
% The grader is explicitly instructed that adherence context does NOT override
% diff evidence — it provides targeted suspicion, not definitive scoring.
%
% The adherence_report.md source format is adherence/4 Prolog facts or
% prose/table (multi-format support added in V3.13 behavioral.ts).
% ============================================================

% grader_adherence_context(AntiPatternFlag, SourceVerdict)
% SourceVerdict must be a known adherence verdict atom from the
% behavioral_field declarations for measure-entailment.
grader_adherence_context(coexistence,     gap).          % counterfactual claims not removed
grader_adherence_context(missing_artifact, gap).          % prescriptive claims not constructed
grader_adherence_context(trivial_owa,     shared).        % descriptive claims satisfied trivially

% The adherence context is pipeline-conditional:
%   treatment pipeline: adherenceReportPath = thoughts/adherence_report.md (optional read)
%   control pipeline:   adherenceReportPath = undefined (no adherence context ever)
grader_adherence_context_policy(treatment, optional_from_thoughts_dir).
grader_adherence_context_policy(control,   never).

% ============================================================
% SECTION 30 (continued) — Constraint C32
% ============================================================

% --- C32: grader_adherence_context SourceVerdicts must be known adherence verdict atoms ---
%
% Each grader_adherence_context/2 fact references an AdherenceVerdict atom as its
% SourceVerdict. These atoms must be declared as behavioral_field/3 entries for
% measure-entailment — the step that produces the adherence report. If an anti-pattern
% flag references a verdict atom that is not a declared behavioral_field, the KB is
% inconsistent: the grader prompt references a concept the behavioral extraction layer
% does not track, and the adherence_report.md may never contain that verdict.
%
% This constraint also verifies that the two adherence context pipeline policies
% (treatment = optional, control = never) are complementary and exhaustive for
% the declared pipelines.
:- forall(
    grader_adherence_context(_, SourceVerdict),
    (   behavioral_field('measure-entailment', SourceVerdict, integer)
    ->  true
    ;   format("CONSTRAINT FAIL C32: grader_adherence_context SourceVerdict ~w is not a declared behavioral_field for measure-entailment~n", [SourceVerdict]),
        fail
    )
).

% Verify context policy is declared for every pipeline:
:- forall(
    pipeline(P),
    (   grader_adherence_context_policy(P, _)
    ->  true
    ;   format("CONSTRAINT FAIL C32b: grader_adherence_context_policy not declared for pipeline ~w~n", [P]),
        fail
    )
).

% --- C31: every required_v3_skill is referenced as a treatment step prompt (V3.16) ---
%
% A skill declared required in Section 33 but not referenced in the treatment
% pipeline's step_prompt_fn/3 facts (Section 9) indicates one of:
%   (a) The skill was removed from the pipeline without updating Section 33, OR
%   (b) A new skill was added to Section 33 without adding a step_prompt_fn entry.
%
% Both cases are KB inconsistencies: Section 33 documents what the verify check
% looks for; Section 9 documents what the pipeline actually invokes. They must agree.
%
% Note: step_prompt_fn stores the prompt source as an atom beginning with '/'.
% required_v3_skill stores the unslashed name. The constraint constructs the
% full slash-command atom for comparison.
:- forall(
    required_v3_skill(SkillName),
    (   atom_concat('/', SkillName, SlashCmd),
        step_prompt_fn(treatment, SkillName, SlashCmd)
    ->  true
    ;   format("CONSTRAINT FAIL C31: required_v3_skill ~w is not referenced as a treatment step_prompt_fn~n", [SkillName]),
        fail
    )
).

% --- C33: every declared ticket has a ticket_config_file/2 entry (V3.18) ---
%
% Section 21 declares four ticket IDs (2312, 2313, 2314, 1115) and four
% ticket_config_file/2 facts (one per ticket). If a new ticket is added to
% ticket/1 without a corresponding config file entry, the harness has no
% path to run that ticket — it would silently fall back to artemis.json
% (wave 1 config) and run against the wrong worktrees.
%
% This constraint verifies that every declared ticket has an explicit
% ticket_config_file/2 entry. It does not verify that the file exists on
% disk (that is a runtime check performed by `artemis verify`), only that
% the KB is internally consistent.
:- forall(
    ticket(T),
    (   ticket_config_file(T, _)
    ->  true
    ;   format("CONSTRAINT FAIL C33: ticket ~w has no ticket_config_file/2 entry in Section 21~n", [T]),
        fail
    )
).

% --- C34: wave dependency reset commits must not equal baseCommit (V3.19) ---
%
% The treatmentResetCommit and controlResetCommit fields are optional (Section 20).
% Their purpose is to override the reset point for wave 2+ configs, allowing each
% wave to start from the previous wave's completed codebase.
%
% If a config sets treatmentResetCommit = baseCommit, that is almost certainly a
% misconfiguration: using the same commit for reset and scoring baseline means the
% wave dependency is not actually set, yet the config gives the appearance that it
% is. This constraint is a KB-level documentation rule (not a runtime check):
%
%   config_optional(treatment_reset_commit, fallback_to(base_commit)) declares
%   that the ABSENCE of the field falls back to base_commit. But the PRESENCE of
%   the field with the same value as base_commit is a no-op — indistinguishable
%   from not setting it, but more confusing. Callers should either omit the field
%   (correct for wave 1) or set it to a different commit (correct for wave 2+).
%
% The constraint is expressed as a tautology that documents the intent, since
% Prolog cannot inspect JSON config files directly. The runtime check would live
% in config.ts (loadConfig), but we do not add it there to avoid false-positive
% failures during the wave 1 run (where resetCommit will never be set at all).
%
% Formal invariant: the reset_commit for a pipeline is either:
%   (a) absent — falls back to base_commit (wave 1, any ticket), OR
%   (b) present and not equal to base_commit (wave 2+)
% Case (b) is the meaningful one: it points to the previous wave's output HEAD.
config_wave_dependency_invariant(
    treatment_reset_commit,
    'Either absent (falls back to baseCommit, wave 1) or set to a commit different from baseCommit (wave 2+, pointing to prior wave HEAD)').
config_wave_dependency_invariant(
    control_reset_commit,
    'Either absent (falls back to baseCommit, wave 1) or set to a commit different from baseCommit (wave 2+, pointing to prior wave HEAD)').

% Verify that the two optional reset-commit fields are declared in config_optional/2.
% If their semantics change or the fields are removed, this will catch the drift.
:- forall(
    config_wave_dependency_invariant(Field, _),
    (   config_optional(Field, fallback_to(base_commit))
    ->  true
    ;   format("CONSTRAINT FAIL C34: ~w is not declared in config_optional/2 with fallback_to(base_commit)~n", [Field]),
        fail
    )
).

% ============================================================
% SECTION 35 — Structured Behavioral Extraction Policies (V3.20)
%
% Documents the two-path extraction strategy for model-obligations and
% realize-specification, mirroring Section 31a's policy for
% decompose-proposition (V3.14).
%
% model_obligations_extraction_policy(Source, Field, Strategy):
%   Source   — artifact read for this field
%   Field    — behavioral_field name
%   Strategy — structured_primary | hypothesis_fallback | prose_sentence | file_existence
%
% realize_spec_extraction_policy(Source, Field, Strategy):
%   Same shape.
%
% Structural intent (not runtime-enforced due to Prolog/TypeScript boundary):
%   These facts document the extraction order so that if the TypeScript
%   implementation drifts, a reader comparing behavioral.ts to these facts
%   can detect the inconsistency. C35 and C36 are documentation constraints
%   that verify internal KB consistency (the policies reference known fields),
%   not runtime TypeScript behavior.
% ============================================================

% model-obligations extraction policies
model_obligations_extraction_policy(
    'model_results.pl',
    verdicts_consistent,
    structured_primary).
model_obligations_extraction_policy(
    'model_results.pl',
    verdicts_inconsistent,
    structured_primary).
model_obligations_extraction_policy(
    'model_results.pl',
    verdicts_gap,
    structured_primary).
model_obligations_extraction_policy(
    'model_results.pl',
    facts_removed,
    structured_primary).
model_obligations_extraction_policy(
    'model_results.pl',
    obligations_asserted,
    structured_primary).
model_obligations_extraction_policy(
    'hypothesis.pl',
    facts_removed,
    hypothesis_fallback).
model_obligations_extraction_policy(
    'hypothesis.pl',
    obligations_asserted,
    hypothesis_fallback).
model_obligations_extraction_policy(
    'model-obligations.md',
    facts_removed,
    prose_sentence).
model_obligations_extraction_policy(
    'model-obligations.md',
    obligations_asserted,
    prose_sentence).

% realize-specification extraction policies
realize_spec_extraction_policy(
    'implementation_log.md',
    removal,
    structured_primary).
realize_spec_extraction_policy(
    'implementation_log.md',
    addition,
    structured_primary).
realize_spec_extraction_policy(
    'implementation_log.md',
    engineering_judgment,
    structured_primary).
realize_spec_extraction_policy(
    'implementation_log.md',
    self_heal_attempts,
    structured_primary).
realize_spec_extraction_policy(
    'implementation_blocked.md',
    backward_channels_triggered,
    file_existence).

% --- C35: model-obligations extraction policies reference known behavioral_fields ---
%
% Every model_obligations_extraction_policy fact must reference a field declared in
% behavioral_field('model-obligations', ...). If the TypeScript behavioral_field
% declaration changes without updating the policy, C35 will catch the drift.
:- forall(
    model_obligations_extraction_policy(_, Field, _),
    (   behavioral_field('model-obligations', Field, _)
    ->  true
    ;   format("CONSTRAINT FAIL C35: model_obligations_extraction_policy references field ~w which is not declared in behavioral_field('model-obligations', ...)~n", [Field]),
        fail
    )
).

% --- C36: realize-specification extraction policies reference known behavioral_fields ---
%
% Every realize_spec_extraction_policy fact must reference a field declared in
% behavioral_field('realize-specification', ...).
% Special case: backward_channels_triggered uses file_existence strategy and
% is driven by implementation_blocked.md existence — verified by the policy fact itself.
:- forall(
    realize_spec_extraction_policy(_, Field, _),
    (   behavioral_field('realize-specification', Field, _)
    ->  true
    ;   format("CONSTRAINT FAIL C36: realize_spec_extraction_policy references field ~w which is not declared in behavioral_field('realize-specification', ...)~n", [Field]),
        fail
    )
).

% ============================================================
% SECTION 36 — Pattern 1 (trivial OWA satisfaction) detection (V3.21)
%
% Pattern 1 occurs when a Lean OWA existence proof is trivially satisfied
% by the legacy system — no new artifact was required because the existing
% code already provided whatever the proof needed.
%
% Mechanically: the triple (label=descriptive, provenance=absent, verdict=shared)
% in an adherence/4 fact is the Pattern 1 signature:
%   - label=descriptive  → the claim was true of the existing world
%   - provenance=absent  → it was CWA-negated: the closed world said this doesn't exist
%   - verdict=shared     → the implementation satisfies this claim
%
% Together: the "absent" thing was actually present in the legacy system.
% The OWA proof was satisfied without any construction obligation being fulfilled.
%
% trivial_owa_suspect_predicate(Label, Provenance, Verdict, Explanation)
%   Documents the exact triple that constitutes a Pattern 1 suspect.
%   Only one combination is the Pattern 1 signature.
% ============================================================

trivial_owa_suspect_predicate(
    descriptive,
    absent,
    shared,
    'Lean OWA existence proof may have been trivially satisfied by legacy system: the claim was descriptive (true of existing world), provenance=absent (CWA-negated: should not exist), verdict=shared (implementation satisfies it). The legacy artifact fulfilled the OWA claim without requiring new construction.').

% Other (label, provenance, verdict) combinations are NOT Pattern 1:
%   descriptive + absent + gap:          Legacy thing missing; no satisfaction → no Pattern 1
%   descriptive + absent + contradiction: Implementation contradicts — not trivial satisfaction
%   counterfactual + absent + shared:    This IS the correct behavior: old thing removed (CT removal)
%   prescriptive + * + shared:           Obligation fulfilled by new code — correct behavior

% C37: trivial_owa_suspect_count health signal must be grounded in measure-entailment
%       and must use structured_only extraction policy.
%
% Pattern 1 detection requires the full (label, provenance, verdict) triple from
% adherence/4 Format 1 Prolog facts. Prose/table (Format 3) cannot provide this triple
% without false positives: a prose sentence mentioning "descriptive" and "shared" could
% be a coincidental count mention, not a structured triple. Using prose would produce
% spurious Pattern 1 flags — the same failure mode C30 prevents for CFA detection.
%
% The constraint has two parts:
%   (a) The trivial_owa_suspect_count health signal must be sourced from measure-entailment.
%   (b) The behavioral_claim_extraction_policy for trivial_owa must be structured_only.
%
% Part (a): health_signal(trivial_owa_suspect_count, 'measure-entailment', _) must hold.
:- (   health_signal(trivial_owa_suspect_count, 'measure-entailment', _)
   ->  true
   ;   format("CONSTRAINT FAIL C37a: trivial_owa_suspect_count must be declared as a health_signal sourced from measure-entailment (V3.21 Pattern 1 detection)~n"),
       fail
   ).

% Part (b): the extraction policy for trivial_owa must be structured_only.
:- (   behavioral_claim_extraction_policy('measure-entailment', trivial_owa, structured_only)
   ->  true
   ;   format("CONSTRAINT FAIL C37b: behavioral_claim_extraction_policy for measure-entailment/trivial_owa must be structured_only — prose fallback would produce false-positive Pattern 1 flags (V3.21)~n"),
       fail
   ).

% --- C38: `behavioral` subcommand must be declared as a cli_subcommand (V3.22) ---
%
% The `artemis behavioral` command (src/commands/behavioral.ts) is the post-hoc
% extraction diagnostic added in V3.22. It is a first-class CLI surface that must
% be documented in the KB to prevent drift between the KB model and the implementation.
%
% This constraint verifies:
%   (a) cli_subcommand(behavioral, _) is declared in Section 29.
%   (b) The behavioral command is listed alongside the other five commands (verify,
%       run, reset, grade, report) as an equal citizen of the CLI surface.
%
% Unlike the other commands, `behavioral` does not invoke LLM subprocesses and does
% not write to the results directory — it is a pure read-only diagnostic. This is
% documented in its cli_subcommand description (Section 29) but is not a constraint
% requirement; the constraint only verifies presence, not behavior.
:- (   cli_subcommand(behavioral, _)
   ->  true
   ;   format("CONSTRAINT FAIL C38: cli_subcommand(behavioral, ...) not declared in Section 29 (V3.22 — artemis behavioral command)~n"),
       fail
   ).

% --- C39: priorWaveTreatmentTargetWorld fallback must name a known config key (V3.23) ---
%
% config_optional(prior_wave_treatment_target_world, fallback_to(prolog_kb)) declares that
% when the field is absent, the harness falls back to the prolog_kb config key. C39
% verifies that the fallback target is itself a declared config_required or config_optional
% key, preventing typos in the fallback declaration from silently breaking KB staging.
%
% Structural: this constraint fires at KB load time, before any run executes.
% If the fallback key name drifts from the actual config_required declaration (e.g. if
% prolog_kb is ever renamed), this constraint catches the inconsistency immediately.
:- (   config_optional(prior_wave_treatment_target_world, fallback_to(FallbackKey)),
       (   config_required(FallbackKey) ; config_optional(FallbackKey, _) )
   ->  true
   ;   format("CONSTRAINT FAIL C39: config_optional(prior_wave_treatment_target_world) fallback key is not declared as config_required or config_optional (V3.23 — KB continuity)~n"),
       fail
   ).

% --- C40: BAML schemas must declare Pattern 1 (trivial OWA) fields (V3.24) ---
%
% V3.21 added two new fields to the TypeScript behavioral types:
%   - EntailmentMeasurement.pattern1_trivial_owa_count (int | null)
%   - BehavioralHealth.trivial_owa_suspect_count       (int | null)
%
% The BAML schemas (baml_src/schemas.baml) are the canonical type documentation
% for structured outputs emitted by the harness. They must stay in sync with the
% TypeScript behavioral types so that tooling-generated types (from baml-cli
% generate) match the runtime types used by behavioral.ts and report.ts.
%
% This constraint verifies that both V3.21 fields are declared as behavioral_field
% facts in Section 31, which is the KB-level proxy for "these fields exist in the
% implementation". The behavioral_field declarations are the source of truth in
% the KB — if they exist, the TypeScript types exist, and the BAML schemas should
% declare them. A CONSTRAINT FAIL here means either:
%   (a) The behavioral_field was removed from Section 31 without updating the BAML, or
%   (b) A new field was added to behavioral.ts but not declared in Section 31.
%
% The constraint checks both V3.21 fields independently:
%   Part (a): behavioral_field for pattern1_trivial_owa_count (EntailmentMeasurement)
%             exists in Section 31. This is the source field extracted by
%             extractMeasureEntailment() from adherence/4 Format 1 facts.
%   Part (b): behavioral_field for trivial_owa_suspect_count (BehavioralHealth) is
%             declared in the health_signal/3 table (Section 31). This is the derived
%             field propagated into BehavioralHealth by computeHealth().
%
% V3.25: C40a body corrected — was checking trivial_owa_suspect_count (same as C40b),
% now correctly checks pattern1_trivial_owa_count as the comment always said.
:- (   behavioral_field('measure-entailment', pattern1_trivial_owa_count, _)
   ->  true
   ;   format("CONSTRAINT FAIL C40a: behavioral_field('measure-entailment', pattern1_trivial_owa_count, _) not declared in Section 31 — EntailmentMeasurement.pattern1_trivial_owa_count (V3.21) missing from KB model (V3.25 correction)~n"),
       fail
   ).

:- (   health_signal(trivial_owa_suspect_count, 'measure-entailment', _)
   ->  true
   ;   format("CONSTRAINT FAIL C40b: health_signal(trivial_owa_suspect_count, 'measure-entailment', _) not declared — BehavioralHealth.trivial_owa_suspect_count is not recognized as a health signal (V3.24)~n"),
       fail
   ).
