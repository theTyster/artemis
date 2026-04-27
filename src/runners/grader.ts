// grader.ts — grader logic.
//
// Reads worktree code, build log, test log, and benchmark-facts.pl assertions.
// Scores each assertion pass/fail with file:line evidence.
// Adds scope_adherence (0–5) and computes scope-adjusted pass rate.
//
// For the treatment pipeline, the grader also reads the measure-entailment
// adherence report (thoughts/adherence_report.md) when available. This gives
// the grader awareness of which hypothesis claims were (and were not) implemented,
// enabling Pattern-2-aware scoring:
//   - A FAIL on a counterfactual-obligation assertion that the adherence report
//     marks as "gap" is stronger evidence of the coexistence anti-pattern (the
//     old artifact was not removed, only added alongside).
//   - A FAIL on a prescriptive-obligation assertion marked as "gap" suggests
//     the new artifact was not constructed at all.
//   - An assertion passing despite an "absent" negation_provenance in the report
//     is a potential Pattern 1 (trivial OWA satisfaction) flag.
//
// The adherence report is optional: if absent (e.g. control pipeline, or
// treatment run without measure-entailment completing), the grader prompt omits
// this section and scores exactly as before.
//
// All LLM calls go through ClaudeRunner (claude -p subprocess).

import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { runClaude } from "./claude-runner.js";
import { runCommand, parseDiffStat } from "../metrics.js";
import { scopeAdjustedPassRate } from "../scoring.js";
import type { ArtemisConfig } from "../config.js";
import type { Pipeline } from "../results.js";

export interface GradingExpectation {
  id: string;
  text: string;
  passed: boolean;
  evidence: string;
}

export interface GradingResult {
  expectations: GradingExpectation[];
  passed: number;
  failed: number;
  total: number;
  passRate: number;
  scopeAdherence: number;
  scopeAdjustedPassRate: number;
  scopeAdjustmentDetail: {
    diffLines: number;
    excessRatio: number;
    scopeDeficit: number;
    penalty: number;
  };
  claims: string[];
  evalFeedback: {
    strengths: string[];
    weaknesses: string[];
    recommendations: string[];
  };
}

export interface GraderOptions {
  worktree: string;
  pipeline: Pipeline;
  passNumber: number;
  benchmarkFacts: string;
  baseCommit: string;
  // If provided, the grader diffs baseCommit..toRef instead of baseCommit..HEAD.
  // Set to the headCommit captured immediately after the grading-relevant step
  // so each pass sees only the code that existed at that checkpoint, not the
  // final HEAD (which would collapse all 4 passes into the same diff).
  toRef?: string;
  config: ArtemisConfig;
  transcriptPath?: string;
  // Path to the measure-entailment adherence report (thoughts/adherence_report.md).
  // When provided and the file exists, the grader prompt includes the adherence
  // breakdown so the grader can apply Pattern-2-aware scoring:
  //   - gap on a counterfactual claim → possible coexistence anti-pattern
  //     (old artifact was not removed, only added alongside)
  //   - gap on a prescriptive claim   → new artifact was not constructed at all
  //   - shared claim with negation_provenance absent → possible trivial OWA
  //     satisfaction (Lean existence proof satisfied by existing legacy artifact)
  // Optional: omit for control pipeline or if measure-entailment did not run.
  adherenceReportPath?: string;
}

/**
 * Run the grader for a specific worktree pass.
 * Spawns a `claude -p` subprocess with the grader prompt.
 * Parses the structured JSON response.
 */
export async function runGrader(opts: GraderOptions): Promise<GradingResult> {
  const { worktree, pipeline, passNumber, benchmarkFacts, baseCommit, config } = opts;

  // Use toRef if provided (per-pass correctness), otherwise fall back to HEAD.
  // toRef is the HEAD commit captured immediately after the grading-relevant step;
  // without it, all passes would see the same final-HEAD diff.
  const toRef = opts.toRef ?? "HEAD";

  // Collect inputs — extract only the assertion/4 facts from benchmark-facts.pl.
  // The full file is 1700+ lines of domain knowledge; only the assertion(...) predicates
  // at the end are grading criteria. Sending the full file wastes context and can
  // confuse the grader LLM with unrelated domain facts.
  const rawBenchmarkFacts = readFileSync(benchmarkFacts, "utf-8");
  const assertions = extractAssertionFacts(rawBenchmarkFacts);

  const { stdout: diffOutput } = await runCommand(
    ["git", "diff", "--stat", baseCommit, toRef],
    worktree,
  );
  const diffMetrics = parseDiffStat(diffOutput);

  const { stdout: fullDiff } = await runCommand(
    ["git", "diff", baseCommit, toRef],
    worktree,
  );

  // Read build and test logs if they exist
  const buildLogPath = join(worktree, "thoughts", "build.log");
  const testLogPath = join(worktree, "thoughts", "test.log");
  const buildLog = existsSync(buildLogPath) ? readFileSync(buildLogPath, "utf-8") : "(no build log)";
  const testLog = existsSync(testLogPath) ? readFileSync(testLogPath, "utf-8") : "(no test log)";

  // Read adherence report (measure-entailment output) if available.
  // This is only present for the treatment pipeline after step 6 completes.
  // Gives the grader Pattern-2-aware context: which hypothesis claims were
  // actually implemented (shared), which are missing (gap), which contradict
  // the hypothesis (contradiction), and which are entirely new (extension).
  let adherenceReport = "";
  const adherencePath = opts.adherenceReportPath ?? join(worktree, "thoughts", "adherence_report.md");
  if (existsSync(adherencePath)) {
    adherenceReport = readFileSync(adherencePath, "utf-8");
  }

  const promptParts = [
    `You are a blind grader for a software benchmark. Your job:`,
    `Score each assertion as PASS or FAIL based on the code diff evidence.`,
    `DO NOT consider test quality — only whether the code satisfies each assertion.`,
    ``,
    `Assertions (Prolog format: assertion(TicketId, Category, 'Text', ExpectedValue)):`,
    assertions,
    ``,
    `Worktree diff (${pipeline}, pass ${passNumber}):`,
    fullDiff.slice(0, 40000), // cap at ~40k chars
    ``,
    `Build log:`,
    buildLog.slice(0, 5000),
    ``,
    `Test log:`,
    testLog.slice(0, 5000),
  ];

  // Inject adherence context for treatment pipeline passes.
  // The adherence report classifies each hypothesis claim as:
  //   shared       — present in both hypothesis and implementation (obligation met)
  //   gap          — in hypothesis but absent from implementation (obligation unmet)
  //   contradiction — implementation contradicts the hypothesis
  //   extension    — new implementation claim not in hypothesis (scope expansion)
  //
  // Three anti-pattern flags to apply when scoring:
  //   (1) Counterfactual gap: the old artifact was probably not removed (coexistence
  //       anti-pattern, Pattern 2). A passing assertion in this case may be a false
  //       positive if it only checks for the new artifact's presence, not the old
  //       artifact's absence.
  //   (2) Prescriptive gap: the new artifact was not constructed at all.
  //       Assertions requiring new behavior should FAIL.
  //   (3) Descriptive shared with negation_provenance absent: the Lean existence
  //       proof may have been trivially satisfied by the legacy artifact (Pattern 1
  //       — OWA satisfied without CWA obligation being fulfilled).
  if (adherenceReport) {
    promptParts.push(
      ``,
      `Hypothesis adherence report (from measure-entailment — treatment pipeline only):`,
      `The following breakdown shows which hypothesis claims were implemented.`,
      `Use this as anti-pattern context when scoring assertions — it does NOT override`,
      `the diff evidence, but it surfaces implementation gaps the diff alone may not show.`,
      ``,
      `Anti-pattern flags to apply:`,
      `  COEXISTENCE (Pattern 2): counterfactual claims with gap verdict — the old artifact`,
      `    was likely not removed. Check whether assertions requiring removal actually FAIL`,
      `    rather than passing due to the new artifact being added alongside the old one.`,
      `  MISSING_ARTIFACT (no Pattern name): prescriptive claims with gap verdict — the new`,
      `    artifact was not created. Assertions requiring new behavior should FAIL.`,
      `  TRIVIAL_OWA (Pattern 1): descriptive claims with shared verdict and`,
      `    negation_provenance=absent — the new artifact may not have been required if the`,
      `    Lean existence proof was already satisfied by the legacy system.`,
      ``,
      adherenceReport.slice(0, 8000),
    );
  }

  promptParts.push(
    ``,
    `For each assertion provide:`,
    `  - id: derive from the assertion — use format "T<TicketId>-<Category>-<N>" (e.g. "T2312-correctness-1")`,
    `  - text: the assertion text string from the fact`,
    `  - passed: true if the diff/build/test evidence satisfies the assertion, false otherwise`,
    `  - evidence: file:line reference or specific diff section, or "no evidence found"`,
    ``,
    `Also provide:`,
    `  - scope_adherence: integer 0–5 (5 = perfectly scoped to ticket, 0 = wildly overscoped)`,
    `  - claims: list of factual claims you are making about the implementation`,
    `  - eval_feedback: { strengths: [], weaknesses: [], recommendations: [] }`,
    ``,
    `Respond with a single JSON object:`,
    `{`,
    `  "expectations": [{ "id": "...", "text": "...", "passed": bool, "evidence": "..." }],`,
    `  "scope_adherence": int,`,
    `  "claims": ["..."],`,
    `  "eval_feedback": { "strengths": [], "weaknesses": [], "recommendations": [] }`,
    `}`,
  );

  const prompt = promptParts.join("\n");

  const r = await runClaude({
    prompt,
    cwd: worktree,
    model: config.model,
    effort: config.effort,
    transcriptPath: opts.transcriptPath,
  });

  // Parse the JSON from the final message
  let raw: Record<string, unknown>;
  try {
    const jsonMatch = r.finalMessage.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON object found in grader response");
    raw = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`Grader response parse error: ${e}\nRaw: ${r.finalMessage.slice(0, 500)}`);
  }

  const expectations = (raw.expectations as GradingExpectation[]) ?? [];
  const passed = expectations.filter((e) => e.passed).length;
  const failed = expectations.filter((e) => !e.passed).length;
  const total = expectations.length;
  const passRate = total > 0 ? passed / total : 0;
  const scopeAdherence = (raw.scope_adherence as number) ?? 3;

  const scopeResult = scopeAdjustedPassRate(
    passRate,
    scopeAdherence,
    diffMetrics.totalLines,
    config.diffBaselineLines,
    config.scopePenaltyWeight,
  );

  return {
    expectations,
    passed,
    failed,
    total,
    passRate,
    scopeAdherence,
    scopeAdjustedPassRate: scopeResult.adjusted,
    scopeAdjustmentDetail: {
      diffLines: diffMetrics.totalLines,
      excessRatio: scopeResult.excessRatio,
      scopeDeficit: scopeResult.scopeDeficit,
      penalty: scopeResult.penalty,
    },
    claims: (raw.claims as string[]) ?? [],
    evalFeedback: (raw.eval_feedback as GradingResult["evalFeedback"]) ?? {
      strengths: [],
      weaknesses: [],
      recommendations: [],
    },
  };
}

/**
 * Extract only the assertion/4 facts from a benchmark-facts.pl file.
 *
 * The full benchmark-facts.pl is large (1700+ lines of domain knowledge).
 * The grader only needs the assertion(...) predicates. This function extracts
 * those facts as a minimal, focused context for the grader LLM.
 *
 * Pattern: assertion(TicketId, Category, 'Text', ExpectedValue).
 * Multi-line assertions are joined into single lines.
 *
 * If no assertion/4 facts are found (e.g. the file uses a different format),
 * the full file content is returned as fallback.
 */
function extractAssertionFacts(benchmarkFacts: string): string {
  const lines = benchmarkFacts.split("\n");
  const assertionLines: string[] = [];
  let inAssertion = false;
  let currentAssertion = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // Start of a new assertion block
    if (trimmed.startsWith("assertion(")) {
      inAssertion = true;
      currentAssertion = trimmed;
    } else if (inAssertion) {
      // Continue accumulating multi-line assertion
      currentAssertion += " " + trimmed;
    }

    // End of assertion block (closing ').' or the line itself contains it)
    if (inAssertion && currentAssertion.endsWith(").")) {
      assertionLines.push(currentAssertion);
      inAssertion = false;
      currentAssertion = "";
    }
  }

  // If we found assertions, return them as a compact block
  if (assertionLines.length > 0) {
    return [
      `% Grading assertions — assertion(TicketId, Category, 'Text', ExpectedValue)`,
      `% Total: ${assertionLines.length}`,
      ``,
      ...assertionLines,
    ].join("\n");
  }

  // Fallback: return full file if no assertion/4 facts were found
  return benchmarkFacts;
}
