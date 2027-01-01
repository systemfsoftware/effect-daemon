import { Predicate } from 'effect'
import type { MessagePort } from './worker-threads.js'

/** What a running worker holds of its supervisor. */
export interface Supervision {
  readonly port: MessagePort
  readonly vitals: SharedArrayBuffer
  readonly beatEveryMillis: number
  readonly data: WorkerData
}

/** Whatever the supervisor's side passed; the program's own schema decodes it. */
export type WorkerData<Data = unknown> = Data

/** A supervisor's hand-over, under a name no program's own data uses. */
export interface WorkerStart {
  readonly effectDaemonWorker: Supervision
}

export const isWorkerStart = (given: unknown): given is WorkerStart =>
  Predicate.hasProperty(given, 'effectDaemonWorker')
