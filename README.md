# BOXER BLAST · Fan-out / Fan-in simulator

[Open the live demo](https://andrewyu.co/11-fanout-fanin-orchestrator/)

Nine synthetic projects start together. Eight verify, and job `06` times out. Can a release close after one retry? What if two receipts disagree?

## Try it

1. Choose **Retry job 06**. Its lane keeps the failed attempt and adds a second one. The other eight jobs keep their original receipts.
2. Select project `03` in the receipt inspector. Its repository is `cipher-kit`. Choose **Replay receipt** and check that the count stays at 9/9.
3. Choose **Inject conflict**. The gate enters **REVIEW** even with 9/9 verified. Compare the two revisions, then choose **Keep original** to dismiss the incoming one.
4. Choose **Replay run** to reset all simulated state. Use **Pause**, **Next step** and **Resume** to follow transitions. Select any timeline row to inspect that project. **View all** opens the full event log, newest first.

## How it works

[orchestrator.mjs](orchestrator.mjs) holds the project manifest, event queue, job histories and receipt ledger. [app.mjs](app.mjs) renders that model and controls playback.

**Fan-out.** All nine jobs start queued at time zero. A sorted event queue interleaves their independent schedules on one clock, measured in tenths of a simulated second. A step processes every transition at the next timestamp. Timed playback targets 2× speed. All nine jobs are running by 0.9s.

**Attempts.** Successful jobs follow `queued → running → built → published → verified`. Job `06` first follows `queued → running → failed`. Once the initial queue drains, retry schedules only the failed job. Each attempt retains its timestamps and states.

**Reconciliation.** A verified transition emits a receipt. The stable, two-character project ID is the lookup key. For example, the manifest maps `03` directly to `cipher-kit`. The repository name is receipt data. Unknown IDs and premature receipts are rejected.

- An accepted receipt occupies one slot per project. Equality compares `projectId`, `repo`, `revision`, `state` and `attempt` by value, independent of field order.
- A duplicate adds no slot and cannot clear a dispute. The event log records replays of accepted receipts.
- A different valid receipt for an accepted ID goes into a separate review list. The original stays frozen. Keeping the original resolves that ID only.

**Fan-in.** The numerator is the number of distinct accepted verified IDs. The denominator is the nine projects in the manifest. Any unresolved dispute takes priority over the count. Otherwise the gate is pending while work remains, blocked if the queue drains short of nine, and closed when all nine have verified.

## Run and test

No build, package install, API keys or external services are needed. From the repository root, serve the ES modules over HTTP with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://127.0.0.1:8000/). Run the deterministic tests with Node.js 18 or newer.

```sh
node --test tests/*.test.mjs
```

## Evidence

The [eight tests](tests/orchestrator.test.mjs) exercise overlapping execution, equal-time events, premature receipts, retry isolation, ID routing, duplicate delivery, disputes and equivalent results across playback modes. They use no timers or network calls.

These results were also checked in Chrome with the demo controls at desktop and phone widths.

| Check | Observed result |
| --- | --- |
| Step to 3.1s | Project 03 is built. Fan-in is 0/9. |
| Finish the initial run at 12.0s | Only 06 failed. Fan-in is blocked at 8/9. |
| Retry to 16.0s | Only 06 has attempt 2. The eight original receipts match and fan-in closes at 9/9. |
| Replay 03 | One receipt remains for 03. Fan-in stays closed at 9/9. |
| Inject revision `fa17ed0` for 03 | Original `b74d20e` remains. REVIEW blocks closure at 9/9. |
| Inject before retry, then retry on mobile | REVIEW persists until **Keep original**. |

## Scope and limitations

This is a browser simulation. One JavaScript event loop models overlapping work. It launches no workers, builds, deployments or live verification probes. Timings, repository names, revisions and failures are synthetic. The clock measures simulated time, so the demo provides no infrastructure performance data. All state lives in memory and resets on refresh or full replay. Review offers one decision, keeping the original receipt.

GitHub Pages serves the static files from the root of `main`. The bundled [Geist font](assets/geist-LICENSE.txt) is licensed under the SIL Open Font License 1.1.
