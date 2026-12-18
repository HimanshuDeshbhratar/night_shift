import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { NightWatchTask } from "../types.js";

const execFileAsync = promisify(execFile);

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly combined: string;
}

export async function runCommand(
  cmd: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<CommandResult> {
  try {
    // Windows batch shims require a shell. Run the bundled npm CLI with Node
    // instead, so each argument stays separate and other commands are unchanged.
    const cli = process.platform === "win32" && (cmd === "npm.cmd" || cmd === "npx.cmd")
      ? path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", `${cmd.slice(0, -4)}-cli.js`)
      : undefined;
    const { stdout, stderr } = await execFileAsync(cli ? process.execPath : cmd, cli ? [cli, ...args] : [...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, CI: "true", FORCE_COLOR: "0" },
    });
    const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
    return { exitCode: 0, stdout, stderr, combined };
  } catch (err: unknown) {
    const error = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    const stdout = error.stdout ?? "";
    const stderr = error.stderr ?? error.message ?? "";
    const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
    return {
      exitCode: typeof error.code === "number" ? error.code : 1,
      stdout,
      stderr,
      combined,
    };
  }
}

export async function runTargetTests(targetDir: string): Promise<CommandResult> {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  return runCommand(npmCmd, ["test"], targetDir, 120_000);
}

export async function runTargetTypecheck(targetDir: string): Promise<CommandResult> {
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  return runCommand(npxCmd, ["tsc", "--noEmit"], targetDir, 90_000);
}

export async function getChangedFiles(targetDir: string): Promise<string[]> {
  const gitCheck = await runCommand("git", ["rev-parse", "--is-inside-work-tree"], targetDir, 10_000);
  if (gitCheck.exitCode !== 0) {
    return [];
  }
  const status = await runCommand("git", ["status", "--porcelain"], targetDir, 10_000);
  if (status.exitCode !== 0) {
    return [];
  }
  return status.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
}

export async function revertChanges(targetDir: string, files?: readonly string[]): Promise<boolean> {
  const gitCheck = await runCommand("git", ["rev-parse", "--is-inside-work-tree"], targetDir, 10_000);
  if (gitCheck.exitCode !== 0) {
    return false;
  }
  const args = files && files.length > 0 ? ["checkout", "--", ...files] : ["checkout", "--", "."];
  const res = await runCommand("git", args, targetDir, 15_000);
  return res.exitCode === 0;
}

type DiscoveredTask = Omit<NightWatchTask, "status" | "attempts" | "filesChanged" | "createdAt" | "updatedAt">;

/**
 * Scans a target workspace locally for failing tests, TypeScript errors, and static hygiene smells.
 */
export async function scanWorkspaceIssues(targetDir: string, maxAttempts: number): Promise<DiscoveredTask[]> {
  const discovered: DiscoveredTask[] = [];

  const testResult = await runTargetTests(targetDir);
  if (testResult.exitCode !== 0) {
    discovered.push({
      id: `test-failure:${hashShort(testResult.combined.slice(0, 400))}`,
      source: "test_failure",
      severity: "critical",
      title: "Fix failing unit test suite",
      description: `Target test suite failed with exit code ${testResult.exitCode}.\n${truncateOutput(testResult.combined, 1200)}`,
      maxAttempts,
    });
  }

  const tscResult = await runTargetTypecheck(targetDir);
  if (tscResult.exitCode !== 0) {
    discovered.push({
      id: `typecheck:${hashShort(tscResult.combined.slice(0, 400))}`,
      source: "typecheck",
      severity: "critical",
      title: "Resolve TypeScript compiler errors",
      description: `TypeScript check failed:\n${truncateOutput(tscResult.combined, 1200)}`,
      maxAttempts,
    });
  }

  const hygieneIssues = scanStaticHygiene(targetDir, maxAttempts);
  discovered.push(...hygieneIssues);

  return discovered;
}

function scanStaticHygiene(targetDir: string, maxAttempts: number): DiscoveredTask[] {
  const tasks: DiscoveredTask[] = [];
  const srcDir = path.join(targetDir, "src");
  if (!fs.existsSync(srcDir)) {
    return tasks;
  }

  const files = walkTypeScriptFiles(srcDir);
  for (const fullPath of files) {
    const relPath = path.relative(targetDir, fullPath);
    const content = fs.readFileSync(fullPath, "utf8");
    const lines = content.split(/\r?\n/);

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      if (/\b(?:TODO|FIXME)\b/.test(lineText)) {
        tasks.push({
          id: `hygiene:todo:${relPath}:${lineNum}`,
          source: "static_hygiene",
          severity: "minor",
          title: `Resolve TODO/FIXME in ${relPath}:${lineNum}`,
          description: `Found unfinished marker on line ${lineNum}: ${lineText.trim()}`,
          filePath: relPath,
          line: lineNum,
          ruleId: "local:todo-fixme",
          maxAttempts,
        });
      }
      if (/:\s*any\b/.test(lineText) || /\bas\s+any\b/.test(lineText)) {
        tasks.push({
          id: `hygiene:no-explicit-any:${relPath}:${lineNum}`,
          source: "static_hygiene",
          severity: "major",
          title: `Replace unsafe 'any' type in ${relPath}:${lineNum}`,
          description: `Found explicit 'any' usage on line ${lineNum}: ${lineText.trim()}`,
          filePath: relPath,
          line: lineNum,
          ruleId: "typescript:S4325",
          maxAttempts,
        });
      }
      if (/\bcatch\s*\([^)]*\)\s*\{\s*\}/.test(lineText)) {
        tasks.push({
          id: `hygiene:empty-catch:${relPath}:${lineNum}`,
          source: "static_hygiene",
          severity: "major",
          title: `Handle empty catch block in ${relPath}:${lineNum}`,
          description: `Empty catch block swallows errors silently on line ${lineNum}.`,
          filePath: relPath,
          line: lineNum,
          ruleId: "typescript:S2486",
          maxAttempts,
        });
      }
    });
  }

  return tasks;
}

function walkTypeScriptFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        results.push(...walkTypeScriptFiles(full));
      }
    } else if (entry.isFile() && /\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

export function truncateOutput(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars]`;
}

function hashShort(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
