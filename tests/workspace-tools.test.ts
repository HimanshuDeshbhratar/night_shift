import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createNightWatchTeam } from "../src/agents/nightwatch-team.js";
import { loadConfig } from "../src/config.js";
import { ShiftLogger } from "../src/logging/shift-logger.js";
import { CheckpointManager } from "../src/state/checkpoint.js";
import { scanWorkspaceIssues } from "../src/tools/workspace-tools.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workspace scanner & Omega team assembly", { timeout: 30_000 }, () => {
  it("discovers intentional bugs and hygiene issues in target-sample", async () => {
    const targetDir = path.resolve("target-sample");
    const tasks = await scanWorkspaceIssues(targetDir, 2);

    const sources = new Set(tasks.map((t) => t.source));
    expect(tasks.find(t => t.source === "test_failure")?.description).toContain("discount should reduce the subtotal");
    expect(sources.has("typecheck")).toBe(false);
    expect(sources.has("static_hygiene")).toBe(true);
    expect(tasks.some((t) => t.ruleId === "typescript:S4325")).toBe(true);
    expect(tasks.some((t) => t.ruleId === "typescript:S2486")).toBe(true);
  });

  it("constructs the 4-agent Omega team and runs a dry-run scan cycle", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightwatch-e2e-"));
    tempDirs.push(workDir);

    const config = {
      ...loadConfig({
        targetDir: path.resolve("target-sample"),
        dryRun: true,
        modelSpec: "echo",
      }),
      stateDir: path.join(workDir, "state"),
      runsDir: path.join(workDir, "runs"),
      reportsDir: path.join(workDir, "reports"),
    };

    const { manager } = CheckpointManager.loadOrCreate({
      stateDir: config.stateDir,
      targetDir: config.targetDir,
      runId: "test-omega-cycle",
      forceFresh: true,
    });
    const logger = new ShiftLogger(config.runsDir, "test-omega-cycle");

    process.env.NIGHTWATCH_QUIET = "true";
    const runtime = createNightWatchTeam(config, manager, logger);
    expect(runtime.team.id).toBe("nightwatch-team");
    expect(runtime.tools.all).toHaveLength(4);

    // Run scanner tool directly via Omega tool contract
    const scanOut = (await runtime.tools.scanTargetRepo.execute(
      { targetDir: config.targetDir },
      {} as never,
    )) as { discoveredTotal: number; newlyQueued: number };

    expect(scanOut.discoveredTotal).toBeGreaterThanOrEqual(3);
    expect(scanOut.newlyQueued).toBe(scanOut.discoveredTotal);
    delete process.env.NIGHTWATCH_QUIET;
  });
});
