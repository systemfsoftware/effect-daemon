/**
 * The `effect-daemon-spec` medium over worker threads. The worker says itself when it is
 * ready, when it has finished and that it is alive, because no runtime reports those for one
 * thread: Bun exits 0 after an unhandled rejection, and resident memory belongs to the process.
 *
 * @since 0.1.0
 */
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Cause, Clock, Deferred, Duration, Effect, Exit, Layer, Match, Option, Ref, Schema, Scope } from 'effect'
import { absurd } from 'effect/Function'
import * as Result from 'effect/Result'
import { FromWorker, type Stop } from '../worker-protocol.schema.js'
import type { WorkerStart } from '../worker-start.js'
import { MessageChannel, type MessagePort, receiveMessageOnPort, Worker } from '../worker-threads.js'
import { makeVitals, readVitals } from '../worker-vitals.js'
import { ClassifyWorkerExit, classifyWorkerExit } from './classify-worker-exit.workflow.js'
import { JudgeWorkerPulse, judgeWorkerPulse } from './judge-worker-pulse.workflow.js'
import { terminationReasonOf } from './WorkerExitDecision.schema.js'
import { WorkerStartFailure } from './WorkerStartFailure.schema.js'

/** What a worker medium can say and honour: the exit it observed, and a group stop that leaves no thread running. */
export const declaration: Supervisor.Medium.MediumDeclaration = {
  reporting: 'exit',
  groupStop: 'atomic',
}

/** The program a worker child runs: a module that calls `WorkerProgram.run`, and the data it gets. */
export interface WorkerCommand<Data = unknown> {
  readonly entry: URL
  /** Copied into the worker by structured clone; the worker decodes it with its own schema. */
  readonly data?: Data
  /** The heap one worker may use before it is replaced. Absent, its heap is not watched. */
  readonly heapLimitBytes?: number | undefined
}

export interface WorkerMediumOptions {
  /** How often a worker says it is alive. Default 100. */
  readonly beatEveryMillis?: number | undefined
  /** How long a worker may say nothing before a probe fails. Default 2000. */
  readonly silentAfterMillis?: number | undefined
}

const BEAT_EVERY_MILLIS = 100

const SILENT_AFTER_MILLIS = 2_000

/** The port a worker child is declared against. */
export const port = Supervisor.Medium.MediumPort<WorkerCommand, WorkerStartFailure, Scope.Scope>('WorkerMedium')

const WorkerStartedTypeId: unique symbol = Symbol.for(
  '@systemfsoftware/effect-daemon-process/WorkerMedium/Started',
)
type WorkerStartedTypeId = typeof WorkerStartedTypeId

interface Beat {
  readonly beats: number
  readonly at: number
}

interface WorkerStarted extends Supervisor.Medium.Started {
  readonly [WorkerStartedTypeId]: WorkerStartedTypeId
  readonly command: WorkerCommand
  readonly worker: Worker
  readonly port: MessagePort
  readonly vitals: SharedArrayBuffer
  readonly exited: Deferred.Deferred<number>
  readonly stopping: Deferred.Deferred<void>
  readonly printed: Ref.Ref<Option.Option<string>>
  readonly lastBeat: Ref.Ref<Beat>
}

const isWorkerStarted = (evidence: Supervisor.Medium.Started): evidence is WorkerStarted =>
  WorkerStartedTypeId in evidence

const workerOf = (evidence: Supervisor.Medium.Started): Option.Option<WorkerStarted> =>
  Option.liftPredicate(evidence, isWorkerStarted)

const SHUTDOWN: Supervisor.Medium.TerminationReason = { _tag: 'Shutdown' }

const STOP: Stop = { _tag: 'Stop' }

const decisionOf = <Decision>(result: Result.Result<Decision, never>): Decision =>
  Result.match(result, {
    onFailure: (error: never): never => absurd(error),
    onSuccess: (decision) => decision,
  })

const saidIn = Schema.decodeUnknownOption(FromWorker)

const heard = (
  self: WorkerStarted,
  ready: Deferred.Deferred<void>,
  message: Option.Option<FromWorker>,
): Effect.Effect<void> =>
  Option.match(message, {
    onNone: () => Effect.void,
    onSome: (said) =>
      Match.value(said).pipe(
        Match.tag('Ready', () => Effect.asVoid(Deferred.succeed(ready, void 0))),
        Match.tag('Failed', (failed) => Ref.set(self.printed, Option.some(failed.cause))),
        Match.exhaustive,
      ),
  })

/** What the worker sent before it left and the event loop has not delivered yet. */
const drained = (self: WorkerStarted, ready: Deferred.Deferred<void>): Effect.Effect<void> =>
  Effect.suspend(() =>
    Option.match(Option.fromNullishOr(receiveMessageOnPort(self.port)), {
      onNone: () => Effect.void,
      onSome: (waiting) => Effect.andThen(heard(self, ready, saidIn(waiting.message)), drained(self, ready)),
    })
  )

const listen = (self: WorkerStarted, ready: Deferred.Deferred<void>): void => {
  self.port.on('message', (message) => {
    Effect.runSync(heard(self, ready, saidIn(message)))
  })
  self.worker.on('error', (error) => {
    Effect.runSync(Ref.set(self.printed, Option.some(Cause.pretty(Cause.die(error)))))
  })
  self.worker.once('exit', (code) => {
    Effect.runSync(drained(self, ready))
    self.port.close()
    Deferred.doneUnsafe(self.exited, Exit.succeed(code))
  })
}

const ended = (self: WorkerStarted): Effect.Effect<void> =>
  Effect.andThen(
    Effect.sync(() => void self.worker.terminate()),
    Effect.asVoid(Deferred.await(self.exited)),
  )

const spawned = (
  command: WorkerCommand,
  options: WorkerMediumOptions,
): Effect.Effect<WorkerStarted, WorkerStartFailure> =>
  Effect.gen(function*() {
    const ready = yield* Deferred.make<void>()
    const exited = yield* Deferred.make<number>()
    const stopping = yield* Deferred.make<void>()
    const printed = yield* Ref.make(Option.none<string>())
    const lastBeat = yield* Ref.make<Beat>({ beats: 0, at: yield* Clock.currentTimeMillis })
    const vitals = makeVitals()
    return yield* Effect.try({
      try: () => {
        const channel = new MessageChannel()
        const workerData: WorkerStart = {
          effectDaemonWorker: {
            port: channel.port2,
            vitals,
            beatEveryMillis: options.beatEveryMillis ?? BEAT_EVERY_MILLIS,
            data: command.data,
          },
        }
        const self: WorkerStarted = {
          [Supervisor.Medium.StartedTypeId]: Supervisor.Medium.StartedTypeId,
          [WorkerStartedTypeId]: WorkerStartedTypeId,
          ready: Deferred.await(ready),
          command,
          worker: new Worker(command.entry, { workerData, transferList: [channel.port2] }),
          port: channel.port1,
          vitals,
          exited,
          stopping,
          printed,
          lastBeat,
        }
        listen(self, ready)
        return self
      },
      catch: (cause) => new WorkerStartFailure({ entry: command.entry.href, cause }),
    })
  })

const spawnIn = (
  command: WorkerCommand,
  options: WorkerMediumOptions,
): Effect.Effect<WorkerStarted, WorkerStartFailure, Scope.Scope> =>
  Effect.acquireRelease(
    spawned(command, options),
    (self) => Effect.andThen(Deferred.succeed(self.stopping, void 0), ended(self)),
  )

const logged = (self: WorkerStarted, reason: Supervisor.Medium.TerminationReason): Effect.Effect<void> =>
  Effect.flatMap(
    Ref.get(self.printed),
    (printed) =>
      Option.match(Option.filter(printed, () => Schema.is(Supervisor.Medium.AbnormalTermination)(reason)), {
        onNone: () => Effect.void,
        onSome: (cause) => Effect.logError('a worker failed', { entry: self.command.entry.href, cause }),
      }),
  )

const observed = (self: WorkerStarted): Effect.Effect<Supervisor.Medium.TerminationReason> =>
  Effect.gen(function*() {
    const code = yield* Deferred.await(self.exited)
    const stopping = yield* Deferred.isDone(self.stopping)
    const { ending } = readVitals(self.vitals)
    const reason = terminationReasonOf(
      classifyWorkerExit(new ClassifyWorkerExit({ stopping, ending, code })).pipe(decisionOf),
    )
    yield* logged(self, reason)
    return reason
  })

const reportOf = (self: WorkerStarted): Effect.Effect<Supervisor.Medium.TerminationReason> =>
  Effect.raceFirst(Effect.as(Deferred.await(self.stopping), SHUTDOWN), observed(self))

const pulseOf = (self: WorkerStarted, options: WorkerMediumOptions): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    const { beats, heapBytes } = readVitals(self.vitals)
    const last = yield* Ref.updateAndGet(
      self.lastBeat,
      (seen) => (seen.beats === beats ? seen : { beats, at: now }),
    )
    const decision = decisionOf(judgeWorkerPulse(
      new JudgeWorkerPulse({
        silentMillis: Math.max(0, now - last.at),
        silentAfterMillis: options.silentAfterMillis ?? SILENT_AFTER_MILLIS,
        heapBytes,
        heapLimitBytes: Option.fromNullishOr(self.command.heapLimitBytes),
      }),
    ))
    return yield* Match.value(decision).pipe(
      Match.tag('PulseSteady', () => Effect.succeed(true)),
      Match.tag('PulseSilent', ({ silentMillis }) =>
        Effect.as(Effect.logWarning('a worker is silent', { entry: self.command.entry.href, silentMillis }), false)),
      Match.tag('PulseOverHeap', ({ heapBytes: used, heapLimitBytes }) =>
        Effect.as(
          Effect.logWarning('a worker is over its heap limit', {
            entry: self.command.entry.href,
            heapBytes: used,
            heapLimitBytes,
          }),
          false,
        )),
      Match.exhaustive,
    )
  })

const probeOf = (self: WorkerStarted, options: WorkerMediumOptions): Effect.Effect<boolean> =>
  Effect.flatMap(Deferred.isDone(self.exited), (gone) => (gone ? Effect.succeed(false) : pulseOf(self, options)))

const asked = (self: WorkerStarted): Effect.Effect<void> => Effect.sync(() => self.port.postMessage(STOP))

const left = (self: WorkerStarted): Effect.Effect<void> => Effect.asVoid(Deferred.await(self.exited))

/** The latch answers the report as a shutdown first; every mode then returns only once the thread has gone. */
const stopOf = (self: WorkerStarted, mode: Supervisor.Medium.ShutdownMode): Effect.Effect<void> =>
  Effect.andThen(
    Deferred.succeed(self.stopping, void 0),
    Match.value(mode).pipe(
      Match.tag('Brutal', () => ended(self)),
      Match.tag('Graceful', ({ millis }) =>
        Effect.andThen(
          asked(self),
          Effect.timeoutOrElse(left(self), { duration: Duration.millis(millis), orElse: () => ended(self) }),
        )),
      Match.tag('Infinity', () => Effect.andThen(asked(self), left(self))),
      Match.exhaustive,
    ),
  )

const mediumOf = (
  options: WorkerMediumOptions,
): Supervisor.Medium.Medium<WorkerCommand, WorkerStartFailure, Scope.Scope> =>
  Supervisor.Medium.make({
    declaration,
    start: (command) => spawnIn(command, options),
    report: (evidence) =>
      Option.match(workerOf(evidence), { onNone: () => Effect.succeed(SHUTDOWN), onSome: reportOf }),
    probe: (evidence) =>
      Option.match(workerOf(evidence), {
        onNone: () => Effect.succeed(false),
        onSome: (self) => probeOf(self, options),
      }),
    stop: (evidence, mode) =>
      Option.match(workerOf(evidence), {
        onNone: () => Effect.succeed(Supervisor.Medium.stopped),
        onSome: (self) => Effect.as(stopOf(self, mode), Supervisor.Medium.stopped),
      }),
  })

/** The port bound to a worker medium, for a composition root to provide. */
export const layer = (
  options: WorkerMediumOptions = {},
): Layer.Layer<Supervisor.Medium.MediumPortShape<WorkerCommand, WorkerStartFailure, Scope.Scope>> =>
  Layer.succeed(port, { medium: mediumOf(options) })
