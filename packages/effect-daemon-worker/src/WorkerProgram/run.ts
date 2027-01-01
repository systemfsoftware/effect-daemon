/**
 * The worker's side of the medium: runs one Effect in the thread a supervisor started, says
 * when it is ready, alive and done, and leaves when asked.
 *
 * @since 0.1.0
 */
import { Cause, Effect, Exit, Fiber, Option, Schedule, Schema, type Scope } from 'effect'
import type { Failed, Ready } from '../worker-protocol.schema.js'
import { isWorkerStart, type Supervision } from '../worker-start.js'
import { workerData } from '../worker-threads.js'
import { recordBeat, recordFailed, recordFinished } from '../worker-vitals.js'

export interface WorkerProgramOptions<Data, Encoded, Failure> {
  /** What the supervisor's `data` must be. Data that does not fit fails the worker. */
  readonly data: Schema.Codec<Data, Encoded>
  /** The program. It runs `ready` when it may be counted as running. */
  readonly main: (data: Data, ready: Effect.Effect<void>) => Effect.Effect<void, Failure, Scope.Scope>
  /**
   * Whether the program is doing its work. While it answers no, or does not answer, the worker
   * does not beat, and the supervisor replaces it. Absent, a turning event loop is enough.
   */
  readonly healthy?: Effect.Effect<boolean> | undefined
}

const READY: Ready = { _tag: 'Ready' }

const CLEAN = 0
const FAULT = 1

const beating = (start: Supervision, healthy: Effect.Effect<boolean>): Effect.Effect<void> =>
  healthy.pipe(
    Effect.flatMap((well) => (well ? Effect.sync(() => recordBeat(start.vitals)) : Effect.void)),
    Effect.repeat(Schedule.spaced(start.beatEveryMillis)),
    Effect.asVoid,
  )

const left = (start: Supervision, record: (shared: SharedArrayBuffer) => void, code: number): void => {
  record(start.vitals)
  process.exit(code)
}

const failed = (start: Supervision, cause: string): void => {
  const message: Failed = { _tag: 'Failed', cause }
  start.port.postMessage(message)
  left(start, recordFailed, FAULT)
}

const supervised = <Data, Encoded, Failure>(
  start: Supervision,
  options: WorkerProgramOptions<Data, Encoded, Failure>,
): void => {
  const ready = Effect.sync(() => start.port.postMessage(READY))
  const program = Schema.decodeUnknownEffect(options.data)(start.data).pipe(
    Effect.flatMap((data) => options.main(data, ready)),
    Effect.scoped,
  )
  process.on('unhandledRejection', (reason) => failed(start, Cause.pretty(Cause.die(reason))))
  process.on('uncaughtException', (error) => failed(start, Cause.pretty(Cause.die(error))))
  Effect.runFork(beating(start, options.healthy ?? Effect.succeed(true)))
  const running = Effect.runFork(program)
  start.port.on('message', () => {
    Effect.runFork(Fiber.interrupt(running))
  })
  running.addObserver((exit) =>
    Exit.match(exit, {
      onSuccess: () => left(start, recordFinished, CLEAN),
      onFailure: (cause) => failed(start, Cause.pretty(cause)),
    })
  )
}

/**
 * Runs a program in this worker. Call it once, at the top of the module a `WorkerCommand`
 * names as its entry. It ends the thread when the program ends.
 */
export const run = <Data, Encoded, Failure>(options: WorkerProgramOptions<Data, Encoded, Failure>): void =>
  Option.match(Option.liftPredicate(workerData, isWorkerStart), {
    onNone: () =>
      process.emitWarning('WorkerProgram.run was called outside a worker a supervisor started; nothing ran'),
    onSome: ({ effectDaemonWorker }) => supervised(effectDaemonWorker, options),
  })
