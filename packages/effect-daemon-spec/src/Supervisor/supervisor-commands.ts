import {
  Array as Arr,
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  HashMap,
  Match,
  Option,
  Ref,
  Schema,
  Scope,
  Stream,
} from 'effect'
import type { SupervisionEvent, TimerKind } from '../kernel/SupervisionEvent.schema.js'
import type { ChildId, Epoch, Generation } from '../kernel/SupervisionLimits.schema.js'
import { ReplyStartAccepted } from '../kernel/SupervisorCommand.schema.js'
import type {
  StartChild,
  StopChild,
  SupervisorArm,
  SupervisorCommands,
  SupervisorReply,
  TerminateSupervisor,
} from '../kernel/SupervisorCommand.schema.js'
import type { TerminationReason } from '../kernel/TerminationReport.schema.js'
import { terminationReasonOfCause } from '../kernel/TerminationReport.schema.js'
import type { IntensityExceededExit } from '../kernel/TerminationReport.schema.js'
import type { BoundChild, Incarnation } from './bound-child.js'
import { outcomeOf } from './DynamicOutcome.schema.js'
import * as FiberMedium from './FiberMedium.js'
import type { Started, StartedActivity } from './Medium.js'
import type { RunningSupervisor } from './running-supervisor.handle.js'
import {
  boundChildrenOf,
  evidenceOf,
  offerEvent,
  Ops,
  ownerScopeOf,
  pendingChildrenOf,
  repliesOf,
  terminatedLatchOf,
} from './running-supervisor.handle.js'
import { SupervisorTerminated } from './SupervisorTerminated.schema.js'

/** The running supervisor a command executes against. */
export interface AcquiredSupervisor {
  readonly handle: RunningSupervisor
}

export interface StepRuntime {
  readonly acquired: AcquiredSupervisor
}

export const Steps = {
  runtimeOf: (acquired: AcquiredSupervisor): StepRuntime => ({ acquired }),
} as const

const stampedNow = (
  handle: RunningSupervisor,
  event: SupervisionEvent,
): Effect.Effect<void> => Effect.flatMap(Clock.currentTimeMillis, (now) => offerEvent(handle, { ...event, at: now }))

const startedEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildStarted',
  at: 0,
  childId,
  generation,
})

const standbyEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildStandby',
  at: 0,
  childId,
  generation,
})

const acquiredEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildAcquired',
  at: 0,
  childId,
  generation,
})

const releasedEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildReleased',
  at: 0,
  childId,
  generation,
})

const readyEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildReady',
  at: 0,
  childId,
  generation,
})

const terminatedEventOf = (
  childId: ChildId,
  generation: Generation,
  reason: TerminationReason,
): SupervisionEvent => ({ _tag: 'ChildTerminated', at: 0, childId, generation, reason })

const stoppedEventOf = (childId: ChildId, generation: Generation): SupervisionEvent => ({
  _tag: 'ChildStopped',
  at: 0,
  childId,
  generation,
})

const probeEventOf = (childId: ChildId, generation: Generation, alive: boolean): SupervisionEvent => ({
  _tag: 'ProbeResult',
  at: 0,
  childId,
  generation,
  alive,
})

const timerEventOf = (
  kind: TimerKind,
  childId: ChildId,
  generation: Generation,
  epoch: Epoch,
): SupervisionEvent => ({
  _tag: 'TimerElapsed',
  at: 0,
  kind,
  target: { _tag: 'ChildTimer', childId, generation, epoch },
})

const supervisorTimerEventOf = (kind: TimerKind): SupervisionEvent => ({
  _tag: 'TimerElapsed',
  at: 0,
  kind,
  target: { _tag: 'SupervisorTimer' },
})

const evidenceKeyOf = (childId: ChildId, generation: Generation): string => `${childId}#${generation}`

const registerStarted = (
  handle: RunningSupervisor,
  childId: ChildId,
  generation: Generation,
  incarnation: Incarnation,
): Effect.Effect<void> =>
  Ref.update(evidenceOf(handle), (known) => HashMap.set(known, evidenceKeyOf(childId, generation), incarnation))

const knownStarted = (
  handle: RunningSupervisor,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<Option.Option<Incarnation>> =>
  Effect.map(Ref.get(evidenceOf(handle)), (known) => HashMap.get(known, evidenceKeyOf(childId, generation)))

const watchReadiness = (
  handle: RunningSupervisor,
  evidence: Started,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void, never, Scope.Scope> =>
  evidence.activity === undefined ? forkReadinessWatch(handle, evidence, childId, generation) : Effect.void

const forkReadinessWatch = (
  handle: RunningSupervisor,
  evidence: Started,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.asVoid(
    Effect.forkIn(
      Effect.asVoid(Effect.andThen(evidence.ready, stampedNow(handle, readyEventOf(childId, generation)))),
      ownerScopeOf(handle),
    ),
  )

const watchActivity = (
  handle: RunningSupervisor,
  evidence: Started,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void, never, Scope.Scope> =>
  evidence.activity === undefined ? Effect.void : forkActivityWatch(handle, evidence.activity, childId, generation)

const forkActivityWatch = (
  handle: RunningSupervisor,
  activity: StartedActivity,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.asVoid(
    Effect.forkIn(
      Stream.runForEach(activity.changes, (change) =>
        Match.value(change).pipe(
          Match.tag('Acquired', () => stampedNow(handle, acquiredEventOf(childId, generation))),
          Match.tag('Ready', () => stampedNow(handle, readyEventOf(childId, generation))),
          Match.tag('Released', () => stampedNow(handle, releasedEventOf(childId, generation))),
          Match.exhaustive,
        )),
      ownerScopeOf(handle),
    ),
  )

const watchReport = (
  handle: RunningSupervisor,
  child: BoundChild,
  incarnation: Incarnation,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.asVoid(
    Effect.forkIn(
      Effect.flatMap(
        child.report(incarnation),
        (reason) => stampedNow(handle, terminatedEventOf(childId, generation, reason)),
      ),
      ownerScopeOf(handle),
    ),
  )

/**
 * The child bound to an id. Declared children are bound at acquisition and dynamic
 * ones by `bindDynamicPrograms` before their start runs, so a missing binding is a
 * broken invariant and dies rather than reporting a start that never ran.
 */
const boundChildFor = (handle: RunningSupervisor, childId: ChildId): Effect.Effect<BoundChild> =>
  Effect.flatMap(
    Ref.get(boundChildrenOf(handle)),
    (children) => Effect.orDie(Effect.fromOption(HashMap.get(children, childId))),
  )

const executeStart = (
  acquired: AcquiredSupervisor,
  command: StartChild,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function*() {
    const child = yield* boundChildFor(acquired.handle, command.childId)
    const outcome = yield* Effect.exit(child.start)
    yield* Exit.match(outcome, {
      onSuccess: (incarnation) =>
        Effect.andThen(
          registerStarted(acquired.handle, command.childId, command.generation, incarnation),
          Effect.andThen(
            stampedNow(acquired.handle, startedEventOf(command.childId, command.generation)),
            Effect.andThen(
              announceStandby(acquired.handle, incarnation.evidence, command.childId, command.generation),
              Effect.andThen(
                watchReadiness(acquired.handle, incarnation.evidence, command.childId, command.generation),
                Effect.andThen(
                  watchActivity(acquired.handle, incarnation.evidence, command.childId, command.generation),
                  watchReport(acquired.handle, child, incarnation, command.childId, command.generation),
                ),
              ),
            ),
          ),
        ),
      onFailure: (cause) =>
        stampedNow(
          acquired.handle,
          terminatedEventOf(command.childId, command.generation, terminationReasonOfCause(cause)),
        ),
    })
  })

const initiallyStandbyOf = (evidence: Started): boolean => {
  const activity = evidence.activity
  return activity === undefined ? false : activity.initiallyStandby
}

const announceStandby = (
  handle: RunningSupervisor,
  evidence: Started,
  childId: ChildId,
  generation: Generation,
): Effect.Effect<void> =>
  initiallyStandbyOf(evidence)
    ? stampedNow(handle, standbyEventOf(childId, generation))
    : Effect.void

/**
 * Moves each answered request's pending child: an accepted start binds it to the
 * child the kernel allocated, and every answered request drops its pending entry.
 */
const bindDynamicPrograms = (
  handle: RunningSupervisor,
  replies: ReadonlyArray<SupervisorReply>,
): Effect.Effect<void> =>
  Effect.andThen(
    Effect.forEach(
      Arr.filter(replies, Schema.is(ReplyStartAccepted)),
      (accepted) =>
        Effect.flatMap(Ref.get(pendingChildrenOf(handle)), (pending) =>
          Effect.orDie(Effect.fromOption(HashMap.get(pending, accepted.requestId))).pipe(
            Effect.flatMap((child) =>
              Ref.update(boundChildrenOf(handle), (children) =>
                HashMap.set(children, accepted.childId, child))
            ),
          )),
      { discard: true },
    ),
    Ref.update(pendingChildrenOf(handle), (pending) =>
      Arr.reduce(replies, pending, (remaining, reply) =>
        HashMap.remove(remaining, reply.requestId))),
  )

const executeStop = (
  acquired: AcquiredSupervisor,
  command: StopChild,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function*() {
    const child = yield* boundChildFor(acquired.handle, command.childId)
    const found = yield* knownStarted(acquired.handle, command.childId, command.generation)
    yield* Option.match(found, {
      onNone: () => Effect.void,
      onSome: (incarnation) => Effect.asVoid(child.stop(incarnation, command.shutdown)),
    })
    yield* stampedNow(acquired.handle, stoppedEventOf(command.childId, command.generation))
  })

const armTimer = (
  acquired: AcquiredSupervisor,
  deadline: number,
  event: SupervisionEvent,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.asVoid(
      Effect.forkIn(
        Effect.andThen(Effect.sleep(Duration.millis(Math.max(0, deadline - now))), stampedNow(acquired.handle, event)),
        ownerScopeOf(acquired.handle),
      ),
    ))

const executeArm = (
  acquired: AcquiredSupervisor,
  arm: SupervisorArm,
): Effect.Effect<void, never, Scope.Scope> =>
  Match.value(arm).pipe(
    Match.tag('ArmChildTimer', (timer) =>
      armTimer(acquired, timer.deadline, timerEventOf(timer.kind, timer.childId, timer.generation, timer.epoch))),
    Match.tag('ArmSupervisorTimer', (timer) =>
      armTimer(acquired, timer.deadline, supervisorTimerEventOf(timer.kind))),
    Match.exhaustive,
  )

const executeReply = (
  acquired: AcquiredSupervisor,
  reply: SupervisorReply,
): Effect.Effect<void, never, never> =>
  Ops.resolveWaiting(repliesOf(acquired.handle), reply.requestId, outcomeOf(reply))

const giveUpCauseOf = (
  handle: RunningSupervisor,
  exit: IntensityExceededExit,
  reason: TerminationReason,
): Effect.Effect<Cause.Cause<SupervisorTerminated | TerminationReason>> =>
  Effect.flatMap(
    Ref.get(evidenceOf(handle)),
    (evidence) =>
      Option.match(HashMap.get(evidence, evidenceKeyOf(exit.childId, exit.generation)), {
        onNone: () => Effect.succeed(Cause.fail(reason)),
        onSome: (incarnation) =>
          Option.match(FiberMedium.failureCauseOf(incarnation.evidence), {
            onNone: () => Effect.succeed(Cause.fail(reason)),
            onSome: (awaited) => Effect.map(awaited, (cause) => Option.getOrElse(cause, () => Cause.fail(reason))),
          }),
      }),
  )

const clearEvidence = (handle: RunningSupervisor): Effect.Effect<void> =>
  Ref.update(evidenceOf(handle), () => HashMap.empty<string, Incarnation>())

const executeTerminate = (
  acquired: AcquiredSupervisor,
  command: TerminateSupervisor,
): Effect.Effect<void, never, never> =>
  Match.value(command.exit).pipe(
    Match.tag('RequestedExit', () =>
      Effect.andThen(
        clearEvidence(acquired.handle),
        Effect.asVoid(Deferred.succeed(terminatedLatchOf(acquired.handle), void 0)),
      )),
    Match.tag('IntensityExceededExit', (exit) =>
      Effect.flatMap(giveUpCauseOf(acquired.handle, exit, command.reason), (cause) =>
        Effect.andThen(
          clearEvidence(acquired.handle),
          Effect.asVoid(
            Deferred.fail(
              terminatedLatchOf(acquired.handle),
              new SupervisorTerminated({ supervisor: acquired.handle.name, reason: command.reason, cause }),
            ),
          ),
        ))),
    Match.exhaustive,
  )

const bucketRunnerOf = (
  acquired: AcquiredSupervisor,
): {
  readonly stops: (commands: SupervisorCommands) => Effect.Effect<void, never, Scope.Scope>
  readonly starts: (commands: SupervisorCommands) => Effect.Effect<void, never, Scope.Scope>
  readonly arms: (commands: SupervisorCommands) => Effect.Effect<void, never, Scope.Scope>
  readonly replies: (commands: SupervisorCommands) => Effect.Effect<void, never, never>
  readonly terminates: (commands: SupervisorCommands) => Effect.Effect<void, never, never>
} => ({
  stops: (commands) => Effect.forEach(commands.stops, (command) => executeStop(acquired, command), { discard: true }),
  starts: (commands) =>
    Effect.forEach(commands.starts, (command) => executeStart(acquired, command), { discard: true }),
  arms: (commands) => Effect.forEach(commands.arms, (command) => executeArm(acquired, command), { discard: true }),
  replies: (commands) => Effect.forEach(commands.replies, (reply) => executeReply(acquired, reply), { discard: true }),
  terminates: (commands) =>
    Effect.forEach(commands.terminates, (command) => executeTerminate(acquired, command), { discard: true }),
})

export const Commands = {
  runBuckets: (
    acquired: AcquiredSupervisor,
    commands: SupervisorCommands,
  ): Effect.Effect<void, never, Scope.Scope> => runBuckets(acquired, commands),
  probeOnTick: (
    acquired: AcquiredSupervisor,
    event: SupervisionEvent,
    tickMillis: number,
  ): Effect.Effect<void, never, Scope.Scope> => probeOnTick(acquired, event, tickMillis),
  answerStale: (
    acquired: AcquiredSupervisor,
    event: SupervisionEvent,
  ): Effect.Effect<void, never, never> => answerStale(acquired, event),
  requestIdOf: (event: SupervisionEvent): string | undefined => requestIdOf(event),
} as const

const runBuckets = (
  acquired: AcquiredSupervisor,
  commands: SupervisorCommands,
): Effect.Effect<void, never, Scope.Scope> => {
  const buckets = bucketRunnerOf(acquired)
  return Effect.andThen(
    buckets.stops(commands),
    Effect.andThen(
      Effect.andThen(bindDynamicPrograms(acquired.handle, commands.replies), buckets.starts(commands)),
      Effect.andThen(
        buckets.arms(commands),
        Effect.andThen(buckets.replies(commands), buckets.terminates(commands)),
      ),
    ),
  )
}

/**
 * One probe for the child whose liveness tick just elapsed. It runs beside the supervisor's
 * loop, so a slow answer delays nobody, and an answer that takes longer than a whole tick is
 * a failed probe, so a child that hangs its own check is not taken for a healthy one.
 */
const probeOnTick = (
  acquired: AcquiredSupervisor,
  event: SupervisionEvent,
  tickMillis: number,
): Effect.Effect<void, never, Scope.Scope> =>
  Match.value(event).pipe(
    Match.when(
      { _tag: 'TimerElapsed', kind: 'liveness_tick', target: { _tag: 'ChildTimer' } },
      ({ target }) =>
        Effect.asVoid(
          Effect.forkIn(
            probeOnce(acquired, target.childId, target.generation, tickMillis),
            ownerScopeOf(acquired.handle),
          ),
        ),
    ),
    Match.orElse(() => Effect.void),
  )

const probeOnce = (
  acquired: AcquiredSupervisor,
  childId: ChildId,
  generation: Generation,
  tickMillis: number,
): Effect.Effect<void> =>
  Effect.gen(function*() {
    const child = yield* boundChildFor(acquired.handle, childId)
    const found = yield* knownStarted(acquired.handle, childId, generation)
    const alive = yield* Option.match(found, {
      onNone: () => Effect.succeed(false),
      onSome: (incarnation) =>
        Effect.timeoutOrElse(child.probe(incarnation), {
          duration: Duration.millis(tickMillis),
          orElse: () => Effect.succeed(false),
        }),
    })
    yield* stampedNow(acquired.handle, probeEventOf(childId, generation, alive))
  })

const requestIdOf = (event: SupervisionEvent): string | undefined =>
  Match.value(event).pipe(
    Match.when({ _tag: 'DynamicStartRequested' }, (requested) => requested.requestId),
    Match.when({ _tag: 'DynamicStopRequested' }, (requested) => requested.requestId),
    Match.orElse(() => undefined),
  )

const answerStale = (
  acquired: AcquiredSupervisor,
  event: SupervisionEvent,
): Effect.Effect<void, never, never> => {
  const requestId = requestIdOf(event)
  return requestId === undefined
    ? Effect.void
    : Ops.resolveWaiting(repliesOf(acquired.handle), requestId, Ops.staleOf(event))
}
