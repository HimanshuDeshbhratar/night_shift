import {
  agent,
  createOmega,
  createProviderFromModel,
  defineTeam,
  echoModel,
  secretsCheck,
  type ModelProvider,
  type OmegaApp,
} from "@future-agi/omega-core";
import type { NightWatchConfig } from "../config.js";
import type { ShiftLogger } from "../logging/shift-logger.js";
import type { CheckpointManager } from "../state/checkpoint.js";
import { createNightWatchTools } from "../tools/omega-tools.js";

export interface NightWatchRuntime {
  readonly app: OmegaApp;
  readonly team: ReturnType<typeof defineTeam>;
  readonly tools: ReturnType<typeof createNightWatchTools>;
  readonly usesLiveModel: boolean;
  runCycle(cycle: number): Promise<{ processedTaskId?: string; status: string }>;
}

/**
 * Builds the 4-agent Omega crew (Scanner -> Fixer -> Verifier -> Reporter)
 * with built-in secrets guardrails and handoff-review protocol.
 */
export function createNightWatchTeam(
  config: NightWatchConfig,
  checkpoint: CheckpointManager,
  logger: ShiftLogger,
): NightWatchRuntime {
  const tools = createNightWatchTools(config, checkpoint);
  const usesLiveModel = config.modelSpec !== "echo";
  const provider: ModelProvider = usesLiveModel
    ? createProviderFromModel(config.modelSpec)
    : echoModel("echo");

  const secretGuardrail = {
    id: "no-secrets-leak",
    description: "Prevent leaking credentials or API keys in agent prompts or outputs.",
    severity: "block" as const,
    check: secretsCheck(),
  };

  const scanner = agent({
    id: "scanner",
    name: "Scanner Agent",
    model: provider.id,
    instructions: [
      "You are the NightWatch Scanner Agent.",
      "Call scan_target_repo to discover failing tests, TypeScript errors, hygiene smells, and open SonarQube issues.",
      "Summarize newly discovered and pending tasks concisely for the Fixer Agent.",
    ].join(" "),
    tools: [tools.scanTargetRepo],
    handoffs: ["fixer"],
    guardrails: [secretGuardrail],
  });

  const fixer = agent({
    id: "fixer",
    name: "Tirion Fixer Agent",
    model: provider.id,
    instructions: [
      "You are the NightWatch Fixer Agent.",
      "For the highest-priority pending task, call run_tirion_fix(taskId) to apply a minimal, clean fix using Tirion.",
      "Report modified files and hand off to the Verifier Agent.",
    ].join(" "),
    tools: [tools.runTirionFix, tools.revertUnverifiedChanges],
    handoffs: ["verifier"],
    guardrails: [secretGuardrail],
  });

  const verifier = agent({
    id: "verifier",
    name: "SonarQube Verifier Agent",
    model: provider.id,
    instructions: [
      "You are the NightWatch Verifier Agent.",
      "Call verify_changes_and_sonar_gate(taskId) to run tests, typecheck, and SonarQube Quality Gate.",
      "If verification fails, call revert_unverified_changes(targetDir) so the repo stays clean.",
    ].join(" "),
    tools: [tools.verifyChangesAndSonarGate, tools.revertUnverifiedChanges],
    handoffs: ["reporter"],
    guardrails: [secretGuardrail],
  });

  const reporter = agent({
    id: "reporter",
    name: "Morning Reporter Agent",
    model: provider.id,
    instructions: [
      "You are the NightWatch Reporter Agent.",
      "Summarize the cycle outcomes accurately—including any errors or retries—for the Morning Report.",
    ].join(" "),
    tools: [],
    guardrails: [secretGuardrail],
  });

  const team = defineTeam({
    id: "nightwatch-team",
    name: "NightWatch Overnight Crew",
    agents: [scanner, fixer, verifier, reporter],
    handoff: "input-and-previous",
    protocol: "handoff-review",
    description: "Autonomous overnight Scanner -> Tirion Fixer -> SonarQube Verifier -> Morning Reporter crew.",
  });

  const app = createOmega({
    providers: [provider],
    tools: tools.all,
    agents: [scanner, fixer, verifier, reporter],
    defaultAgent: "scanner",
    maxTurns: 12,
  });

  async function runCycle(cycle: number): Promise<{ processedTaskId?: string; status: string }> {
    logger.log({
      cycle,
      agent: "scanner",
      level: "info",
      event: `Scanning target workspace ${config.targetDir}`,
    });

    const scanOutcome = await tools.scanTargetRepo.execute(
      { targetDir: config.targetDir },
      {} as never,
    );
    logger.log({
      cycle,
      agent: "scanner",
      level: "info",
      event: "Workspace scan finished",
      detail: scanOutcome as Record<string, unknown>,
    });

    const nextTask = checkpoint.getNextPendingTask();
    if (!nextTask) {
      return { status: "idle" };
    }

    if (usesLiveModel) {
      try {
        logger.log({
          cycle,
          agent: "orchestrator",
          level: "info",
          taskId: nextTask.id,
          event: `Dispatching Omega team workflow with model ${config.modelSpec}`,
        });
        const workflowResult = await app.runWorkflow(
          team,
          `Handle task "${nextTask.id}" (${nextTask.title}) in ${config.targetDir}.`,
        );
        logger.log({
          cycle,
          agent: "reporter",
          level: "info",
          taskId: nextTask.id,
          event: "Omega workflow cycle completed",
          detail: { workflowStatus: workflowResult.status },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        logger.log({
          cycle,
          agent: "orchestrator",
          level: "warn",
          taskId: nextTask.id,
          event: `Omega workflow model step failed (${message}); continuing with deterministic tool handoff.`,
        });
      }
    }

    // Ensure deterministic, checkpointed execution if the task is still pending after workflow step
    const currentTask = checkpoint.getState().tasks.find((t) => t.id === nextTask.id);
    if (!currentTask || currentTask.status === "completed" || currentTask.status === "needs_human") {
      return { processedTaskId: nextTask.id, status: currentTask?.status ?? "completed" };
    }

    checkpoint.transitionTask(nextTask.id, { status: "in_progress" });
    logger.log({
      cycle,
      agent: "fixer",
      level: "info",
      taskId: nextTask.id,
      event: `Invoking Tirion headless fixer (attempt ${currentTask.attempts + 1}/${currentTask.maxAttempts})`,
    });

    const fixResult = (await tools.runTirionFix.execute(
      { taskId: nextTask.id },
      {} as never,
    )) as { ok: boolean; error?: string; filesChanged?: string[] };

    if (!fixResult.ok) {
      logger.log({
        cycle,
        agent: "fixer",
        level: "warn",
        taskId: nextTask.id,
        event: "Tirion fix attempt did not succeed",
        detail: { error: fixResult.error },
      });
      await tools.revertUnverifiedChanges.execute({ targetDir: config.targetDir }, {} as never);
      const updated = checkpoint.getState().tasks.find((t) => t.id === nextTask.id);
      const exhausted = updated ? updated.attempts >= updated.maxAttempts : true;
      checkpoint.transitionTask(nextTask.id, {
        status: exhausted ? "needs_human" : "pending",
      });
      return { processedTaskId: nextTask.id, status: exhausted ? "needs_human" : "retry_queued" };
    }

    logger.log({
      cycle,
      agent: "verifier",
      level: "info",
      taskId: nextTask.id,
      event: "Running verification suite and SonarQube Quality Gate",
    });

    const verifyResult = (await tools.verifyChangesAndSonarGate.execute(
      { taskId: nextTask.id },
      {} as never,
    )) as { passed: boolean; summary: string; sonarGate: string };

    if (!verifyResult.passed) {
      logger.log({
        cycle,
        agent: "verifier",
        level: "warn",
        taskId: nextTask.id,
        event: `Verification failed (${verifyResult.summary}); reverting unverified edits`,
      });
      await tools.revertUnverifiedChanges.execute({ targetDir: config.targetDir }, {} as never);
      return { processedTaskId: nextTask.id, status: "verification_failed" };
    }

    logger.log({
      cycle,
      agent: "verifier",
      level: "info",
      taskId: nextTask.id,
      event: `Task verified and completed (${verifyResult.summary})`,
    });
    return { processedTaskId: nextTask.id, status: "completed" };
  }

  return {
    app,
    team,
    tools,
    usesLiveModel,
    runCycle,
  };
}
