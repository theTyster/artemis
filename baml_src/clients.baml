// ClaudeSubprocess stub client — present for BAML tooling compatibility only.
// Actual LLM calls are made via `claude -p` subprocess in ClaudeRunner.
// No API keys are used at the harness level.
//
// This stub satisfies BAML's requirement that every function reference a client,
// but it is never invoked directly. The real call path is:
//   ClaudeRunner → Bun.spawn(['claude', '-p', ...]) → stream-json → parse via BAML types

client<llm> ClaudeSubprocess {
  provider anthropic
  options {
    model "claude-sonnet-4-6"
    // api_key intentionally omitted — this client is never called directly.
    // Harness routes all LLM calls through the `claude` CLI subprocess.
    api_key env.ANTHROPIC_API_KEY
  }
}
