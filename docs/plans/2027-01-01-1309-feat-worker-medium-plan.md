---
title: A Worker Thread Medium - Plan
type: feat
date: 2027-01-01
topic: worker-medium
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# A Worker Thread Medium - Plan

## Goal Capsule

- **Objective:** a program that splits its work over worker threads keeps running when one of them crashes, hangs or outgrows its memory, because only that one is replaced.
- **Means:** a new package, `@systemfsoftware/effect-daemon-worker`, that supervises worker threads through the existing medium contract (KTD1).
- **Authority:** the medium contract in `packages/effect-daemon-spec/src/Supervisor/Medium.ts`, then this plan.
- **Stop if:** a conformance scenario can pass only by changing the suite.
- **Delivery:** one pull request.

---

## Product Contract

### Summary

Add a medium for `node:worker_threads` beside the process, socket and cluster ones. It works on Node 26 and on Bun. The worker tells the supervisor when it is ready, when it has finished and that it is still alive.

### Problem Frame

Threads share one process, so a supervisor cannot ask the operating system how one of them is doing. What the runtimes say is also not enough. Measured with Node 26.14.0 and Bun 1.4.2:

| In the worker              | Node                | Bun                           |
| -------------------------- | ------------------- | ----------------------------- |
| uncaught throw             | error event, exit 1 | error event, exit 1           |
| unhandled rejection        | error event, exit 1 | no error event, exit 0        |
| idle, then `terminate()`   | exit 0 or 1         | exit 1                        |
| heap over `resourceLimits` | error event, exit 1 | limit ignored                 |
| `memoryUsage().rss`        | whole process       | whole process                 |
| `memoryUsage().heapUsed`   | this worker         | this worker, with its buffers |

A supervisor that trusts exit code 0 would take a crashed Bun worker for a finished one and not restart it.

### Requirements

**How a worker ends**

- R1. A worker ended normally only if it said so. Any other ending that nobody asked for is abnormal, whatever its exit code.
- R2. A stop the supervisor asked for is reported as a shutdown, whatever the worker said before it.
- R3. `stop` returns only after the worker has exited, in every shutdown mode.

**How a worker is known to be alive**

- R4. A worker whose event loop is blocked fails its probes.
- R5. A program can name its own health check, and a worker whose check answers no fails its probes even though its event loop turns.
- R6. A worker with a heap limit fails its probes while it is over the limit.
- R7. A healthy worker never fails a probe because the supervisor probes faster than the worker beats.

**Using it**

- R8. A program is an entry URL and plain data. The entry calls one function with the Effect to run.
- R9. The same program behaves the same on Node and Bun.
- R10. The cause a worker reports for its own failure reaches the supervisor's log.

### Scope Boundaries

**Not built, and why**

- `resourceLimits` is not offered, because Bun ignores it without an error.
- A limit on resident memory is not offered, because no runtime reports it per thread.
- No check for an unready worker beyond the supervisor's own start deadline, which already covers it.

### Deferred to Follow-Up Work

- A channel for the program's own messages.
- An ending of its own for a worker replaced over its heap limit. Today it counts as a failure against the restart intensity. It needs a change to the core.
- Planned drains and hand-overs.

---

## Planning Contract

### Key Technical Decisions

- KTD1. The package uses `node:worker_threads` directly. `effect/workers` hides the exit event and the exit code, and R1 and R3 need both. Bun implements the same module.
- KTD2. Each worker gets its own `MessageChannel`. A late message from a replaced worker then has no way to reach its successor, so messages carry no generation.
- KTD3. The protocol is a closed schema: `Ready`, `Failed` with the printed cause, and `Stop` the other way. The supervisor decodes every message and ignores one it cannot read.
- KTD4. How a worker ended is one pure decision over the last thing it said, its exit code and whether a stop was asked for. R1 and R2 live only there.
- KTD5. The beat is a counter in a `SharedArrayBuffer`, with the heap use beside it. Reading it costs the supervisor no message and works while the worker is blocked.
- KTD6. A probe answers from how long the counter has stood still, not from whether it moved since the last probe. That gives R7. A worker that has not beaten yet counts from its start.
- KTD7. The declared reporting level is `exit`. A worker can die without a word, so the medium cannot promise a cause. R10 is a log line, not a report.
- KTD9. Two faults in the supervisor are fixed here, because R4 to R6 and the polite stop depend on them. It armed the liveness tick and never probed the child. When its scope closed, it released a child's resources before stopping the child.
- KTD10. How a worker ended is written in the shared memory, not sent. A message can still be on its way when the exit arrives.
- KTD8. The declared group stop is `atomic`, which R3 makes true.

### High-Level Technical Design

```mermaid
sequenceDiagram
  participant S as Supervisor
  participant M as Worker medium
  participant W as Worker
  S->>M: start(program)
  M->>W: new Worker, own port, shared counter
  W-->>M: Ready
  loop every beat, while healthy
    W->>M: counter + 1, heap use
  end
  S->>M: probe
  M-->>S: counter moved recently, heap under limit
  S->>M: stop(graceful)
  M->>W: Stop
  W-->>M: exit
  M-->>S: Stopped
```

| The worker said     | It exited          | We asked | Reported |
| ------------------- | ------------------ | -------- | -------- |
| anything            | yes                | stop     | shutdown |
| `Finished`          | yes                | nothing  | normal   |
| `Failed`            | yes                | nothing  | abnormal |
| nothing, or `Ready` | yes, with any code | nothing  | abnormal |

### Assumptions

- A beat every 100 ms and a silence limit of 2 seconds suit most programs. Both can be set.
- A worker that says `Finished` or `Failed` ends at once, even when its own timers would keep it alive.

---

## Implementation Units

### U1. The package and its decisions

- **Goal:** the package exists, and the two decisions are pure and tested.
- **Requirements:** R1, R2, R4, R6, R7
- **Dependencies:** none
- **Files:** `packages/effect-daemon-worker/` package settings as in `packages/effect-daemon-process/`; `src/WorkerMedium/worker-protocol.schema.ts`, `worker-exit.schema.ts`, `classify-worker-exit.workflow.ts`, `judge-worker-beat.workflow.ts`; tests in `src/__tests__/`
- **Approach:** KTD3, KTD4, KTD6.
- **Patterns to follow:** `packages/effect-daemon-process/src/ProcessMedium/classify-process-exit.workflow.ts`
- **Test scenarios:**
  - For every exit code, an exit without `Finished` is abnormal.
  - For every exit code and last message, a requested stop is a shutdown.
  - A counter that stands still for less than the silence limit is alive, and for longer it is not.
  - A heap above the limit is not alive even when the counter moves.
- **Verification:** the unit tests pass and each decision is exhaustive.

### U6. The supervisor's two faults

- **Goal:** a hung child is replaced, and a closing supervisor stops its children before it releases what they hold.
- **Requirements:** R3, R4, R5, R6 (KTD9)
- **Dependencies:** none
- **Files:** `packages/effect-daemon-spec/src/Supervisor/supervisor-commands.ts`, `supervisor-step.cell.ts`, `Supervisor.ts`; `tests/liveness-probe.integration.test.ts`
- **Approach:** one probe beside the loop for each tick the kernel continues; no answer within a tick is a failed probe.
- **Test scenarios:**
  - A child that answers is left alone.
  - A child that says it is not alive is replaced after two probes.
  - A child that never answers is replaced after two probes.
  - Closing the scope lets a real worker run its finalizers. U3's replacement scenarios hold this, because only a real child shows it.
- **Verification:** the package's whole suite passes.

### U2. The worker's side

- **Goal:** one function runs an Effect inside a worker and speaks the protocol.
- **Requirements:** R1, R5, R8, R9
- **Dependencies:** U1
- **Files:** `src/WorkerProgram/run.ts`, `src/WorkerProgram/mod.ts`
- **Approach:**
  1. Take the port and the counter from the worker's data.
  2. Catch unhandled rejections and report them as `Failed`.
  3. Beat on a timer, only while the program's health check answers yes.
  4. Run the Effect; interrupt it on `Stop`; say how it ended; exit.
- **Test scenarios:** covered by U3, because only a real worker can show them.
- **Verification:** U3 passes.

### U3. The medium

- **Goal:** start, report, probe and stop over real workers.
- **Requirements:** R1 to R8, R10
- **Dependencies:** U2
- **Files:** `src/WorkerMedium/medium.ts`, `mod.ts`, `src/mod.ts`; `tests/worker-medium.integration.test.ts`; `tests/__fixtures__/`
- **Approach:** KTD1, KTD2, KTD5, KTD7, KTD8.
- **Test scenarios:**
  - A worker that rejects a promise nobody handles is restarted.
  - A worker that calls `process.exit(0)` without finishing is restarted.
  - A worker stuck in a loop is replaced, and its neighbour keeps its generation.
  - A worker whose health check answers no is replaced.
  - A worker over its heap limit is replaced.
  - A graceful stop lets the program's finalizers run; one that ignores it is ended after the window.
  - An entry that does not exist ends abnormally and does not hang the start.
- **Verification:** each scenario passes against real worker threads.

### U4. The proof

- **Goal:** the medium matches the fiber reference, on both runtimes.
- **Requirements:** R9
- **Dependencies:** U3
- **Files:** `src/WorkerMedium/conformance-driver.ts`; `tests/medium-conformance.integration.test.ts`; `tests/__fixtures__/on-bun.mjs`
- **Approach:** mirror `packages/effect-daemon-process/src/ProcessMedium/conformance-driver.ts`, with the steps sent over a port of the driver's own.
- **Test scenarios:**
  - Every scripted lifecycle matches the reference.
  - A planted medium that reports ready without starting anything is named as the one that differs.
  - On Bun, every unruly worker of U3 is replaced. This runs by hand, because CI has no Bun.
- **Verification:** the suite passes with no scenario skipped.

### U5. Documents and release

- **Goal:** a stranger can use the package from its README.
- **Requirements:** R8
- **Dependencies:** U3
- **Files:** `packages/effect-daemon-worker/README.md`, `AGENTS.md`, `LICENSE`, `etc/effect-daemon-worker.api.md`; root `AGENTS.md` and `README.md`; `.changeset/`
- **Test expectation:** none -- documents and settings.
- **Verification:** the API report is current and the README's example typechecks.

---

## Verification Contract

| Gate                 | Command                                                         |
| -------------------- | --------------------------------------------------------------- |
| Types                | `pnpm --filter @systemfsoftware/effect-daemon-worker typecheck` |
| Lint                 | `pnpm --filter @systemfsoftware/effect-daemon-worker lint`      |
| Tests                | `pnpm --filter @systemfsoftware/effect-daemon-worker test`      |
| Build and API report | `pnpm --filter @systemfsoftware/effect-daemon-worker build`     |
| Bun                  | `pnpm --filter @systemfsoftware/effect-daemon-worker test:bun`  |
| Package shape        | `pnpm --filter @systemfsoftware/effect-daemon-worker attw`      |

## Definition of Done

- Every requirement has a passing test named in its unit, against real workers where the unit says so.
- The conformance suite passes unchanged.
- Nothing from abandoned attempts is left in the change.
- The pull request is reviewed, approved and merged.
