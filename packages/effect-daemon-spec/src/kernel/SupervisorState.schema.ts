import { Array as Arr, Match, Predicate, Schema, SchemaGetter } from 'effect'
import { dual } from 'effect/Function'
import type { SupervisionDecision } from './interpret-supervision-event.workflow.js'
import {
  ChildId,
  Epoch,
  EventTime,
  Generation,
  Ordinal,
  PositiveMillis,
  ProbeFailures,
  RestartCount,
} from './SupervisionLimits.schema.js'
import { SupervisionPolicy } from './SupervisorPolicy.schema.js'
import { SupervisorExit, TerminationReason } from './TerminationReport.schema.js'

const StateTypeId: unique symbol = Symbol.for('@systemfsoftware/effect-daemon/SupervisorState')

export const ChildStatus = Schema.Literals(['standby', 'starting', 'ready', 'stopping'])
export type ChildStatus = typeof ChildStatus.Type

export const ChildInstance = Schema.Struct({
  childId: ChildId,
  generation: Generation,
  status: ChildStatus,
  epoch: Epoch,
  consecutiveRestarts: RestartCount,
  probeFailures: ProbeFailures,
})
export type ChildInstance = typeof ChildInstance.Type

export const ChildStart = Schema.Struct({ childId: ChildId, generation: Generation })
export type ChildStart = typeof ChildStart.Type

export const SupervisorCore = Schema.Struct({
  policy: SupervisionPolicy,
  children: Schema.Array(ChildInstance),
  restartStamps: Schema.Array(EventTime),
  nextOrdinal: Ordinal,
  awaiting: Schema.Array(ChildStart),
})
export type SupervisorCore = typeof SupervisorCore.Type

/**
 * A supervisor's core inside one of its own states or decisions. The kernel is its only maker: `initialStateOf` checks
 * the first core in full, and each later one is that core with children the kernel wrote itself. Checking every child again wherever a state or a
 * decision is built would make one step cost as much as the supervisor has children.
 */
export const HeldCore = Schema.declare<SupervisorCore>(
  (value): value is SupervisorCore =>
    Predicate.hasProperty(value, 'policy') && Predicate.hasProperty(value, 'children'),
  {
    expected: 'a supervisor core',
    toCodecArbitrary: () =>
      Schema.link<SupervisorCore>()(Schema.toType(SupervisorCore), {
        decode: SchemaGetter.passthrough(),
        encode: SchemaGetter.passthrough(),
      }),
  },
)

export class Running
  extends Schema.TaggedClass<Running, { readonly brand: unique symbol }>()('Running', { core: HeldCore })
{
  readonly [StateTypeId] = StateTypeId
}

export class Restarting extends Schema.TaggedClass<Restarting, { readonly brand: unique symbol }>()('Restarting', {
  core: HeldCore,
  pending: Schema.Array(ChildStart),
}) {
  readonly [StateTypeId] = StateTypeId
}

export class CoolingDown extends Schema.TaggedClass<CoolingDown, { readonly brand: unique symbol }>()('CoolingDown', {
  core: HeldCore,
  millis: PositiveMillis,
}) {
  readonly [StateTypeId] = StateTypeId
}

export class ShuttingDown
  extends Schema.TaggedClass<ShuttingDown, { readonly brand: unique symbol }>()('ShuttingDown', {
    core: HeldCore,
    reason: TerminationReason,
    exit: SupervisorExit,
  })
{
  readonly [StateTypeId] = StateTypeId
}

export class Terminated extends Schema.TaggedClass<Terminated, { readonly brand: unique symbol }>()('Terminated', {
  reason: TerminationReason,
}) {
  readonly [StateTypeId] = StateTypeId
}

export const SupervisorState = Schema.Union([Running, Restarting, CoolingDown, ShuttingDown, Terminated])
export type SupervisorState = typeof SupervisorState.Type

/** Every later core comes from this one, so this is where a policy that breaks a rule is refused. */
export const initialStateOf = (policy: SupervisionPolicy): SupervisorCore =>
  SupervisorCore.make({
    policy,
    children: Arr.map(policy.childDeclarations, (declaration) => ({
      childId: declaration.childId,
      generation: 0,
      status: 'starting',
      epoch: 0,
      consecutiveRestarts: 0,
      probeFailures: 0,
    })),
    restartStamps: [],
    nextOrdinal: 0,
    awaiting: [],
  })

const withCore = (state: SupervisorState, core: SupervisorCore): SupervisorState =>
  Match.value(state).pipe(
    Match.tag('Running', () => new Running({ core })),
    Match.tag('Restarting', (restarting) => new Restarting({ core, pending: restarting.pending })),
    Match.tag('CoolingDown', (cooling) => new CoolingDown({ core, millis: cooling.millis })),
    Match.tag('ShuttingDown', (shutting) => new ShuttingDown({ core, reason: shutting.reason, exit: shutting.exit })),
    Match.tag('Terminated', (terminated) => new Terminated({ reason: terminated.reason })),
    Match.exhaustive,
  )

export const evolved: {
  (decision: SupervisionDecision): (state: SupervisorState) => SupervisorState
  (state: SupervisorState, decision: SupervisionDecision): SupervisorState
} = dual(
  2,
  (state: SupervisorState, decision: SupervisionDecision): SupervisorState =>
    Match.value(decision).pipe(
      Match.tag('Stale', () => state),
      Match.tag('RefuseDynamicStart', () => state),
      Match.tag('Continue', (continued) => withCore(state, continued.core)),
      Match.tag(
        'RestartChildren',
        (restarting) => new Restarting({ core: restarting.core, pending: restarting.pending }),
      ),
      Match.tag('StartChildren', (started) => new Running({ core: started.core })),
      Match.tag('CoolDown', (cooling) => new CoolingDown({ core: cooling.core, millis: cooling.millis })),
      Match.tag(
        'StopChildren',
        (stopping) => new ShuttingDown({ core: stopping.core, reason: stopping.reason, exit: stopping.exit }),
      ),
      Match.tag('Terminate', (terminated) => new Terminated({ reason: terminated.reason })),
      Match.exhaustive,
    ),
)
