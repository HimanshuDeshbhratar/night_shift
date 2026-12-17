import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildMorningReportData, renderMorningReportMarkdown, writeMorningReport } from "../src/reporting/morning-report.js";
import type { ShiftCheckpointState, SonarGateStatus } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Morning Report Generator", () => {
  it("renders completed work, honest failures, recovery count, and redacts secrets", () => {
    process.env.SONAR_TOKEN = "super-secret-sonar-token-123";

    const state: ShiftCheckpointState = {
      schemaVersion: 1,
      runId: "shift-demo-report",
      targetDir: "/tmp/demo-repo",
      status: "completed",
      startedAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T06:05:00.000Z",
      endedAt: "2026-12-17T06:05:00.000Z",
      cyclesCompleted: 42,
      recoveryCount: 1,
      tasks: [
        {
          id: "task-1",
          source: "test_failure",
          severity: "critical",
          title: "Fix discount sign error",
          description: "Subtract percentage instead of adding",
          status: "completed",
          attempts: 1,
          maxAttempts: 2,
          fixSummary: "Patched applyDiscountPercent in src/pricing.ts",
          filesChanged: ["src/pricing.ts"],
          testsPassed: true,
          sonarGatePassed: true,
          createdAt: "2026-12-17T00:01:00.000Z",
          updatedAt: "2026-12-17T00:03:00.000Z",
          completedAt: "2026-12-17T00:03:00.000Z",
        },
        {
          id: "task-2",
          source: "sonarqube",
          severity: "major",
          title: "Refactor complex parser",
          description: "Cognitive complexity exceeded 15",
          status: "needs_human",
          attempts: 2,
          maxAttempts: 2,
          lastError: "Failed verification with token super-secret-sonar-token-123",
          filesChanged: [],
          createdAt: "2026-12-17T01:00:00.000Z",
          updatedAt: "2026-12-17T01:10:00.000Z",
        },
      ],
      notes: ["[2026-12-17T02:00:00.000Z] Resumed shift #1 after interruption"],
    };

    const gate: SonarGateStatus = {
      configured: true,
      status: "OK",
      details: "SonarQube Quality Gate passed.",
      conditions: [],
    };

    const data = buildMorningReportData(state, gate);
    expect(data.durationMinutes).toBe(365);
    expect(data.completedTasks).toHaveLength(1);
    expect(data.failedTasks).toHaveLength(1);

    const md = renderMorningReportMarkdown(data);
    expect(md).toContain("NightWatch Morning Report");
    expect(md).toContain("Fix discount sign error");
    expect(md).toContain("Refactor complex parser");
    expect(md).toContain("SonarQube Quality Gate");
    expect(md).not.toContain("super-secret-sonar-token-123");
    expect(md).toContain("[REDACTED:SONAR_TOKEN]");

    const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightwatch-reports-"));
    tempDirs.push(reportsDir);
    const written = writeMorningReport(reportsDir, data);
    expect(fs.existsSync(written.reportPath)).toBe(true);
    expect(fs.existsSync(written.latestPath)).toBe(true);

    delete process.env.SONAR_TOKEN;
  });
});
