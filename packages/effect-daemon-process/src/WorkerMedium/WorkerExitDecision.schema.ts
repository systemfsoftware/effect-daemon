import type { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Match, Schema } from 'effect'

const WorkerExitDecisionTypeId: unique symbol = Symbol.for(
  '@systemfsoftware/effect-daemon-process/WorkerExitDecision',
)
type WorkerExitDecisionTypeId = typeof WorkerExitDecisionTypeId

export class WorkerExitShutdown
  extends Schema.TaggedClass<WorkerExitShutdown, { readonly brand: unique symbol }>()('WorkerExitShutdown', {})
{
  readonly [WorkerExitDecisionTypeId] = WorkerExitDecisionTypeId
}

export class WorkerExitNormal
  extends Schema.TaggedClass<WorkerExitNormal, { readonly brand: unique symbol }>()('WorkerExitNormal', {})
{
  readonly [WorkerExitDecisionTypeId] = WorkerExitDecisionTypeId
}

export class WorkerExitAbnormal
  extends Schema.TaggedClass<WorkerExitAbnormal, { readonly brand: unique symbol }>()('WorkerExitAbnormal', {
    code: Schema.Int,
  })
{
  readonly [WorkerExitDecisionTypeId] = WorkerExitDecisionTypeId
}

export const WorkerExitDecision = Schema.Union([WorkerExitShutdown, WorkerExitNormal, WorkerExitAbnormal])
export type WorkerExitDecision = typeof WorkerExitDecision.Type

const SHUTDOWN: Supervisor.Medium.TerminationReason = { _tag: 'Shutdown' }

const NORMAL: Supervisor.Medium.TerminationReason = { _tag: 'Normal' }

const NO_SIGNAL = ''

export const terminationReasonOf = (decision: WorkerExitDecision): Supervisor.Medium.TerminationReason =>
  Match.value(decision).pipe(
    Match.tag('WorkerExitShutdown', (): Supervisor.Medium.TerminationReason => SHUTDOWN),
    Match.tag('WorkerExitNormal', (): Supervisor.Medium.TerminationReason => NORMAL),
    Match.tag('WorkerExitAbnormal', (abnormal): Supervisor.Medium.TerminationReason => ({
      _tag: 'Abnormal',
      report: { _tag: 'ExitReport', code: abnormal.code, signal: NO_SIGNAL },
    })),
    Match.exhaustive,
  )
