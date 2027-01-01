import { Schema } from 'effect'

/** The runtime refused to start the thread: its entry is not usable or its data cannot be copied. */
export class WorkerStartFailure
  extends Schema.TaggedError<WorkerStartFailure, { readonly brand: unique symbol }>()('WorkerStartFailure', {
    entry: Schema.String,
    cause: Schema.Defect(),
  })
{
  override get message(): string {
    return `no worker thread could be started for ${this.entry}`
  }
}
