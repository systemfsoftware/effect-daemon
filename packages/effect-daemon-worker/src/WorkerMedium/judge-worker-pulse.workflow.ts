import { Workflow } from '@systemfsoftware/effect-cell-types'
import { Option, Schema } from 'effect'
import * as Result from 'effect/Result'
import { PulseOverHeap, PulseSilent, PulseSteady, WorkerPulseDecision } from './WorkerPulseDecision.schema.js'

/**
 * Whether a worker is alive, from how long its beat has stood still and not from whether it
 * moved since the last probe, so a supervisor that probes faster than the worker beats never
 * condemns a healthy one.
 */
export class JudgeWorkerPulse
  extends Schema.TaggedClass<JudgeWorkerPulse, { readonly brand: unique symbol }>()('JudgeWorkerPulse', {
    silentMillis: Schema.Int,
    silentAfterMillis: Schema.Int,
    heapBytes: Schema.Int,
    heapLimitBytes: Schema.Option(Schema.Int),
  })
{
  static readonly [Workflow.InstrumentationBrand] = {} as const
}

const overHeapOf = (command: JudgeWorkerPulse): Option.Option<WorkerPulseDecision> =>
  Option.map(
    Option.filter(command.heapLimitBytes, (limit) => command.heapBytes > limit),
    (heapLimitBytes): WorkerPulseDecision => new PulseOverHeap({ heapBytes: command.heapBytes, heapLimitBytes }),
  )

const silentOf = (command: JudgeWorkerPulse): Option.Option<WorkerPulseDecision> =>
  Option.map(
    Option.filter(Option.some(command.silentMillis), (silent) => silent > command.silentAfterMillis),
    (silentMillis): WorkerPulseDecision => new PulseSilent({ silentMillis }),
  )

const decideWorkerPulse = (command: JudgeWorkerPulse): Result.Result<WorkerPulseDecision, never> =>
  Result.succeed(
    Option.getOrElse(
      Option.orElse(silentOf(command), () => overHeapOf(command)),
      (): WorkerPulseDecision => new PulseSteady({}),
    ),
  )

export const judgeWorkerPulse = Workflow.make({
  command: JudgeWorkerPulse,
  decision: WorkerPulseDecision,
  error: Schema.Never,
  decide: decideWorkerPulse,
})
