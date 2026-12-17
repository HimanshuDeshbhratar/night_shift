import { loadConfig, type CliOverrides } from "./config.js";
import { buildMorningReportData, writeMorningReport } from "./reporting/morning-report.js";
import { runNightShift } from "./shift/runner.js";
import { CheckpointManager } from "./state/checkpoint.js";
import { fetchSonarQualityGate, isSonarConfigured } from "./tools/sonarqube-client.js";
import { checkTirionAvailable } from "./tools/tirion-runner.js";

function parseArgs(argv: readonly string[]): {
  command: string;
  overrides: CliOverrides;
  runId?: string;
  fresh: boolean;
} {
  const [, , command = "help", ...rest] = argv;
  const overrides: CliOverrides = {};
  let runId: string | undefined;
  let fresh = false;

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const next = rest[i + 1];
    switch (arg) {
      case "--target":
        if (next) {
          overrides.targetDir = next;
          i += 1;
        }
        break;
      case "--duration-hours":
        if (next) {
          overrides.durationHours = Number(next);
          i += 1;
        }
        break;
      case "--cycles":
        if (next) {
          overrides.maxCycles = Number.parseInt(next, 10);
          i += 1;
        }
        break;
      case "--interval-sec":
        if (next) {
          overrides.intervalSec = Number(next);
          i += 1;
        }
        break;
      case "--model":
        if (next) {
          overrides.modelSpec = next;
          i += 1;
        }
        break;
      case "--run-id":
        if (next) {
          runId = next;
          i += 1;
        }
        break;
      case "--dry-run":
        overrides.dryRun = true;
        break;
      case "--fresh":
        fresh = true;
        break;
      default:
        break;
    }
  }

  return { command, overrides, runId, fresh };
}

async function handleDoctor(overrides: CliOverrides): Promise<void> {
  const config = loadConfig(overrides);
  const tirion = await checkTirionAvailable(config.tirionBin);
  const sonarConfigured = isSonarConfigured(config);

  console.log("=== NightWatch Doctor ===");
  console.log(`Node.js:          ${process.version}`);
  console.log(`Target Workspace: ${config.targetDir}`);
  console.log(`Omega Model:      ${config.modelSpec}`);
  console.log(`Tirion CLI:       ${tirion.available ? `OK (${tirion.version})` : `MISSING (${tirion.error})`}`);
  console.log(`SonarQube Cloud:  ${sonarConfigured ? `CONFIGURED (${config.sonarProjectKey})` : "UNCONFIGURED (set SONAR_TOKEN & SONAR_PROJECT_KEY in .env)"}`);
}

async function handleStatus(overrides: CliOverrides): Promise<void> {
  const config = loadConfig(overrides);
  const state = CheckpointManager.readExisting(config.stateDir);
  if (!state) {
    console.log("No checkpoint found yet. Run `npm run shift` or `npm run shift:demo` first.");
    return;
  }

  const completed = state.tasks.filter((t) => t.status === "completed").length;
  const pending = state.tasks.filter((t) => t.status === "pending").length;
  const escalated = state.tasks.filter((t) => t.status === "needs_human" || t.status === "failed").length;

  console.log("=== NightWatch Shift Status ===");
  console.log(`Run ID:           ${state.runId}`);
  console.log(`Status:           ${state.status}`);
  console.log(`Cycles Completed: ${state.cyclesCompleted}`);
  console.log(`Recoveries:       ${state.recoveryCount}`);
  console.log(`Tasks:            ${completed} completed | ${pending} pending | ${escalated} escalated | ${state.tasks.length} total`);
}

async function handleReport(overrides: CliOverrides): Promise<void> {
  const config = loadConfig(overrides);
  const state = CheckpointManager.readExisting(config.stateDir);
  if (!state) {
    console.log("No checkpoint state found to generate a report from.");
    return;
  }
  const gate = await fetchSonarQualityGate(config);
  const data = buildMorningReportData(state, gate);
  const { reportPath, latestPath } = writeMorningReport(config.reportsDir, data);
  console.log(`Generated Morning Report:\n- ${reportPath}\n- ${latestPath}`);
}

function printHelp(): void {
  console.log(`NightWatch — Autonomous Overnight Developer & SonarQube Agent Crew

Usage:
  nightwatch shift [options]    Run (or resume) an overnight shift
  nightwatch status             Inspect current checkpoint state
  nightwatch report             Generate Morning Report from latest checkpoint
  nightwatch doctor             Verify Node, Omega, Tirion CLI, and SonarQube config

Options:
  --target <dir>                Target repository directory (default: ./target-sample)
  --duration-hours <n>          Maximum shift duration in hours (default: 6)
  --cycles <n>                  Stop after N cycles (useful for local demos)
  --interval-sec <n>            Wait seconds between patrol cycles (default: 120)
  --model <spec>                Omega model spec (e.g., openai:gpt-4o-mini or echo)
  --run-id <id>                 Explicit run ID for logs & reports
  --fresh                       Ignore previous unfinished checkpoint and start fresh
  --dry-run                     Simulate Tirion edits without modifying files
`);
}

async function main(): Promise<void> {
  const { command, overrides, runId, fresh } = parseArgs(process.argv);

  switch (command) {
    case "shift": {
      const summary = await runNightShift(loadConfig(overrides), { runId, forceFresh: fresh });
      console.log("\n=== Shift Complete ===");
      console.log(JSON.stringify(summary, null, 2));
      break;
    }
    case "status":
      await handleStatus(overrides);
      break;
    case "report":
      await handleReport(overrides);
      break;
    case "doctor":
      await handleDoctor(overrides);
      break;
    default:
      printHelp();
      break;
  }
}

main().catch((err: unknown) => {
  console.error("NightWatch error:", err);
  process.exit(1);
});
