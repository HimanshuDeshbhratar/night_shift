import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NightWatchTask, ShiftCheckpointState, TaskStatus } from "../types.js";

type DiscoveredTask = Omit<NightWatchTask, "status" | "attempts" | "filesChanged" | "createdAt" | "updatedAt">;
const inFlight = new Set<TaskStatus>(["in_progress", "fixing", "verifying"]);
const filename = "checkpoint.json";

export class CheckpointManager {
  private constructor(private readonly stateDir: string, private readonly state: ShiftCheckpointState) {}

  static readExisting(stateDir: string): ShiftCheckpointState | undefined {
    const file = path.join(stateDir, filename);
    if (!fs.existsSync(file)) return undefined;
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as ShiftCheckpointState;
    if (state.schemaVersion !== 1) throw new Error("Unsupported checkpoint version");
    return state;
  }

  static loadOrCreate(options: { stateDir: string; targetDir: string; runId?: string; forceFresh?: boolean }) {
    const { stateDir, targetDir } = options;
    const previous = options.forceFresh ? undefined : this.readExisting(stateDir);
    const now = new Date().toISOString();
    if (previous?.status === "running") {
      if (path.resolve(previous.targetDir) !== path.resolve(targetDir)) {
        throw new Error("Checkpoint belongs to another target; use a fresh run");
      }
      for (const task of previous.tasks) {
        if (inFlight.has(task.status)) {
          task.status = "pending";
          task.updatedAt = now;
        }
      }
      delete previous.currentTaskId;
      previous.recoveryCount++;
      previous.lastRecoveredAt = now;
      const manager = new CheckpointManager(stateDir, previous);
      manager.save();
      return { manager, recovered: true };
    }
    fs.mkdirSync(stateDir, { recursive: true });
    const manager = new CheckpointManager(stateDir, {
      schemaVersion: 1, runId: options.runId ?? randomUUID(), targetDir, status: "running",
      startedAt: now, updatedAt: now, cyclesCompleted: 0, recoveryCount: 0, tasks: [], notes: [],
    });
    manager.save();
    return { manager, recovered: false };
  }

  private save() {
    this.state.updatedAt = new Date().toISOString();
    const file = path.join(this.stateDir, filename);
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(temp, file);
  }

  getState(): Readonly<ShiftCheckpointState> { return this.state; }

  countByStatus(status: TaskStatus) { return this.state.tasks.filter(t => t.status === status).length; }

  getNextPendingTask() { return this.state.tasks.find(t => t.status === "pending"); }

  upsertDiscoveredTasks(discovered: readonly DiscoveredTask[]) {
    const ids = new Set(this.state.tasks.map(t => t.id));
    const added: NightWatchTask[] = [];
    const now = new Date().toISOString();
    for (const task of discovered) {
      if (ids.has(task.id)) continue;
      ids.add(task.id);
      added.push({ ...task, status: "pending", attempts: 0, filesChanged: [], createdAt: now, updatedAt: now });
    }
    if (added.length) {
      this.state.tasks.push(...added);
      this.save();
    }
    return added;
  }

  transitionTask(id: string, changes: Partial<NightWatchTask>) {
    const task = this.state.tasks.find(t => t.id === id);
    if (!task) throw new Error(`Unknown task: ${id}`);
    Object.assign(task, changes, { updatedAt: new Date().toISOString() });
    if (inFlight.has(task.status)) this.state.currentTaskId = id;
    else if (this.state.currentTaskId === id) delete this.state.currentTaskId;
    this.save();
  }

  recordCycleCompleted() {
    this.state.cyclesCompleted++;
    this.save();
  }

  addNote(note: string) {
    this.state.notes.push(note);
    this.save();
  }

  finalizeRun(status: Exclude<ShiftCheckpointState["status"], "running">) {
    this.state.status = status;
    this.state.endedAt = new Date().toISOString();
    this.save();
  }
}
