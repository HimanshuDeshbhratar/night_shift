import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const ConfigSchema = z.object({
  targetDir: z.string().min(1),
  stateDir: z.string().min(1),
  runsDir: z.string().min(1),
  reportsDir: z.string().min(1),
  durationHours: z.number().positive(),
  maxCycles: z.number().int().positive().optional(),
  intervalSec: z.number().nonnegative(),
  maxRetriesPerTask: z.number().int().min(1).max(10),
  tirionTimeoutSec: z.number().int().positive(),
  modelSpec: z.string().min(1),
  tirionBin: z.string().min(1),
  tirionAccess: z.enum(["manual", "workspace", "auto", "full"]),
  sonarHostUrl: z.string().url(),
  sonarOrganization: z.string().optional(),
  sonarProjectKey: z.string().optional(),
  sonarToken: z.string().optional(),
  dryRun: z.boolean(),
});

export type NightWatchConfig = z.infer<typeof ConfigSchema>;

export interface CliOverrides {
  targetDir?: string;
  durationHours?: number;
  maxCycles?: number;
  intervalSec?: number;
  dryRun?: boolean;
  modelSpec?: string;
}

function parseOptionalInt(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePositiveNumber(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Resolves NightWatch runtime configuration from environment variables and CLI overrides.
 */
export function loadConfig(overrides: CliOverrides = {}): NightWatchConfig {
  const cwd = process.cwd();
  const homeDir = process.env.HOME ?? "";
  const defaultTirion = homeDir ? path.join(homeDir, ".local", "bin", "tirion") : "tirion";

  const raw = {
    targetDir: path.resolve(overrides.targetDir ?? process.env.NIGHTWATCH_TARGET_DIR ?? path.join(cwd, "target-sample")),
    stateDir: path.resolve(process.env.NIGHTWATCH_STATE_DIR ?? path.join(cwd, "state")),
    runsDir: path.resolve(process.env.NIGHTWATCH_RUNS_DIR ?? path.join(cwd, "runs")),
    reportsDir: path.resolve(process.env.NIGHTWATCH_REPORTS_DIR ?? path.join(cwd, "reports")),
    durationHours: overrides.durationHours ?? parsePositiveNumber(process.env.NIGHTWATCH_DURATION_HOURS, 6),
    maxCycles: overrides.maxCycles ?? parseOptionalInt(process.env.NIGHTWATCH_MAX_CYCLES),
    intervalSec: overrides.intervalSec ?? parsePositiveNumber(process.env.NIGHTWATCH_INTERVAL_SEC, 120),
    maxRetriesPerTask: parseOptionalInt(process.env.NIGHTWATCH_MAX_RETRIES) ?? 2,
    tirionTimeoutSec: parseOptionalInt(process.env.NIGHTWATCH_TIRION_TIMEOUT_SEC) ?? 300,
    modelSpec: overrides.modelSpec ?? process.env.OMEGA_MODEL ?? "echo",
    tirionBin: process.env.TIRION_BIN ?? defaultTirion,
    tirionAccess: (process.env.TIRION_ACCESS as NightWatchConfig["tirionAccess"] | undefined) ?? "workspace",
    sonarHostUrl: process.env.SONAR_HOST_URL ?? "https://sonarcloud.io",
    sonarOrganization: process.env.SONAR_ORGANIZATION || undefined,
    sonarProjectKey: process.env.SONAR_PROJECT_KEY || undefined,
    sonarToken: process.env.SONAR_TOKEN || undefined,
    dryRun: overrides.dryRun ?? process.env.NIGHTWATCH_DRY_RUN === "true",
  };

  return ConfigSchema.parse(raw);
}

/**
 * Redacts known secret values before persisting logs or reports.
 */
export function redactSecrets(input: string): string {
  const secretKeys = [
    "SONAR_TOKEN",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "OMEGA_API_KEY",
  ];

  let sanitized = input;
  for (const key of secretKeys) {
    const val = process.env[key];
    if (val && val.length >= 6) {
      sanitized = sanitized.split(val).join(`[REDACTED:${key}]`);
    }
  }
  return sanitized;
}
