import fs from "node:fs";
import path from "node:path";
import { redactSecrets } from "../config.js";
import type { ShiftLogEntry } from "../types.js";

/**
 * Writes timestamped human-readable (.log) and structured (.jsonl) logs for unattended shift verification.
 */
export class ShiftLogger {
  readonly logPath: string;
  readonly jsonlPath: string;
  private readonly runId: string;

  constructor(runsDir: string, runId: string) {
    fs.mkdirSync(runsDir, { recursive: true });
    this.runId = runId;
    this.logPath = path.join(runsDir, `night-shift-${runId}.log`);
    this.jsonlPath = path.join(runsDir, `night-shift-${runId}.jsonl`);
  }

  log(entry: Omit<ShiftLogEntry, "timestamp" | "runId">): void {
    const full: ShiftLogEntry = {
      timestamp: new Date().toISOString(),
      runId: this.runId,
      ...entry,
    };

    const taskSuffix = full.taskId ? ` task=${full.taskId}` : "";
    const detailSuffix = full.detail ? ` ${redactSecrets(JSON.stringify(full.detail))}` : "";
    const line = `[${full.timestamp}] [${full.level.toUpperCase()}] [cycle=${full.cycle}] [${full.agent}]${taskSuffix} ${redactSecrets(full.event)}${detailSuffix}`;

    fs.appendFileSync(this.logPath, `${line}\n`, "utf8");
    fs.appendFileSync(this.jsonlPath, `${redactSecrets(JSON.stringify(full))}\n`, "utf8");

    if (process.env.NIGHTWATCH_QUIET !== "true") {
      console.log(line);
    }
  }
}
