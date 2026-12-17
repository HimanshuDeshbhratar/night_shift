# NightWatch — Autonomous Overnight Developer & SonarQube Agent Crew

Built for the **WeMakeDevs Night Shift Hackathon** (sponsored by **Sonar** and **Future AGI**).

NightWatch is a crash-resilient multi-agent crew that patrols a target repository overnight, discovers failing tests, TypeScript errors, hygiene issues, and open **SonarQube** findings, invokes **Tirion** headlessly to repair them, verifies fixes against tests and the **SonarQube Quality Gate**, and writes an honest **Morning Report** for when you wake up.

---

## Architecture

1. **Scanner Agent (`scanner`)** — Scans the target repository (`tests`, `tsc`, static hygiene) and fetches open issues from SonarQube Cloud.
2. **Tirion Fixer Agent (`fixer`)** — Runs Sonar's `tirion --prompt ... --prompt-permission-mode fail-on-ask` headlessly to apply minimal, well-typed fixes.
3. **SonarQube Verifier Agent (`verifier`)** — Re-runs tests, TypeScript checks, and `@sonar/scan` + SonarQube Quality Gate polling. Reverts unverified edits automatically if checks fail.
4. **Morning Reporter Agent (`reporter`)** — Summarizes completed work, Quality Gate posture, crash recoveries, and honest escalations in `reports/latest-morning-report.md`.

All four agents are orchestrated using **`@future-agi/omega-core`** (`agent`, `tool`, `defineTeam`, `createOmega`, `secretsCheck`), with atomic crash-safe checkpointing (`writeJsonFileGuarded` / `readJsonFileSoft`) so the **pull-the-plug test** resumes without repeating completed work.

---

## Quick Start

### 1. Prerequisites
- **Node.js ≥ 22.18**
- **Tirion CLI** (`tirion --version` and authenticate with `tirion auth login`)
- **SonarQube Cloud** project & token (`SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORGANIZATION`)

### 2. Install Dependencies
```bash
npm install
cp .env.example .env
# Fill in your OMEGA_MODEL / API key and SONAR_* credentials in .env
```

### 3. Check Environment (`doctor`)
```bash
npm run dev -- doctor
```

### 4. Run Tests & Coverage
```bash
npm run test:coverage
```

### 5. Run a Dry-Run Demo Shift (on included `target-sample/`)
```bash
npm run dev -- shift --target ./target-sample --cycles 2 --interval-sec 1 --dry-run
```

### 6. Run the Full 6-Hour Overnight Shift
```bash
npm run shift:6h
```
Timestamped run logs are written to `runs/night-shift-<runId>.log` and `runs/night-shift-<runId>.jsonl`.

### 7. Pull-the-Plug Resilience Test
1. Start a shift: `npm run shift:demo`
2. Kill the process mid-run (`Ctrl+C` or close the terminal).
3. Inspect `npm run status` — any in-flight task is safely marked and completed tasks are preserved.
4. Restart `npm run shift:demo` (without `--fresh`) — NightWatch logs the recovery (`recoveryCount += 1`) and resumes from the exact saved step.
# night_shift
