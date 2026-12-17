import fs from "node:fs";
import path from "node:path";
import { redactSecrets } from "../config.js";
import type { MorningReportData, ShiftCheckpointState, SonarGateStatus } from "../types.js";

/**
 * Builds structured Morning Report data from a checkpoint state and latest SonarQube gate.
 */
export function buildMorningReportData(
  state: Readonly<ShiftCheckpointState>,
  sonarGate: SonarGateStatus,
): MorningReportData {
  const startedMs = Date.parse(state.startedAt);
  const endedMs = Date.parse(state.endedAt ?? new Date().toISOString());
  const durationMinutes = Math.max(0, Math.round((endedMs - startedMs) / 60_000));

  return {
    runId: state.runId,
    targetDir: state.targetDir,
    startedAt: state.startedAt,
    generatedAt: new Date().toISOString(),
    durationMinutes,
    cyclesCompleted: state.cyclesCompleted,
    recoveryCount: state.recoveryCount,
    completedTasks: state.tasks.filter((t) => t.status === "completed"),
    failedTasks: state.tasks.filter((t) => t.status === "failed" || t.status === "needs_human"),
    pendingTasks: state.tasks.filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "fixing" || t.status === "verifying"),
    sonarGate,
    notes: state.notes,
  };
}

/**
 * Renders an honest, clear, slightly witty Morning Handover Report in Markdown.
 */
export function renderMorningReportMarkdown(data: MorningReportData): string {
  const totalHandled = data.completedTasks.length + data.failedTasks.length;
  const moodLine =
    data.failedTasks.length === 0 && data.completedTasks.length > 0
      ? "Coffee-ready morning: everything the night crew touched passed checks cleanly."
      : data.completedTasks.length === 0 && data.failedTasks.length === 0
        ? "Quiet night on patrol: no broken tests or open code smells required fixes."
        : "Mixed shift overnight: some issues were squashed cleanly, and a few stubborn ones were flagged honestly for human eyes.";

  const lines: string[] = [
    `# NightWatch Morning Report — \`${data.runId}\``,
    "",
    `> **Shift Verdict:** ${moodLine}`,
    "",
    "## Shift Telemetry",
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| **Target Workspace** | \`${data.targetDir}\` |`,
    `| **Started At** | ${data.startedAt} |`,
    `| **Generated At** | ${data.generatedAt} |`,
    `| **Total Shift Duration** | ${formatDuration(data.durationMinutes)} |`,
    `| **Patrol Cycles Completed** | ${data.cyclesCompleted} |`,
    `| **Crash / Interrupt Recoveries** | ${data.recoveryCount} |`,
    `| **Tasks Completed** | ${data.completedTasks.length} / ${totalHandled || data.pendingTasks.length} |`,
    `| **Needs Human Attention** | ${data.failedTasks.length} |`,
    `| **SonarQube Quality Gate** | **${data.sonarGate.status}** (${data.sonarGate.details}) |`,
    "",
  ];

  lines.push("## Completed Overnight");
  lines.push("");
  if (data.completedTasks.length === 0) {
    lines.push("- No tasks reached `completed` status during this run.");
  } else {
    for (const task of data.completedTasks) {
      const files = task.filesChanged.length > 0 ? task.filesChanged.join(", ") : "no files modified";
      lines.push(`- **[${task.severity.toUpperCase()}] ${task.title}** (\`${task.id}\`)`);
      lines.push(`  - Source: \`${task.source}\` | Attempts: ${task.attempts} | Files: \`${files}\``);
      if (task.fixSummary) {
        lines.push(`  - Summary: ${oneLine(task.fixSummary, 220)}`);
      }
    }
  }
  lines.push("");

  lines.push("## Honest Failures & Escalations (Needs Your Review)");
  lines.push("");
  if (data.failedTasks.length === 0) {
    lines.push("- Zero unhandled failures or stuck tasks escalated.");
  } else {
    for (const task of data.failedTasks) {
      lines.push(`- **[${task.status.toUpperCase()}] ${task.title}** (\`${task.id}\`) after ${task.attempts} attempt(s)`);
      if (task.lastError) {
        lines.push(`  - Last Error: \`${oneLine(task.lastError, 260)}\``);
      }
    }
  }
  lines.push("");

  if (data.pendingTasks.length > 0) {
    lines.push("## Remaining Queue");
    lines.push("");
    for (const task of data.pendingTasks) {
      lines.push(`- \`${task.id}\` (${task.status}): ${task.title}`);
    }
    lines.push("");
  }

  lines.push("## Recovery & Shift Timeline Notes");
  lines.push("");
  if (data.notes.length === 0) {
    lines.push("- Smooth run with no interruptions or anomalies recorded.");
  } else {
    for (const note of data.notes.slice(-20)) {
      lines.push(`- ${note}`);
    }
  }
  lines.push("");

  lines.push("## Your 2-Minute Morning Checklist");
  lines.push("");
  lines.push("1. Review `git diff` in the target repo before merging any overnight branch.");
  lines.push("2. Confirm SonarQube Cloud Quality Gate stays **OK** on `main`.");
  if (data.failedTasks.length > 0) {
    lines.push(`3. Inspect the ${data.failedTasks.length} escalated item(s) listed above.`);
  } else {
    lines.push("3. Grab coffee—zero escalations waiting.");
  }
  lines.push("");

  return redactSecrets(lines.join("\n"));
}

/**
 * Writes both a run-specific report and `latest-morning-report.md` inside `reportsDir`.
 */
export function writeMorningReport(reportsDir: string, data: MorningReportData): { reportPath: string; latestPath: string } {
  fs.mkdirSync(reportsDir, { recursive: true });
  const markdown = renderMorningReportMarkdown(data);
  const reportPath = path.join(reportsDir, `morning-report-${data.runId}.md`);
  const latestPath = path.join(reportsDir, "latest-morning-report.md");

  fs.writeFileSync(reportPath, markdown, "utf8");
  fs.writeFileSync(latestPath, markdown, "utf8");
  return { reportPath, latestPath };
}

function formatDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) {
    return `${mins}m`;
  }
  return `${hrs}h ${mins}m`;
}

function oneLine(text: string, maxLen: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLen)}...`;
}
