import { Schema } from 'effect'

/** The worker's program is ready to be counted as running. */
export const Ready = Schema.TaggedStruct('Ready', {})
export type Ready = typeof Ready.Type

/** The worker's program failed, and this is the failure as the worker printed it. */
export const Failed = Schema.TaggedStruct('Failed', { cause: Schema.String })
export type Failed = typeof Failed.Type

export const FromWorker = Schema.Union([Ready, Failed])
export type FromWorker = typeof FromWorker.Type

/** The supervisor asks the worker to interrupt its program and leave. */
export const Stop = Schema.TaggedStruct('Stop', {})
export type Stop = typeof Stop.Type
