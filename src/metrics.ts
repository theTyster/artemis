// metrics.ts — extract build/test metrics from command output.
// Ports scripts/extract-metrics.py to TypeScript.

export interface BuildMetrics {
  succeeded: boolean;
  errors: number;
  warnings: number;
  rawLog: string;
}

export interface TestMetrics {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  succeeded: boolean;
  rawLog: string;
}

export interface DiffMetrics {
  linesAdded: number;
  linesRemoved: number;
  totalLines: number;
  filesChanged: number;
}

/**
 * Parse dotnet build output to extract success/error/warning counts.
 */
export function parseBuildLog(log: string): BuildMetrics {
  // Match: "Build succeeded." or "Error(s)"
  const succeeded = /Build succeeded\./i.test(log);
  const errorMatch = log.match(/(\d+)\s+Error\(s\)/i);
  const warnMatch = log.match(/(\d+)\s+Warning\(s\)/i);

  return {
    succeeded,
    errors: errorMatch ? parseInt(errorMatch[1]!, 10) : 0,
    warnings: warnMatch ? parseInt(warnMatch[1]!, 10) : 0,
    rawLog: log,
  };
}

/**
 * Parse dotnet test output to extract pass/fail/skip counts.
 */
export function parseTestLog(log: string): TestMetrics {
  // Match: "Passed: 12, Failed: 0, Skipped: 1, Total: 13"
  const passedMatch = log.match(/Passed[!]?\s*:\s*(\d+)/i);
  const failedMatch = log.match(/Failed[!]?\s*:\s*(\d+)/i);
  const skippedMatch = log.match(/Skipped[!]?\s*:\s*(\d+)/i);
  const totalMatch = log.match(/Total[!]?\s*:\s*(\d+)/i);

  const passed = passedMatch ? parseInt(passedMatch[1]!, 10) : 0;
  const failed = failedMatch ? parseInt(failedMatch[1]!, 10) : 0;
  const skipped = skippedMatch ? parseInt(skippedMatch[1]!, 10) : 0;
  const total = totalMatch ? parseInt(totalMatch[1]!, 10) : passed + failed + skipped;
  const succeeded = /Test Run Successful\./i.test(log) || (failed === 0 && total > 0);

  return {
    passed,
    failed,
    skipped,
    total,
    succeeded,
    rawLog: log,
  };
}

/**
 * Parse `git diff --stat` output to extract line/file counts.
 * Example line: " 5 files changed, 142 insertions(+), 37 deletions(-)"
 */
export function parseDiffStat(stat: string): DiffMetrics {
  const filesMatch = stat.match(/(\d+)\s+files?\s+changed/i);
  const addedMatch = stat.match(/(\d+)\s+insertions?\(\+\)/i);
  const removedMatch = stat.match(/(\d+)\s+deletions?\(-\)/i);

  const linesAdded = addedMatch ? parseInt(addedMatch[1]!, 10) : 0;
  const linesRemoved = removedMatch ? parseInt(removedMatch[1]!, 10) : 0;

  return {
    linesAdded,
    linesRemoved,
    totalLines: linesAdded + linesRemoved,
    filesChanged: filesMatch ? parseInt(filesMatch[1]!, 10) : 0,
  };
}

/**
 * Run a shell command and return its stdout + stderr as a string.
 * Used for build/test/diff commands.
 */
export async function runCommand(
  args: string[],
  cwd: string,
  env?: Record<string, string>,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(args, {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdoutBuf, stderrBuf] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);

  const exitCode = await proc.exited;
  return { stdout: stdoutBuf, stderr: stderrBuf, exitCode };
}
