import { tool, type JsonObject } from "@future-agi/omega-core";
import type { NightWatchConfig } from "../config.js";
import type { CheckpointManager } from "../state/checkpoint.js";
import {
  fetchOpenSonarIssues,
  fetchSonarQualityGate,
  isSonarConfigured,
  runSonarScanner,
  sonarIssuesToTasks,
} from "./sonarqube-client.js";
import { invokeTirionHeadless } from "./tirion-runner.js";
import {
  getChangedFiles,
  revertChanges,
  runTargetTests,
  runTargetTypecheck,
  scanWorkspaceIssues,
  truncateOutput,
} from "./workspace-tools.js";

/**
 * Builds the Omega tool suite shared across the NightWatch multi-agent team.
 */
export function createNightWatchTools(config: NightWatchConfig, checkpoint: CheckpointManager) {
  const scanTargetRepo = tool<{ targetDir: string }, JsonObject>({
    name: "scan_target_repo",
    description: "Scan the target repository for failing tests, TypeScript errors, static hygiene smells, and SonarQube issues.",
    inputSchema: {
      targetDir: "string",
    },
    execute: async ({ targetDir }) => {
      const resolvedTarget = String(targetDir);
      const localTasks = await scanWorkspaceIssues(resolvedTarget, config.maxRetriesPerTask);
      let sonarTasks: ReturnType<typeof sonarIssuesToTasks> = [];
      let sonarNote = "SonarQube Cloud unconfigured; ran local scanner only.";

      if (isSonarConfigured(config)) {
        try {
          const issues = await fetchOpenSonarIssues(config);
          sonarTasks = sonarIssuesToTasks(issues, config.maxRetriesPerTask);
          sonarNote = `Fetched ${issues.length} open SonarQube issue(s).`;
        } catch (err: unknown) {
          sonarNote = `SonarQube fetch failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      const newlyAdded = checkpoint.upsertDiscoveredTasks([...sonarTasks, ...localTasks]);
      return {
        discoveredTotal: localTasks.length + sonarTasks.length,
        newlyQueued: newlyAdded.length,
        pendingTotal: checkpoint.countByStatus("pending"),
        sonarNote,
      };
    },
  });

  const runTirionFix = tool<{ taskId: string }, JsonObject>({
    name: "run_tirion_fix",
    description: "Run Sonar's Tirion coding agent headlessly on a specific NightWatch task ID.",
    inputSchema: {
      taskId: "string",
    },
    execute: async ({ taskId }): Promise<JsonObject> => {
      const id = String(taskId);
      const task = checkpoint.getState().tasks.find((t) => t.id === id);
      if (!task) {
        return { ok: false, error: `Unknown taskId: ${id}` };
      }

      checkpoint.transitionTask(id, {
        status: "fixing",
        attempts: task.attempts + 1,
      });

      const res = await invokeTirionHeadless(config, config.targetDir, task);
      const changedFiles = await getChangedFiles(config.targetDir);

      if (!res.ok) {
        checkpoint.transitionTask(id, {
          lastError: res.error ?? "Tirion failed",
          filesChanged: changedFiles,
        });
        return { ok: false, error: res.error ?? "Tirion execution failed", output: res.output };
      }

      checkpoint.transitionTask(id, {
        status: "verifying",
        fixSummary: res.output,
        filesChanged: changedFiles,
      });

      return {
        ok: true,
        filesChanged: changedFiles,
        output: res.output,
      };
    },
  });

  const verifyChangesAndSonarGate = tool<{ taskId: string }, JsonObject>({
    name: "verify_changes_and_sonar_gate",
    description: "Run target tests, TypeScript check, and SonarQube Quality Gate check for the current workspace.",
    inputSchema: {
      taskId: "string",
    },
    execute: async ({ taskId }) => {
      const id = String(taskId);
      const tests = await runTargetTests(config.targetDir);
      const tsc = await runTargetTypecheck(config.targetDir);

      let gate = await fetchSonarQualityGate(config);
      if (isSonarConfigured(config) && tests.exitCode === 0 && tsc.exitCode === 0) {
        await runSonarScanner(config, config.targetDir);
        gate = await fetchSonarQualityGate(config);
      }

      const sonarPassed = !gate.configured || gate.status === "OK";
      const allPassed = tests.exitCode === 0 && tsc.exitCode === 0 && sonarPassed;

      const summary = [
        `tests=${tests.exitCode === 0 ? "PASS" : "FAIL"}`,
        `typecheck=${tsc.exitCode === 0 ? "PASS" : "FAIL"}`,
        `sonarGate=${gate.status}`,
      ].join(", ");

      if (allPassed) {
        checkpoint.transitionTask(id, {
          status: "completed",
          testsPassed: true,
          sonarGatePassed: sonarPassed,
          lastError: undefined,
          completedAt: new Date().toISOString(),
        });
      } else {
        const failureText = truncateOutput(
          [
            tests.exitCode !== 0 ? `Tests failed:\n${tests.combined}` : "",
            tsc.exitCode !== 0 ? `Typecheck failed:\n${tsc.combined}` : "",
            !sonarPassed ? `SonarQube gate failed: ${gate.details}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
          1200,
        );

        const task = checkpoint.getState().tasks.find((t) => t.id === id);
        const exhausted = task ? task.attempts >= task.maxAttempts : true;
        checkpoint.transitionTask(id, {
          status: exhausted ? "needs_human" : "pending",
          testsPassed: tests.exitCode === 0,
          sonarGatePassed: sonarPassed,
          lastError: failureText,
        });
      }

      return {
        passed: allPassed,
        summary,
        sonarGate: gate.status,
      };
    },
  });

  const revertUnverifiedChanges = tool<{ targetDir: string }, JsonObject>({
    name: "revert_unverified_changes",
    description: "Revert uncommitted working tree edits when a fix fails verification.",
    inputSchema: {
      targetDir: "string",
    },
    execute: async ({ targetDir }) => {
      const reverted = await revertChanges(String(targetDir));
      return { reverted };
    },
  });

  return {
    scanTargetRepo,
    runTirionFix,
    verifyChangesAndSonarGate,
    revertUnverifiedChanges,
    all: [scanTargetRepo, runTirionFix, verifyChangesAndSonarGate, revertUnverifiedChanges],
  };
}
