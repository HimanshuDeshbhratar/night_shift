export type TaskStatus =
  | "pending"
  | "in_progress"
  | "fixing"
  | "verifying"
  | "completed"
  | "failed"
  | "needs_human";

export type TaskSource = "sonarqube" | "test_failure" | "typecheck" | "static_hygiene";

export type TaskSeverity = "blocker" | "critical" | "major" | "minor";

export interface NightWatchTask {
  readonly id: string;
  readonly source: TaskSource;
  readonly severity: TaskSeverity;
  readonly title: string;
  readonly description: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly ruleId?: string;
  status: TaskStatus;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  fixSummary?: string;
  filesChanged: string[];
  sonarGatePassed?: boolean;
  testsPassed?: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface SonarIssueSummary {
  readonly key: string;
  readonly rule: string;
  readonly severity: string;
  readonly component: string;
  readonly line?: number;
  readonly message: string;
  readonly type: string;
}

export interface SonarGateStatus {
  readonly configured: boolean;
  readonly status: "OK" | "ERROR" | "WARN" | "NONE" | "UNCONFIGURED";
  readonly details: string;
  readonly conditions: ReadonlyArray<{
    readonly metricKey: string;
    readonly status: string;
    readonly actualValue?: string;
  }>;
}

export interface VerificationResult {
  readonly testsPassed: boolean;
  readonly typecheckPassed: boolean;
  readonly sonarGate: SonarGateStatus;
  readonly summary: string;
  readonly rawError?: string;
}

export interface ShiftCheckpointState {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly targetDir: string;
  status: "running" | "completed" | "stopped" | "failed";
  readonly startedAt: string;
  updatedAt: string;
  endedAt?: string;
  cyclesCompleted: number;
  recoveryCount: number;
  lastRecoveredAt?: string;
  currentTaskId?: string;
  tasks: NightWatchTask[];
  notes: string[];
}

export interface ShiftLogEntry {
  readonly timestamp: string;
  readonly runId: string;
  readonly cycle: number;
  readonly agent: "orchestrator" | "scanner" | "fixer" | "verifier" | "reporter";
  readonly level: "info" | "warn" | "error";
  readonly event: string;
  readonly taskId?: string;
  readonly detail?: Record<string, unknown>;
}

export interface MorningReportData {
  readonly runId: string;
  readonly targetDir: string;
  readonly startedAt: string;
  readonly generatedAt: string;
  readonly durationMinutes: number;
  readonly cyclesCompleted: number;
  readonly recoveryCount: number;
  readonly completedTasks: readonly NightWatchTask[];
  readonly failedTasks: readonly NightWatchTask[];
  readonly pendingTasks: readonly NightWatchTask[];
  readonly sonarGate: SonarGateStatus;
  readonly notes: readonly string[];
}
