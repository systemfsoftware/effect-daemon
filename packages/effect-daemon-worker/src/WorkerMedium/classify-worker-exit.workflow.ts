import { Workflow } from '@systemfsoftware/effect-cell-types'
import { Match, Schema } from 'effect'
import * as Result from 'effect/Result'
import {
  WorkerExitAbnormal,
  WorkerExitDecision,
  WorkerExitNormal,
  WorkerExitShutdown,
} from './WorkerExitDecision.schema.js'

/**
 * How a worker ended, from whether a stop was asked for, what the worker said and its exit
 * code. The code never makes an ending normal: Bun exits 0 after a rejection nobody handled.
 */
export class ClassifyWorkerExit
  extends Schema.TaggedClass<ClassifyWorkerExit, { readonly brand: unique symbol }>()('ClassifyWorkerExit', {
    stopping: Schema.Boolean,
    ending: Schema.Literals(['Unsaid', 'Finished', 'Failed']),
    code: Schema.Int,
  })
{
  static readonly [Workflow.InstrumentationBrand] = {} as const
}

const unaskedExitOf = (command: ClassifyWorkerExit): WorkerExitDecision =>
  Match.value(command.ending).pipe(
    Match.when('Finished', (): WorkerExitDecision => new WorkerExitNormal({})),
    Match.when('Failed', (): WorkerExitDecision => new WorkerExitAbnormal({ code: command.code })),
    Match.when('Unsaid', (): WorkerExitDecision => new WorkerExitAbnormal({ code: command.code })),
    Match.exhaustive,
  )

const decideWorkerExit = (command: ClassifyWorkerExit): Result.Result<WorkerExitDecision, never> =>
  Result.succeed(
    Match.value(command.stopping).pipe(
      Match.when(true, (): WorkerExitDecision => new WorkerExitShutdown({})),
      Match.when(false, () => unaskedExitOf(command)),
      Match.exhaustive,
    ),
  )

export const classifyWorkerExit = Workflow.make({
  command: ClassifyWorkerExit,
  decision: WorkerExitDecision,
  error: Schema.Never,
  decide: decideWorkerExit,
})
