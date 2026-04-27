// permissions.ts — worktree .claude/settings.local.json patcher.
// Ports scripts/apply-worktree-permissions.py to TypeScript.
//
// Ensures each worktree has a settings.local.json that grants the
// permissions needed for the benchmark to run without prompts.

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "fs";
import { join } from "path";

interface ClaudeSettings {
  permissions?: {
    allow?: string[];
    deny?: string[];
  };
  [key: string]: unknown;
}

const BENCHMARK_ALLOW_LIST = [
  "Bash(dotnet:*)",
  "Bash(git:*)",
  "Bash(find:*)",
  "Bash(ls:*)",
  "Bash(grep:*)",
  "Bash(cat:*)",
  "Bash(mkdir:*)",
  "Bash(cp:*)",
  "Bash(mv:*)",
  "Bash(rm:*)",
  "Bash(chmod:*)",
  "Read(**)",
  "Edit(**)",
  "Write(**)",
  "MultiEdit(**)",
];

/**
 * Patch .claude/settings.local.json in the given worktree to include
 * the benchmark allow list. Merges with any existing settings.
 */
export function applyWorktreePermissions(worktreePath: string): void {
  const claudeDir = join(worktreePath, ".claude");
  const settingsPath = join(claudeDir, "settings.local.json");

  mkdirSync(claudeDir, { recursive: true });

  let existing: ClaudeSettings = {};
  if (existsSync(settingsPath)) {
    try {
      existing = JSON.parse(readFileSync(settingsPath, "utf-8")) as ClaudeSettings;
    } catch {
      // Malformed JSON — start fresh
      existing = {};
    }
  }

  const currentAllow = existing.permissions?.allow ?? [];
  const merged = Array.from(new Set([...currentAllow, ...BENCHMARK_ALLOW_LIST]));

  const updated: ClaudeSettings = {
    ...existing,
    permissions: {
      ...existing.permissions,
      allow: merged,
    },
  };

  writeFileSync(settingsPath, JSON.stringify(updated, null, 2) + "\n", "utf-8");
}

/**
 * Apply permissions to both treatment and control worktrees.
 */
export function applyBothWorktreePermissions(
  treatmentWorktree: string,
  controlWorktree: string,
): void {
  applyWorktreePermissions(treatmentWorktree);
  applyWorktreePermissions(controlWorktree);
}
