// judge.ts — 3× blind judge, median aggregation.
//
// The judge receives only stripped test code — no worktree paths, no method
// identifiers, no production code, no grader output.
// Three independent judge subprocesses run in parallel; the median total score is taken.
//
// Judge dimensions (weights sum to 100):
//   property_coverage    30
//   discriminating_power 25
//   completeness         20
//   clarity              15
//   independence         10

import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { runClaude } from "./claude-runner.js";
import { median } from "../scoring.js";
import type { ArtemisConfig } from "../config.js";

export interface JudgeDimension {
  score: number;
  maxScore: number;
  justification: string;
}

export interface JudgeResult {
  dimensions: Record<string, JudgeDimension>;
  total: number;
  overallAssessment: string;
}

export interface JudgeAggregation {
  results: JudgeResult[];
  medianTotal: number;
  dimensionMedians: Record<string, number>;
}

export interface JudgeOptions {
  testDir: string;           // directory containing test files to evaluate
  testRubric: string;        // path to test-quality-rubric.md
  worktree: string;          // cwd for claude subprocess
  config: ArtemisConfig;
  transcriptPathPrefix?: string; // prefix for judge-1/2/3 transcripts
}

const JUDGE_COUNT = 3;

const DIMENSIONS = {
  property_coverage: 30,
  discriminating_power: 25,
  completeness: 20,
  clarity: 15,
  independence: 10,
} as const;

/**
 * Run 3 blind judge subprocesses in parallel and aggregate by median.
 */
export async function runJudges(opts: JudgeOptions): Promise<JudgeAggregation> {
  const strippedTests = collectStrippedTests(opts.testDir);
  const rubric = readFileSync(opts.testRubric, "utf-8");

  const judgePromises = Array.from({ length: JUDGE_COUNT }, (_, i) => {
    const tPath = opts.transcriptPathPrefix
      ? `${opts.transcriptPathPrefix}-judge-${i + 1}.stream.jsonl`
      : undefined;
    return runSingleJudge(strippedTests, rubric, opts.worktree, opts.config, tPath);
  });

  const results = await Promise.all(judgePromises);

  const totals = results.map((r) => r.total);
  const medianTotal = median(totals);

  const dimensionMedians: Record<string, number> = {};
  for (const dim of Object.keys(DIMENSIONS)) {
    const scores = results.map((r) => r.dimensions[dim]?.score ?? 0);
    dimensionMedians[dim] = median(scores);
  }

  return { results, medianTotal, dimensionMedians };
}

async function runSingleJudge(
  strippedTests: string,
  rubric: string,
  worktree: string,
  config: ArtemisConfig,
  transcriptPath?: string,
): Promise<JudgeResult> {
  const dimList = Object.entries(DIMENSIONS)
    .map(([name, weight]) => `  - ${name} (${weight} pts)`)
    .join("\n");

  const prompt = [
    `You are a blind judge scoring test suite quality for a software benchmark.`,
    ``,
    `You have NO access to:`,
    `  - The implementation code`,
    `  - The grader output`,
    `  - Worktree paths or method identifiers`,
    ``,
    `Score on five dimensions:`,
    dimList,
    ``,
    `Test quality rubric:`,
    rubric,
    ``,
    `Tests to evaluate (stripped of all identifiers):`,
    strippedTests,
    ``,
    `Respond with a single JSON object:`,
    `{`,
    `  "dimensions": {`,
    `    "property_coverage":    { "score": int, "max_score": 30, "justification": "..." },`,
    `    "discriminating_power": { "score": int, "max_score": 25, "justification": "..." },`,
    `    "completeness":         { "score": int, "max_score": 20, "justification": "..." },`,
    `    "clarity":              { "score": int, "max_score": 15, "justification": "..." },`,
    `    "independence":         { "score": int, "max_score": 10, "justification": "..." }`,
    `  },`,
    `  "total": int,`,
    `  "overall_assessment": "..."`,
    `}`,
  ].join("\n");

  const r = await runClaude({
    prompt,
    cwd: worktree,
    model: config.model,
    effort: config.effort,
    transcriptPath,
  });

  try {
    const jsonMatch = r.finalMessage.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON object in judge response");
    const raw = JSON.parse(jsonMatch[0]) as {
      dimensions: Record<string, { score: number; max_score: number; justification: string }>;
      total: number;
      overall_assessment: string;
    };

    // Normalize snake_case max_score → camelCase maxScore
    const dimensions: Record<string, JudgeDimension> = {};
    for (const [key, val] of Object.entries(raw.dimensions)) {
      dimensions[key] = {
        score: val.score,
        maxScore: val.max_score,
        justification: val.justification,
      };
    }

    return {
      dimensions,
      total: raw.total,
      overallAssessment: raw.overall_assessment,
    };
  } catch (e) {
    throw new Error(`Judge parse error: ${e}\nRaw: ${r.finalMessage.slice(0, 500)}`);
  }
}

/**
 * Collect all test files from testDir and strip identifying information.
 * "Stripped" means: file paths, class names, and method names are replaced
 * with generic placeholders so the judge cannot identify which worktree
 * these tests came from.
 */
function collectStrippedTests(testDir: string): string {
  let files: string[];
  try {
    files = readdirSync(testDir, { recursive: true })
      .filter((f): f is string => typeof f === "string" && /\.(cs|ts|js|py)$/.test(f))
      .map((f) => join(testDir, f));
  } catch {
    return "(no test files found)";
  }

  return files
    .map((filePath, idx) => {
      const content = readFileSync(filePath, "utf-8");
      const stripped = stripIdentifiers(content);
      return `// [Test File ${idx + 1}]\n${stripped}`;
    })
    .join("\n\n");
}

/**
 * Replace class names, method names, and file path strings with placeholders.
 * Preserves assertion logic and structure.
 */
function stripIdentifiers(content: string): string {
  return content
    // Remove using/import statements that reveal project structure
    .replace(/^using\s+[\w.]+;$/gm, "// [using stripped]")
    .replace(/^import\s+.*$/gm, "// [import stripped]")
    // Replace class names
    .replace(/\bclass\s+\w+/g, "class TestClass")
    // Replace method names while keeping [Test] / [TestMethod] attributes
    .replace(/\bpublic\s+(async\s+)?Task\s+\w+\s*\(/g, "public $1Task TestMethod(")
    .replace(/\bpublic\s+void\s+\w+\s*\(/g, "public void TestMethod(")
    // Remove namespace declarations
    .replace(/^namespace\s+[\w.]+/gm, "namespace TestNamespace");
}
