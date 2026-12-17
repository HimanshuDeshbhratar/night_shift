import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NightWatchConfig } from "../config.js";
import type { NightWatchTask } from "../types.js";
import { runCommand, truncateOutput } from "./workspace-tools.js";

export interface TirionExecutionResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly output: string;
  readonly error?: string;
}

export async function checkTirionAvailable(tirionBin: string): Promise<{ available: boolean; version?: string; error?: string }> {
  const res = await runCommand(tirionBin, ["--version"], process.cwd(), 10_000);
  if (res.exitCode === 0) {
    return { available: true, version: res.stdout.trim() };
  }
  return { available: false, error: res.combined || "tirion binary not found" };
}

/**
 * Invokes Sonar's Tirion coding agent in non-interactive headless mode (`--prompt`)
 * with `--prompt-permission-mode fail-on-ask` so overnight runs never block on human input.
 */
export async function invokeTirionHeadless(
  config: Pick<NightWatchConfig, "tirionBin" | "tirionAccess" | "tirionTimeoutSec" | "dryRun">,
  targetDir: string,
  task: NightWatchTask,
): Promise<TirionExecutionResult> {
  const prompt = buildTirionFixPrompt(task);

  if (config.dryRun) {
    return {
      ok: true,
      exitCode: 0,
      output: `[DRY-RUN] Would invoke Tirion in ${targetDir} for task "${task.title}" (${task.id}).`,
    };
  }

  const outFile = path.join(os.tmpdir(), `nightwatch-tirion-${Date.now()}.txt`);
  const args = [
    "--prompt",
    prompt,
    "--cd",
    targetDir,
    "--mode",
    "build",
    "--access",
    config.tirionAccess,
    "--prompt-permission-mode",
    "fail-on-ask",
    "--ephemeral",
    "--timeout",
    String(config.tirionTimeoutSec),
    "-o",
    outFile,
  ];

  const res = await runCommand(
    config.tirionBin,
    args,
    targetDir,
    (config.tirionTimeoutSec + 15) * 1000,
  );

  let finalMessage = res.combined;
  if (fs.existsSync(outFile)) {
    const fileText = fs.readFileSync(outFile, "utf8").trim();
    if (fileText) {
      finalMessage = fileText;
    }
    fs.rmSync(outFile, { force: true });
  }

  if (res.exitCode === 0) {
    return {
      ok: true,
      exitCode: 0,
      output: truncateOutput(finalMessage, 2000),
    };
  }

  return {
    ok: false,
    exitCode: res.exitCode,
    output: truncateOutput(finalMessage, 1500),
    error: `Tirion exited with code ${res.exitCode}: ${truncateOutput(res.stderr || finalMessage, 500)}`,
  };
}

function buildTirionFixPrompt(task: NightWatchTask): string {
  const location = task.filePath
    ? `Target file: ${task.filePath}${task.line ? ` (line ${task.line})` : ""}`
    : "Scope: repository-wide";
  const rule = task.ruleId ? `Rule/Check: ${task.ruleId}` : "";
  const retryContext = task.lastError
    ? `\nPrevious attempt failed verification with:\n${task.lastError}\nPlease address that failure directly.`
    : "";

  return [
    "You are running unattended as part of the NightWatch overnight maintenance crew.",
    `Task ID: ${task.id}`,
    `Task: ${task.title}`,
    location,
    rule,
    `Details:\n${task.description}`,
    retryContext,
    "Instructions: Make the minimal, clean, well-typed code change to resolve this issue, add or update unit tests if appropriate, and run the project's tests to verify your edit.",
  ]
    .filter(Boolean)
    .join("\n");
}
