import { scan } from "@sonar/scan";
import type { NightWatchConfig } from "../config.js";
import type { NightWatchTask, SonarGateStatus, SonarIssueSummary } from "../types.js";

export function isSonarConfigured(config: Pick<NightWatchConfig, "sonarToken" | "sonarProjectKey">): boolean {
  return Boolean(config.sonarToken && config.sonarProjectKey);
}

/**
 * Triggers a SonarQube analysis via @sonar/scan against the configured SonarQube Cloud/Server project.
 */
export async function runSonarScanner(
  config: Pick<NightWatchConfig, "sonarHostUrl" | "sonarToken" | "sonarProjectKey" | "sonarOrganization">,
  targetDir: string,
): Promise<{ success: boolean; message: string }> {
  if (!config.sonarToken || !config.sonarProjectKey) {
    return {
      success: false,
      message: "SonarQube is not configured (set SONAR_TOKEN and SONAR_PROJECT_KEY in .env).",
    };
  }

  try {
    const options: Record<string, string> = {
      "sonar.projectKey": config.sonarProjectKey,
      "sonar.projectBaseDir": targetDir,
      "sonar.sources": "src",
      "sonar.tests": "tests",
      "sonar.javascript.lcov.reportPaths": "coverage/lcov.info",
      "sonar.typescript.lcov.reportPaths": "coverage/lcov.info",
    };
    if (config.sonarOrganization) {
      options["sonar.organization"] = config.sonarOrganization;
    }

    await scan({
      serverUrl: config.sonarHostUrl,
      token: config.sonarToken,
      options,
    });

    return {
      success: true,
      message: `SonarQube scan completed for ${config.sonarProjectKey}.`,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      message: `SonarQube scan error: ${message}`,
    };
  }
}

/**
 * Queries open issues from SonarQube Cloud / Server Web API.
 */
export async function fetchOpenSonarIssues(
  config: Pick<NightWatchConfig, "sonarHostUrl" | "sonarToken" | "sonarProjectKey">,
): Promise<SonarIssueSummary[]> {
  if (!config.sonarToken || !config.sonarProjectKey) {
    return [];
  }

  const url = new URL("/api/issues/search", config.sonarHostUrl);
  url.searchParams.set("componentKeys", config.sonarProjectKey);
  url.searchParams.set("resolved", "false");
  url.searchParams.set("ps", "50");

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${config.sonarToken}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`SonarQube issues API failed (${response.status} ${response.statusText})`);
  }

  const data = (await response.json()) as {
    issues?: Array<{
      key: string;
      rule: string;
      severity: string;
      component: string;
      line?: number;
      message: string;
      type: string;
    }>;
  };

  return (data.issues ?? []).map((issue) => ({
    key: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    component: issue.component,
    line: issue.line,
    message: issue.message,
    type: issue.type,
  }));
}

/**
 * Fetches the current SonarQube Quality Gate status for the project.
 */
export async function fetchSonarQualityGate(
  config: Pick<NightWatchConfig, "sonarHostUrl" | "sonarToken" | "sonarProjectKey">,
): Promise<SonarGateStatus> {
  if (!config.sonarToken || !config.sonarProjectKey) {
    return {
      configured: false,
      status: "UNCONFIGURED",
      details: "SonarQube Cloud credentials not configured yet (set SONAR_TOKEN and SONAR_PROJECT_KEY).",
      conditions: [],
    };
  }

  const url = new URL("/api/qualitygates/project_status", config.sonarHostUrl);
  url.searchParams.set("projectKey", config.sonarProjectKey);

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${config.sonarToken}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    return {
      configured: true,
      status: "NONE",
      details: `SonarQube Quality Gate API returned ${response.status} ${response.statusText}.`,
      conditions: [],
    };
  }

  const payload = (await response.json()) as {
    projectStatus?: {
      status?: "OK" | "ERROR" | "WARN" | "NONE";
      conditions?: Array<{
        metricKey: string;
        status: string;
        actualValue?: string;
      }>;
    };
  };

  const status = payload.projectStatus?.status ?? "NONE";
  const conditions = payload.projectStatus?.conditions ?? [];
  return {
    configured: true,
    status,
    details: status === "OK" ? "SonarQube Quality Gate passed." : `SonarQube Quality Gate status: ${status}`,
    conditions,
  };
}

/**
 * Converts SonarQube API issues into NightWatch tasks.
 */
export function sonarIssuesToTasks(
  issues: readonly SonarIssueSummary[],
  maxAttempts: number,
): Array<Omit<NightWatchTask, "status" | "attempts" | "filesChanged" | "createdAt" | "updatedAt">> {
  return issues.map((issue) => {
    const filePart = issue.component.includes(":") ? issue.component.split(":").slice(1).join(":") : issue.component;
    return {
      id: `sonar:${issue.key}`,
      source: "sonarqube",
      severity: mapSonarSeverity(issue.severity),
      title: `[Sonar ${issue.rule}] ${issue.message}`,
      description: `SonarQube ${issue.type} (${issue.severity}) in ${filePart}${issue.line ? `:${issue.line}` : ""}: ${issue.message}`,
      filePath: filePart,
      line: issue.line,
      ruleId: issue.rule,
      maxAttempts,
    };
  });
}

function mapSonarSeverity(severity: string): NightWatchTask["severity"] {
  switch (severity.toUpperCase()) {
    case "BLOCKER":
      return "blocker";
    case "CRITICAL":
      return "critical";
    case "MAJOR":
      return "major";
    default:
      return "minor";
  }
}
