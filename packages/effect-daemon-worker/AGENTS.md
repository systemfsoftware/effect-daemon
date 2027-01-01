# AGENTS.md — `@systemfsoftware/effect-daemon-worker`

The `effect-daemon-spec` medium over worker threads, on Node.js and Bun. Root `AGENTS.md` governs.

## Rules

- **DSW-1** Only `src/worker-threads.ts` imports `node:worker_threads`.
- **DSW-2** An exit code never makes an ending normal. What the worker wrote in shared memory does (`classify-worker-exit.workflow.ts`).
  - Why: Bun 1.4.2 exits 0 after a rejection nobody handled, and sends no error event.
- **DSW-3** The worker writes how it ended in shared memory before it exits, never in a message.
  - Why: a message can still be on its way when the exit arrives.
- **DSW-4** This package mints no `CauseReport`. A printed cause goes to the log.
- **DSW-5** `stop` returns only after the thread's exit event, in every mode. The `atomic` group stop depends on it.
- **DSW-6** Run `pnpm test:bun` after changing either side of the protocol. CI runs Node only.

## Verification

```bash
pnpm --filter @systemfsoftware/effect-daemon-worker typecheck
pnpm --filter @systemfsoftware/effect-daemon-worker lint
pnpm --filter @systemfsoftware/effect-daemon-worker test
pnpm --filter @systemfsoftware/effect-daemon-worker build
```
