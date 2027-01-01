import { Schema } from 'effect'

const WorkerPulseDecisionTypeId: unique symbol = Symbol.for(
  '@systemfsoftware/effect-daemon-process/WorkerPulseDecision',
)
type WorkerPulseDecisionTypeId = typeof WorkerPulseDecisionTypeId

export class PulseSteady
  extends Schema.TaggedClass<PulseSteady, { readonly brand: unique symbol }>()('PulseSteady', {})
{
  readonly [WorkerPulseDecisionTypeId] = WorkerPulseDecisionTypeId
}

export class PulseSilent extends Schema.TaggedClass<PulseSilent, { readonly brand: unique symbol }>()('PulseSilent', {
  silentMillis: Schema.Int,
}) {
  readonly [WorkerPulseDecisionTypeId] = WorkerPulseDecisionTypeId
}

export class PulseOverHeap
  extends Schema.TaggedClass<PulseOverHeap, { readonly brand: unique symbol }>()('PulseOverHeap', {
    heapBytes: Schema.Int,
    heapLimitBytes: Schema.Int,
  })
{
  readonly [WorkerPulseDecisionTypeId] = WorkerPulseDecisionTypeId
}

export const WorkerPulseDecision = Schema.Union([PulseSteady, PulseSilent, PulseOverHeap])
export type WorkerPulseDecision = typeof WorkerPulseDecision.Type
