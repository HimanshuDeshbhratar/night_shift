import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CheckpointManager } from "../src/state/checkpoint.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightwatch-checkpoint-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CheckpointManager (pull-the-plug recovery)", () => {
  it("persists completed tasks and re-queues interrupted in-flight tasks without duplicating work", () => {
    const stateDir = createTempDir();

    const first = CheckpointManager.loadOrCreate({
      stateDir,
      targetDir: "/tmp/sample-repo",
      runId: "run-pull-plug-1",
    });
    expect(first.recovered).toBe(false);

    first.manager.upsertDiscoveredTasks([
      {
        id: "task-done",
        source: "test_failure",
        severity: "critical",
        title: "Fix broken test",
        description: "Test failed",
        maxAttempts: 2,
      },
      {
        id: "task-mid-flight",
        source: "sonarqube",
        severity: "major",
        title: "Remove explicit any",
        description: "Replace any with typed interface",
        maxAttempts: 2,
      },
    ]);

    first.manager.transitionTask("task-done", {
      status: "completed",
      attempts: 1,
      testsPassed: true,
      completedAt: new Date().toISOString(),
    });

    // Simulate sudden SIGKILL while fixing task-mid-flight
    first.manager.transitionTask("task-mid-flight", {
      status: "fixing",
      attempts: 1,
    });

    // Restart process on the same stateDir (pull-the-plug recovery)
    const resumed = CheckpointManager.loadOrCreate({
      stateDir,
      targetDir: "/tmp/sample-repo",
    });

    expect(resumed.recovered).toBe(true);
    const state = resumed.manager.getState();
    expect(state.runId).toBe("run-pull-plug-1");
    expect(state.recoveryCount).toBe(1);

    const doneTask = state.tasks.find((t) => t.id === "task-done");
    const recoveredTask = state.tasks.find((t) => t.id === "task-mid-flight");

    expect(doneTask?.status).toBe("completed");
    expect(recoveredTask?.status).toBe("pending");
    expect(recoveredTask?.attempts).toBe(1);

    // Upserting the same tasks again should not create duplicates
    const newlyAdded = resumed.manager.upsertDiscoveredTasks([
      {
        id: "task-done",
        source: "test_failure",
        severity: "critical",
        title: "Fix broken test",
        description: "Test failed",
        maxAttempts: 2,
      },
    ]);
    expect(newlyAdded).toHaveLength(0);
    expect(resumed.manager.getState().tasks).toHaveLength(2);
  });
});
