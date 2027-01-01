import { Conformance } from '@systemfsoftware/effect-daemon-conformance'
import { WorkerMedium } from '@systemfsoftware/effect-daemon-process'
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Effect, Layer, type Scope } from 'effect'

export const workerDriver = WorkerMedium.conformanceDriver({
  entry: new URL('./scripted.worker.ts', import.meta.url),
})

export const mediumLayer = WorkerMedium.layer({ beatEveryMillis: 20, silentAfterMillis: 2_000 })

export const referenceLayer = Conformance.FiberReferenceLayer

type PlantedShape = Supervisor.Medium.MediumPortShape<
  WorkerMedium.WorkerCommand,
  WorkerMedium.WorkerStartFailure,
  Scope.Scope
>

const plantedPort = Supervisor.Medium.MediumPort<
  WorkerMedium.WorkerCommand,
  WorkerMedium.WorkerStartFailure,
  Scope.Scope
>('PlantedWorkerMedium')

export const plantedLayer: Layer.Layer<PlantedShape> = Layer.succeed(plantedPort, {
  medium: Supervisor.Medium.make({
    declaration: WorkerMedium.declaration,
    start: () => Effect.succeed(Supervisor.Medium.started(Effect.void)),
    report: () => Effect.never,
    probe: () => Effect.succeed(true),
    stop: () => Effect.succeed(Supervisor.Medium.stopped),
  }),
})

export const plantedDriver: Conformance.ConformanceDriver<
  WorkerMedium.WorkerCommand,
  WorkerMedium.WorkerStartFailure
> = {
  name: 'worker-planted',
  declaration: WorkerMedium.declaration,
  port: plantedPort,
  launch: workerDriver.launch,
}
