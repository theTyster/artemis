// ClaudeRunner — Bun.spawn wrapper for `claude -p` subprocess.
// Streams stream-json JSONL, writes transcript to resultsDir, returns
// parsed final message and exit code.

import { mkdirSync, createWriteStream, WriteStream } from "fs";
import { resolve } from "path";

export interface RunOptions {
  prompt: string;
  cwd: string;
  model?: string;
  effort?: "low" | "medium" | "high";
  disableSlashCommands?: boolean;
  env?: Record<string, string>;
  transcriptPath?: string; // absolute path for .stream.jsonl output
}

export interface StreamJsonLine {
  type: string;
  [key: string]: unknown;
}

export interface TranscriptMetrics {
  // Token counts (from the last result event)
  tokenInput: number;
  tokenOutput: number;
  // Prompt-cache metrics — billed differently from regular input tokens
  tokenCacheCreated: number;   // cache_creation_input_tokens (written to cache, billed)
  tokenCacheRead: number;      // cache_read_input_tokens (cache hit, discounted)
  // Tool activity
  toolCalls: number;
  toolBreakdown: Record<string, number>; // { Read: 12, Bash: 18, Edit: 8, ... }
  // Errors (tool_result blocks with is_error: true)
  toolErrors: number;
  // Conversation shape
  assistantTurns: number;
}

export interface RunResult {
  exitCode: number;
  transcript: StreamJsonLine[];
  finalMessage: string;
  durationMs: number;
  // Top-level token counts (convenience aliases into metrics)
  tokenInput: number;
  tokenOutput: number;
  // Full per-transcript metrics (ported from scripts/extract-metrics.py)
  metrics: TranscriptMetrics;
}

/**
 * Run `claude -p <prompt>` as a subprocess and capture the stream-json output.
 *
 * Env passthrough: Bun.spawn inherits process.env when no `env` key is
 * provided, but we always explicitly spread it plus any caller overrides
 * to be deterministic.
 */
export async function runClaude(opts: RunOptions): Promise<RunResult> {
  const model = opts.model ?? "claude-sonnet-4-6";
  const effort = opts.effort ?? "medium";

  const args = [
    "claude",
    "-p",
    opts.prompt,
    "--model",
    model,
    "--effort",
    effort,
    "--permission-mode",
    "auto",
    "--output-format",
    "stream-json",
    "--verbose",
  ];
  if (opts.disableSlashCommands) {
    args.push("--disable-slash-commands");
  }

  let transcriptStream: WriteStream | null = null;
  if (opts.transcriptPath) {
    const dir = resolve(opts.transcriptPath, "..");
    mkdirSync(dir, { recursive: true });
    transcriptStream = createWriteStream(opts.transcriptPath, { flags: "w" });
  }

  const proc = Bun.spawn(args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdout: "pipe",
    stderr: "pipe",
  });

  const startMs = Date.now();
  const transcript: StreamJsonLine[] = [];
  let finalMessage = "";

  // Transcript-level metrics (mirrors scripts/extract-metrics.py)
  let tokenInput = 0;
  let tokenOutput = 0;
  let tokenCacheCreated = 0;
  let tokenCacheRead = 0;
  let toolCalls = 0;
  const toolBreakdown: Record<string, number> = {};
  let toolErrors = 0;
  let assistantTurns = 0;

  // Read stdout line by line (stream-json JSONL)
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (transcriptStream) {
          transcriptStream.write(trimmed + "\n");
        }

        let parsed: StreamJsonLine;
        try {
          parsed = JSON.parse(trimmed) as StreamJsonLine;
        } catch {
          // Non-JSON line (diagnostic output) — log but don't fail
          continue;
        }

        transcript.push(parsed);

        if (parsed.type === "assistant" && parsed.message) {
          const msg = parsed.message as {
            content?: Array<{ type: string; text?: string; name?: string; input?: unknown }>;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              cache_creation_input_tokens?: number;
              cache_read_input_tokens?: number;
            };
          };

          assistantTurns++;

          // Accumulate per-turn token usage (includes cache tokens)
          if (msg.usage) {
            tokenInput += msg.usage.input_tokens ?? 0;
            tokenOutput += msg.usage.output_tokens ?? 0;
            tokenCacheCreated += msg.usage.cache_creation_input_tokens ?? 0;
            tokenCacheRead += msg.usage.cache_read_input_tokens ?? 0;
          }

          if (msg.content) {
            // Extract final assistant message text (last non-empty text block wins)
            const textBlocks = msg.content
              .filter((b) => b.type === "text" && b.text)
              .map((b) => b.text ?? "");
            if (textBlocks.length > 0) {
              finalMessage = textBlocks.join("\n");
            }

            // Count tool calls and build breakdown by tool name
            for (const block of msg.content) {
              if (block.type === "tool_use" && block.name) {
                const toolName = block.name as string;
                toolCalls++;
                toolBreakdown[toolName] = (toolBreakdown[toolName] ?? 0) + 1;
              }
            }
          }
        }

        // Count tool errors from user (tool_result) messages
        if (parsed.type === "user" && parsed.message) {
          const msg = parsed.message as {
            content?: Array<{ type: string; is_error?: boolean }>;
          };
          if (msg.content) {
            for (const block of msg.content) {
              if (block.type === "tool_result" && block.is_error) {
                toolErrors++;
              }
            }
          }
        }

        // result event: final cumulative usage totals (override per-turn accumulation
        // only for input/output tokens — cache tokens are only on per-turn usage)
        if (parsed.type === "result" && parsed.usage) {
          const usage = parsed.usage as {
            input_tokens?: number;
            output_tokens?: number;
          };
          // Use result-level totals if present (they're the authoritative final count)
          if (usage.input_tokens !== undefined) tokenInput = usage.input_tokens;
          if (usage.output_tokens !== undefined) tokenOutput = usage.output_tokens;
        }
      }
    }
  } finally {
    reader.releaseLock();
    if (transcriptStream) {
      transcriptStream.end();
    }
  }

  const exitCode = await proc.exited;
  const durationMs = Date.now() - startMs;

  // Sort tool breakdown by call count descending (mirrors extract-metrics.py)
  const sortedBreakdown = Object.fromEntries(
    Object.entries(toolBreakdown).sort(([, a], [, b]) => b - a),
  );

  const metrics: TranscriptMetrics = {
    tokenInput,
    tokenOutput,
    tokenCacheCreated,
    tokenCacheRead,
    toolCalls,
    toolBreakdown: sortedBreakdown,
    toolErrors,
    assistantTurns,
  };

  return {
    exitCode,
    transcript,
    finalMessage,
    durationMs,
    tokenInput,
    tokenOutput,
    metrics,
  };
}
