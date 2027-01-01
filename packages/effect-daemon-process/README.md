# @systemfsoftware/effect-daemon-process

Two `@systemfsoftware/effect-daemon-spec` media for children that run outside the supervisor's own
fibre. `ProcessMedium` runs a child as an operating-system process: its exit status and terminating
signal are reported as observed, and its shutdown maps onto SIGTERM and SIGKILL. `WorkerMedium` runs a
child as a [worker thread](#worker-threads).

## Installation

```sh
pnpm add @systemfsoftware/effect-daemon-process effect
```

Its peer dependencies, `effect@^4.2.1` and `typescript@>=7.0.0`, come from your project: this package declares them but does not install them, so one copy is shared with the rest of your project.

## Features

- **A command is the child.** The program is a `ChildProcess.Command` — argv, environment, cwd,
  inherited descriptors — and the medium spawns it once per incarnation through whichever
  `ChildProcessSpawner` the composition root provides.
- **Readiness read from standard output.** `readyLine` names the line that counts as ready; without
  it a child is ready as soon as it is spawned. Readiness is raced against the supervisor's start
  deadline like any other medium signal, and a child that never writes its line misses the deadline.
- **Exit status and signal reported as received.** A non-zero exit code and a signal death each
  become an `ExitReport`; a clean exit is `Normal`. Nothing claims a `Cause`, because a process does
  not hand one over.
- **The operating system's own signals.** `Brutal` sends SIGKILL at once, `Graceful` sends SIGTERM
  and lets the mode's window elapse before the force, and `Infinity` sends SIGTERM and waits for the
  child to end.
- **Proven against a real oracle.** `ProcessMedium.conformanceDriver` proves the medium against the
  fibre reference on the whole `Conformance.Scenarios` catalogue, with a Node fixture program whose
  control channel scripts the child's own stdin.

## Usage

```ts
import { NodeChildProcessSpawner, NodeFileSystem, NodePath } from '@effect/platform-node-shared'
import { ProcessMedium } from '@systemfsoftware/effect-daemon-process'
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Effect, Layer } from 'effect'
import { ChildProcess } from 'effect/process'

const program = ChildProcess.make('node', ['server.js'], { env: { PORT: '8080' } })

const supervisor = Supervisor.make('api').pipe(
  Supervisor.children([
    Supervisor.ChildSpecs.on(ProcessMedium.port)('api', program, {
      restartType: 'transient',
      shutdown: { _tag: 'Graceful', millis: 5_000 },
      startTimeoutMillis: 2_000,
    }),
  ]),
)

const Api = Layer.provide(
  supervisor.layer,
  Layer.merge(
    ProcessMedium.layer({ readyLine: 'listening' }),
    NodeChildProcessSpawner.layer.pipe(Layer.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer))),
  ),
)
```

`ProcessMedium.layer(options)` binds the port to a medium; the spawner stays the composition root's
choice, so the same supervisor runs on any platform that provides one. The medium reads `stdout` for
the readiness line, so a program that needs it should write it there.

## What an abnormal termination carries

The medium declares `{ reporting: 'exit', groupStop: 'atomic' }`, so every failure it reports is an
`ExitReport`:

| Child outcome                        | `code`        | `signal`                                                |
| ------------------------------------ | ------------- | ------------------------------------------------------- |
| A clean exit (`0`)                   | —             | — (reported as `Normal`)                                |
| Any other exit code                  | the exit code | empty — no signal ended it                              |
| Killed by a signal                   | `0`           | the signal the platform names, e.g. `SIGKILL`           |
| Stopped by the supervisor            | —             | — (reported as `Shutdown`)                              |
| A spawn failure, e.g. a missing file | —             | — (the start fails with the platform's `PlatformError`) |

## Stopping a child

`stop(evidence, mode)` latches the child's report as `Shutdown` before any signal goes out — the
ordering the fibre medium gives an interrupted fibre — and then sends the mode's signal. The stop
returns only once the platform's `kill` has awaited the process group's exit, which is what the
`atomic` declaration promises: no child is left running once the group stop returns.

## Proving the medium

```ts
const proof = Effect.gen(function*() {
  const report = yield* Conformance.prove(ProcessMedium.conformanceDriver({ fixturePath: './child-script.mjs' }))
  return Conformance.isConforming(report) // every scripted lifecycle matched the fibre reference
})
```

The driver launches `node <fixturePath>` once per incarnation, each with its own stdin channel.
`control.advance(step, generation)` writes the step to exactly that generation's child. A step
for an incarnation that has not started yet is held until it starts, so a child that is still
stopping can never take a step meant for its successor. `ProcessMedium.fixtureReadyLine`
(`READY`) is the line the fixture writes when a `BecomeReady` step reaches it, which is what a
medium under proof reads as readiness.

## Verification

```bash
pnpm --filter @systemfsoftware/effect-daemon-process typecheck
pnpm --filter @systemfsoftware/effect-daemon-process lint
pnpm --filter @systemfsoftware/effect-daemon-process test
pnpm --filter @systemfsoftware/effect-daemon-process build
```

## Worker threads

`WorkerMedium` runs each child as a worker thread, on Node.js 26 and on Bun. A worker that crashes, hangs or
outgrows its memory is replaced while the others keep running.

The worker is a module that calls `WorkerProgram.run`:

```ts
// counter.worker.ts
import { WorkerProgram } from '@systemfsoftware/effect-daemon-process'
import { Effect, Schema } from 'effect'

WorkerProgram.run({
  data: Schema.Struct({ name: Schema.String }),
  main: ({ name }, ready) =>
    Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.log(`${name} is leaving`))
      yield* ready
      yield* Effect.never
    }),
})
```

The supervisor names that module:

```ts
import { WorkerMedium } from '@systemfsoftware/effect-daemon-process'
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Effect, Layer } from 'effect'

const supervisor = Supervisor.make('counters').pipe(
  Supervisor.livenessTick(1_000),
  Supervisor.children([
    Supervisor.ChildSpecs.on(WorkerMedium.port)('first', {
      entry: new URL('./counter.worker.js', import.meta.url),
      data: { name: 'first' },
      heapLimitBytes: 256 * 1024 * 1024,
    }, { shutdown: { _tag: 'Graceful', millis: 5_000 } }),
  ]),
)

Effect.runFork(Layer.launch(Layer.provide(supervisor.layer, WorkerMedium.layer())))
```

### How a worker ends

A worker ended normally only when its program said it finished. The exit code is not enough: Bun
exits 0 after a rejected promise nobody handled.

| What happened                                    | Reported as         |
| ------------------------------------------------ | ------------------- |
| the supervisor asked it to stop                  | `Shutdown`          |
| its program finished                             | `Normal`            |
| its program failed, or it left without finishing | `Abnormal`, by exit |

The cause a worker printed goes to the log. It is not in the report, because a worker can also die
without a word.

### How a worker is known to be alive

Every 100 milliseconds a worker counts up in memory it shares with the supervisor. A probe fails when:

- the count has stood still for 2 seconds, so the worker is stuck. `beatEveryMillis` and
  `silentAfterMillis` on `WorkerMedium.layer` change both times.
- the program's own `healthy` check answers no or never answers. Give one when the program can stop
  working while its event loop still turns.
- its heap is over `heapLimitBytes`. Set it to what one worker may use; a replaced worker counts
  against the restart intensity like a crash.

The supervisor replaces a worker after two failed probes in a row.

Two limits are missing on purpose. `resourceLimits` is not offered, because Bun ignores it without an
error. A limit on resident memory is not offered, because no runtime reports it for one thread.

### Stopping

`Brutal` ends the thread at once. `Graceful` interrupts the program, runs its finalizers, and ends the
thread when the window has passed. `Infinity` waits for as long as the program takes. Each returns
only when the thread has gone.

### Proof

`WorkerMedium.conformanceDriver` runs the medium against the fibre reference on the whole
`Conformance.Scenarios` catalogue, with real worker threads. `pnpm test:bun` runs the unruly workers
on Bun.

## License

Apache-2.0
