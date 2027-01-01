/**
 * The conformance driver a worker medium hands to `Conformance.prove`.
 *
 * Steps travel through shared memory. Every incarnation of a child gets the same block in its
 * data and claims the next number, which is the kernel's own generation, so a step written for
 * a generation that has not started yet waits for it, and a replaced worker never reads one
 * meant for its successor.
 *
 * @since 0.1.0
 */
import type { Conformance } from '@systemfsoftware/effect-daemon-conformance'
import { Effect } from 'effect'
import { declaration, port, type WorkerCommand } from './medium.js'
import type { WorkerStartFailure } from './WorkerStartFailure.schema.js'

export interface WorkerConformanceDriverOptions {
  /** A module that claims its number with `Atomics.add(steps, 0, 1)` and then obeys `steps`. */
  readonly entry: URL
}

const GENERATIONS = 8
const STEPS = 15
const ROW = STEPS + 1

const stepNames: ReadonlyArray<Conformance.ChildStep['_tag']> = [
  'BecomeReady',
  'ExitNormal',
  'ExitAbnormal',
  'IgnoreGracefulStop',
  'NeverBecomeReady',
]

const makeSteps = (): Int32Array =>
  new Int32Array(new SharedArrayBuffer((1 + GENERATIONS * ROW) * Int32Array.BYTES_PER_ELEMENT))

const written = (steps: Int32Array, step: Conformance.ChildStep, generation: number): void => {
  const row = 1 + generation * ROW
  const place = Atomics.load(steps, row)
  Atomics.store(steps, row + 1 + place, stepNames.indexOf(step._tag))
  Atomics.store(steps, row, place + 1)
}

const launchOf = (entry: URL): Effect.Effect<Conformance.LaunchedChild<WorkerCommand>> =>
  Effect.sync(() => {
    const steps = makeSteps()
    return {
      program: { entry, data: { steps, row: ROW, stepNames } },
      control: { advance: (step, generation) => Effect.sync(() => written(steps, step, generation)) },
    }
  })

export const conformanceDriver = (
  options: WorkerConformanceDriverOptions,
): Conformance.ConformanceDriver<WorkerCommand, WorkerStartFailure> => ({
  name: 'worker',
  declaration,
  // A thread loads its whole program before it can say it is ready, which a busy machine makes slow.
  scenario: { millis: 90_000, startTimeoutMillis: 15_000, livenessTickMillis: 120_000 },
  port,
  launch: () => launchOf(options.entry),
})
