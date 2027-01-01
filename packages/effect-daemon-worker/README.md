# @systemfsoftware/effect-daemon-worker

The `@systemfsoftware/effect-daemon-spec` medium over worker threads. It supervises each thread on
its own, so a worker that crashes, hangs or outgrows its memory is replaced while the others keep
running. It works on Node.js 26 and on Bun.

## Installation

```sh
pnpm add @systemfsoftware/effect-daemon-worker effect
```

Its peer dependencies, `effect@^4.2.1` and `typescript@>=7.0.0`, come from your project: this package declares them but does not install them, so one copy is shared with the rest of your project.

## Usage

The worker is a module that calls `WorkerProgram.run`:

```ts
// counter.worker.ts
import { WorkerProgram } from '@systemfsoftware/effect-daemon-worker'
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
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { WorkerMedium } from '@systemfsoftware/effect-daemon-worker'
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

## How a worker ends

A worker ended normally only when its program said it finished. The exit code is not enough: Bun
exits 0 after a rejected promise nobody handled.

| What happened                                    | Reported as         |
| ------------------------------------------------ | ------------------- |
| the supervisor asked it to stop                  | `Shutdown`          |
| its program finished                             | `Normal`            |
| its program failed, or it left without finishing | `Abnormal`, by exit |

The cause a worker printed goes to the log. It is not in the report, because a worker can also die
without a word.

## How a worker is known to be alive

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

## Stopping

`Brutal` ends the thread at once. `Graceful` interrupts the program, runs its finalizers, and ends the
thread when the window has passed. `Infinity` waits for as long as the program takes. Each returns
only when the thread has gone.

## Proof

`WorkerMedium.conformanceDriver` runs the medium against the fibre reference on the whole
`Conformance.Scenarios` catalogue, with real worker threads. `pnpm test:bun` runs the unruly workers
on Bun.

## License

Apache-2.0
