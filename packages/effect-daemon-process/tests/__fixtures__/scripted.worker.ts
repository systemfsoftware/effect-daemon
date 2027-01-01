import './source-hooks.mjs'
import { Deferred, Effect, Option, Schema } from 'effect'

const { WorkerProgram } = await import('@systemfsoftware/effect-daemon-process')

const Script = Schema.Struct({
  steps: Schema.instanceOf(Int32Array),
  row: Schema.Int,
  stepNames: Schema.Array(
    Schema.Literals(['BecomeReady', 'ExitNormal', 'ExitAbnormal', 'IgnoreGracefulStop', 'NeverBecomeReady']),
  ),
})

WorkerProgram.run({
  data: Script,
  main: ({ steps, row, stepNames }, ready) =>
    Effect.gen(function*() {
      const mine = 1 + Atomics.add(steps, 0, 1) * row
      const done = yield* Deferred.make<void>()
      let patient = false
      const acts = {
        BecomeReady: ready,
        ExitNormal: Deferred.succeed(done, void 0),
        ExitAbnormal: Deferred.die(done, new Error('told to fail')),
        IgnoreGracefulStop: Effect.sync(() => {
          patient = true
        }),
        NeverBecomeReady: Effect.void,
      }
      yield* Effect.addFinalizer(() => Effect.suspend(() => (patient ? Effect.never : Effect.void)))
      yield* Effect.forkScoped(Effect.gen(function*() {
        let taken = 0
        while (true) {
          while (taken < Atomics.load(steps, mine)) {
            taken += 1
            yield* Option.match(Option.fromNullishOr(stepNames[Atomics.load(steps, mine + taken)]), {
              onNone: () => Effect.void,
              onSome: (step) => acts[step],
            })
          }
          yield* Effect.sleep(2)
        }
      }))
      yield* Deferred.await(done)
    }),
})
