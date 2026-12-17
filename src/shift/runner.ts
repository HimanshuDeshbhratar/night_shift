import { createNightWatchTeam } from "../agents/nightwatch-team.js";
import type { NightWatchConfig } from "../config.js";
import { ShiftLogger } from "../logging/shift-logger.js";
import { buildMorningReportData, writeMorningReport } from "../reporting/morning-report.js";
import { CheckpointManager } from "../state/checkpoint.js";
import { fetchSonarQualityGate } from "../tools/sonarqube-client.js";

export interface ShiftRunOptions {
  readonly runId?: string;
  readonly forceFresh?: boolean;
}

export interface ShiftRunSummary {
  readonly runId: string;
  readonly recovered: boolean;
  readonly cyclesCompleted: number;
  readonly reportPath: string;
  readonly logPath: string;
  readonly completedCount: number;
  readonly failedCount: number;
}

/**
 * Executes an unattended NightWatch shift up to `config.durationHours` (or `config.maxCycles`),
 * persisting crash-resilient checkpoints after every transition and emitting a Morning Report.
 */
export async function runNightShift(
  config: NightWatchConfig,
  options: ShiftRunOptions = {},
): Promise<ShiftRunSummary> {
  const { manager, recovered } = CheckpointManager.loadOrCreate({
    stateDir: config.stateDir,
    targetDir: config.targetDir,
    runId: options.runId,
    forceFresh: options.forceFresh,
  });

  const initialState = manager.getState();
  const logger = new ShiftLogger(config.runsDir, initialState.runId);

  logger.log({
    cycle: initialState.cyclesCompleted,
    agent: "orchestrator",
    level: recovered ? "warn" : "info",
    event: recovered
      ? `Recovered interrupted shift (recovery #${initialState.recoveryCount}, preserved ${manager.countByStatus("completed")} completed task(s))`
      : `Started new NightWatch shift for ${config.durationHours}h (target=${config.targetDir}, dryRun=${config.dryRun})`,
  });

  const runtime = createNightWatchTeam(config, manager, logger);
  const startedMs = Date.parse(initialState.startedAt);
  const deadlineMs = startedMs + config.durationHours * 3_600_000;

  let stopRequested = false;
  const handleSignal = (sig: string) => {
    stopRequested = true;
    logger.log({
      cycle: manager.getState().cyclesCompleted,
      agent: "orchestrator",
      level: "warn",
      event: `Received ${sig}; stopping gracefully after current atomic step.`,
    });
  };

  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  try {
    while (!stopRequested) {
      const currentCycle = manager.getState().cyclesCompleted + 1;
      if (config.maxCycles !== undefined && currentCycle > config.maxCycles) {
        logger.log({
          cycle: currentCycle - 1,
          agent: "orchestrator",
          level: "info",
          event: `Reached maxCycles=${config.maxCycles}; wrapping up shift.`,
        });
        break;
      }
      if (Date.now() >= deadlineMs) {
        logger.log({
          cycle: currentCycle - 1,
          agent: "orchestrator",
          level: "info",
          event: `Reached ${config.durationHours}h shift duration; wrapping up shift.`,
        });
        break;
      }

      const cycleOutcome = await runtime.runCycle(currentCycle);
      manager.recordCycleCompleted();

      logger.log({
        cycle: currentCycle,
        agent: "orchestrator",
        level: "info",
        taskId: cycleOutcome.processedTaskId,
        event: `Cycle ${currentCycle} finished with status=${cycleOutcome.status}`,
      });

      const remainingMs = deadlineMs - Date.now();
      const hasMoreCycles = config.maxCycles === undefined || currentCycle < config.maxCycles;
      if (!stopRequested && hasMoreCycles && remainingMs > 0 && config.intervalSec > 0) {
        const waitMs = Math.min(config.intervalSec * 1000, remainingMs);
        await sleep(waitMs, () => stopRequested);
      }
    }

    manager.finalizeRun(stopRequested ? "stopped" : "completed");
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    manager.addNote(`Shift aborted with error: ${message}`);
    manager.finalizeRun("failed");
    logger.log({
      cycle: manager.getState().cyclesCompleted,
      agent: "orchestrator",
      level: "error",
      event: `Fatal shift error: ${message}`,
    });
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
  }

  const gate = await fetchSonarQualityGate(config);
  const finalState = manager.getState();
  const reportData = buildMorningReportData(finalState, gate);
  const { reportPath, latestPath } = writeMorningReport(config.reportsDir, reportData);

  logger.log({
    cycle: finalState.cyclesCompleted,
    agent: "reporter",
    level: "info",
    event: `Morning Report generated at ${reportPath} (latest: ${latestPath})`,
  });

  return {
    runId: finalState.runId,
    recovered,
    cyclesCompleted: finalState.cyclesCompleted,
    reportPath,
    logPath: logger.logPath,
    completedCount: manager.countByStatus("completed"),
    failedCount: manager.countByStatus("failed") + manager.countByStatus("needs_human"),
  };
}

async function sleep(ms: number, shouldAbort: () => boolean): Promise<void> {
  const stepMs = 500;
  let elapsed = 0;
  while (elapsed < ms && !shouldAbort()) {
    const chunk = Math.min(stepMs, ms - elapsed);
    await new Promise((resolve) => setTimeout(resolve, chunk));
    elapsed += chunk;
  }
}
