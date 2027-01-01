import './source-hooks.mjs'
import { Effect, Schema } from 'effect'

const { WorkerProgram } = await import('@systemfsoftware/effect-daemon-process')

const Order = Schema.Struct({
  act: Schema.Literals(['reject', 'vanish', 'block', 'sick', 'swell', 'serve', 'finish', 'refuse-to-leave']),
  // [times started, times this worker's finalizer ran]
  journal: Schema.instanceOf(Int32Array),
})

let well = true

const afterReady = {
  reject: () => {
    void Promise.reject(new Error('nobody handled this'))
    return Effect.never
  },
  vanish: () => Effect.sync(() => process.exit(0)),
  block: () =>
    Effect.sync(() => {
      while (true) {
        // a worker that is stuck
      }
    }),
  sick: () =>
    Effect.suspend(() => {
      well = false
      return Effect.never
    }),
  swell: () =>
    Effect.suspend(() => {
      const held = Array.from({ length: 1_500_000 }, (_, index) => ({ index, text: `held ${index}` }))
      return Effect.andThen(Effect.never, Effect.sync(() => held.length))
    }),
  serve: () => Effect.never,
  finish: () => Effect.void,
  'refuse-to-leave': () => Effect.never,
}

WorkerProgram.run({
  data: Order,
  healthy: Effect.sync(() => well),
  main: ({ act, journal }, ready) =>
    Effect.gen(function*() {
      const turn = Atomics.add(journal, 0, 1)
      yield* Effect.addFinalizer(() =>
        act === 'refuse-to-leave' ? Effect.never : Effect.sync(() => Atomics.add(journal, 1, 1))
      )
      yield* ready
      // Misbehave once, then serve, so a test can see the replacement settle.
      yield* turn === 0 ? afterReady[act]() : Effect.never
    }),
})
