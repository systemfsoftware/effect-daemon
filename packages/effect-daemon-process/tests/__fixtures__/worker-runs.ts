import { WorkerMedium } from '@systemfsoftware/effect-daemon-process'
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Effect, Match, Option, Ref, Stream } from 'effect'

const entry = new URL('./misbehaving.worker.ts', import.meta.url)

export type Act = 'reject' | 'vanish' | 'block' | 'sick' | 'swell'

const makeJournal = (): Int32Array => new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT))

const medium = WorkerMedium.layer({ beatEveryMillis: 20, silentAfterMillis: 2_000 })

const START_MILLIS = 30_000

const HEAP_LIMIT = 48 * 1024 * 1024

export interface Replacement {
  readonly unrulyStarts: number
  readonly neighbourStarts: number
  readonly neighbourFinalized: boolean
  readonly reason: string
}

const reasonIn = (entry_: Supervisor.TraceEntry): Option.Option<string> =>
  Match.value(entry_.event).pipe(
    Match.tag('ChildTerminated', ({ childId, reason }) =>
      Match.value(reason).pipe(
        Match.when({ _tag: 'Abnormal', report: { _tag: 'ExitReport' } }, () => 'unasked exit'),
        Match.orElse(() => 'other'),
        (ending) => Option.filter(Option.some(ending), () => childId === 'unruly'),
      )),
    Match.tag('ProbeResult', ({ alive }) => (alive ? Option.none() : Option.some('failed probe'))),
    Match.orElse(() => Option.none<string>()),
  )

const isReplacementReady = (entry_: Supervisor.TraceEntry): boolean =>
  Match.value(entry_.event).pipe(
    Match.tag('ChildReady', ({ childId, generation }) => childId === 'unruly' && generation === 1),
    Match.orElse(() => false),
  )

/** Runs an unruly worker beside a good one until the unruly one has been replaced and is ready again. */
export const replacementOf = (act: Act): Effect.Effect<Replacement> =>
  Effect.gen(function*() {
    const unruly = makeJournal()
    const neighbour = makeJournal()
    const reason = yield* Ref.make(Option.none<string>())
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* Supervisor.make('workers').pipe(
        Supervisor.intensity(3, 60_000),
        Supervisor.livenessTick(200),
        Supervisor.children([
          Supervisor.ChildSpecs.on(WorkerMedium.port)('unruly', {
            entry,
            data: { act, journal: unruly },
            heapLimitBytes: act === 'swell' ? HEAP_LIMIT : undefined,
          }, { shutdown: { _tag: 'Graceful', millis: 200 }, startTimeoutMillis: START_MILLIS }),
          Supervisor.ChildSpecs.on(WorkerMedium.port)('neighbour', {
            entry,
            data: { act: 'serve', journal: neighbour },
          }, {
            shutdown: { _tag: 'Graceful', millis: 30_000 },
            startTimeoutMillis: START_MILLIS,
          }),
        ]),
      ).scoped
      yield* Supervisor.traceOf(handle).pipe(
        Stream.tap((seen) => Ref.update(reason, Option.orElse(() => reasonIn(seen)))),
        Stream.takeUntil(isReplacementReady),
        Stream.runDrain,
      )
    }))
    return {
      unrulyStarts: Atomics.load(unruly, 0),
      neighbourStarts: Atomics.load(neighbour, 0),
      neighbourFinalized: Atomics.load(neighbour, 1) === 1,
      reason: Option.getOrElse(yield* Ref.get(reason), () => 'none'),
    }
  }).pipe(Effect.provide(medium))

export interface Ended {
  readonly reason: Supervisor.Medium.TerminationReason
  readonly finalized: number
}

/** How one ready worker's end was reported, left alone or stopped in the given mode. */
export const endingOf = ({ act, ask }: {
  readonly act: 'finish' | 'serve' | 'refuse-to-leave'
  readonly ask: Supervisor.Medium.ShutdownMode | undefined
}): Effect.Effect<Ended, WorkerMedium.WorkerStartFailure> =>
  Effect.gen(function*() {
    const journal = makeJournal()
    const { medium: workers } = yield* WorkerMedium.port
    const started = yield* workers.start({ entry, data: { act, journal } })
    yield* started.ready
    yield* ask === undefined ? Effect.void : workers.stop(started, ask)
    const reason = yield* workers.report(started)
    return { reason, finalized: Atomics.load(journal, 1) }
  }).pipe(Effect.scoped, Effect.provide(medium))

const acts: ReadonlyArray<Act> = ['reject', 'vanish', 'block', 'sick', 'swell']

/** Every kind of unruly worker, one after the other. */
export const everyReplacement: Effect.Effect<Record<string, Replacement>> = Effect.map(
  Effect.forEach(acts, (act) => Effect.map(replacementOf(act), (seen) => [act, seen] as const)),
  Object.fromEntries,
)
