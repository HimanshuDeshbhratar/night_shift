# NightWatch build plan

NightWatch takes a failing TypeScript check in a team-owned sample app, drafts a minimal fix in an isolated checkout, verifies the change, and leaves a reviewable patch and a morning report. Keep the first release focused on test failures, type errors, and Sonar maintainability findings.

## December 17–18 · Get one task through

1. Register each teammate (up to four), make the project repository public during the event, and import it into SonarQube Cloud. Keep the MIT license. Use Tirion as the primary builder, connect the project with `/config vortex`, and disclose any other AI tools in the README.
2. Use Tirion to restore `src/state/checkpoint.ts` against the existing checkpoint tests. Anchor the `state/` ignore rule to the repository root so runtime state stays private and the source module can be committed.
3. Make `target-sample/` a disposable, independently versioned checkout before running write or rollback operations. Replace the pricing test’s source-string check with a behavioral assertion against the exported function. Fix the Windows subprocess launcher and verify both the test and typecheck commands through it. A direct probe reproduced `spawn EINVAL` when Node tried to launch `npm.cmd` with `execFile`.
4. Run a scanner-to-fixer-to-verifier handoff through Omega with a real provider. Keep the deterministic fallback visible in logs. Complete one task from a failing test through a passing test and a saved patch. Run the existing test suite and coverage.

Copy `.env.example` to `.env` locally and fill in the model and SonarQube settings. Once the checkpoint module and subprocess launcher pass verification, use `npm.cmd run dev -- doctor` and `npm.cmd run test:coverage` from PowerShell before attempting a live shift. The locally installed Omega CLI is available through `npm.cmd exec -- omega --help`.

## December 19–20 · Prove verification and recovery

1. Run coverage and SonarQube analysis on NightWatch’s `main` with the event gate unchanged. The current project configuration excludes the sample app. If runtime sample verification uses SonarQube, configure it under its own project key and wait for the specific analysis submitted by that verification.
2. Save progress at scan, patch, verification, and artifact boundaries. Use stable task IDs, preserve completed work, and recover interrupted work without applying a patch twice. Scope rollback to the current task’s checkout so it preserves earlier results.
3. In a short live rehearsal, finish one task, terminate the runner during the next task, and restart with the same checkpoint. Show the same run ID, one recovery event, and the first task still completed. Verify the current task continues at the appropriate saved boundary.

## December 21–23 · Collect evidence and submit

1. Start the live run on December 21 with a 6.5-hour window and a machine that stays awake. Leave the agents alone for the full window. Keep timestamped handoffs, decisions, checks, and end status in `runs/`. Reserve December 22 for a rerun.
2. Keep the morning report to a page. Show what changed, which checks passed, what recovered after a restart, and which items need human review. Link each patch to its task ID and verification evidence. Review logs for credentials before committing the evidence.
3. Record a demo under three minutes. Spend roughly 30 seconds on Tirion and SonarQube, 40 seconds on a real Omega handoff, 60 seconds on termination and recovery, and 30 seconds on the run timestamps and report.
4. Submit the public repository with README and open-source license, passing SonarQube Cloud link for `main`, six-hour run log, demo video, and Tirion/Omega feedback form by **December 23, 2026 at 11:59 PM IST**.

Suggested ownership for four people is Omega and persistence, Tirion and sample app, SonarQube and verification, and release evidence and submission. Combine roles for a smaller team.

## What judges should be able to verify

| Criterion | Evidence to have ready |
| --- | --- |
| Tirion and SonarQube · 25 | A short Tirion build session with Vortex catching a real maintainability issue, the fix, and the passing event gate on `main`. |
| Omega · 25 | Live agent handoffs with stable task IDs, plus a forced restart during verification that reuses the saved patch and preserves an earlier completed task. |
| Integration · 20 | Route every automated edit through Tirion and release the reviewable patch only after tests, typecheck, and the SonarQube analysis for that exact revision pass. Record an unavailable or failed analysis as blocked and show a rejected patch in rehearsal. |
| Practical value · 20 | Use an isolated team-owned checkout. Show verified work and a genuine escalation in the morning report, with enough evidence for someone to review both. |
| Demo · 10 | Follow one task ID through discovery, edit, restart, and the final verification result. Show the six-hour run timestamps before the video ends. |

Build these proofs before adding a dashboard or more agent roles. The pricing bug is the first smoke test. Include at least one real Sonar maintainability finding in the live workflow so the integration is visible.

[Official rules](https://www.wemakedevs.org/hackathons/nightshift/rules) · [Schedule](https://www.wemakedevs.org/hackathons/nightshift/schedule) · [Sponsor resources](https://www.wemakedevs.org/hackathons/nightshift/resources)
