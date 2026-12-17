import { loadConfig } from "../config.js";
import { runSonarScanner } from "../tools/sonarqube-client.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const target = process.argv[2] ?? process.cwd();
  const result = await runSonarScanner(config, target);
  console.log(result.message);
  if (!result.success) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
