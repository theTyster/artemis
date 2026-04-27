import { resolve } from "path";
import { existsSync } from "fs";
import { startServer } from "../server.js";
import type { ArtemisConfig } from "../config.js";

export function commandServe(
  config: ArtemisConfig | null,
  args: Record<string, string | boolean>
): void {
  const port = parseInt((args["port"] as string) ?? "8765", 10);
  const host = (args["host"] as string) ?? "127.0.0.1";

  let resultsDir: string;

  if (args["results"]) {
    resultsDir = resolve(args["results"] as string);
  } else if (config?.resultsDir) {
    resultsDir = config.resultsDir;
  } else {
    // Fall back to results/ relative to cwd
    resultsDir = resolve(process.cwd(), "results");
  }

  // Bench root is the parent of the results directory
  const benchRoot = resolve(resultsDir, "..");

  if (!existsSync(resultsDir)) {
    console.warn(`[artemis-server] results dir does not exist yet: ${resultsDir}`);
    console.warn(`[artemis-server] server will watch for it to appear`);
  }

  startServer({ resultsDir, benchRoot, port, host });
}
