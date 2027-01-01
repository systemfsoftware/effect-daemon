/**
 * What a worker and its supervisor share without sending a message: how often the worker has
 * beaten, how much heap it uses, and whether it has ended its program.
 *
 * The ending is written here and not sent, because a message can still be on its way when the
 * exit arrives, and a worker that finished would then look like one that vanished.
 */
const BEATS = 0
const HEAP_KIB = 1
const ENDING = 2
const SLOTS = 3

const KIB = 1024

const endings = ['Unsaid', 'Finished', 'Failed'] as const

/** What the worker itself said about the end of its program; `Unsaid` until it says something. */
export type Ending = (typeof endings)[number]

export interface Vitals {
  readonly beats: number
  readonly heapBytes: number
  readonly ending: Ending
}

export const makeVitals = (): SharedArrayBuffer => new SharedArrayBuffer(SLOTS * Int32Array.BYTES_PER_ELEMENT)

export const readVitals = (shared: SharedArrayBuffer): Vitals => {
  const slots = new Int32Array(shared)
  return {
    beats: Atomics.load(slots, BEATS),
    heapBytes: Atomics.load(slots, HEAP_KIB) * KIB,
    ending: endings[Atomics.load(slots, ENDING)] ?? 'Unsaid',
  }
}

export const recordBeat = (shared: SharedArrayBuffer): void => {
  const slots = new Int32Array(shared)
  Atomics.store(slots, HEAP_KIB, Math.ceil(process.memoryUsage().heapUsed / KIB))
  Atomics.add(slots, BEATS, 1)
}

const recordEnding = (ending: Ending) => (shared: SharedArrayBuffer): void => {
  Atomics.store(new Int32Array(shared), ENDING, endings.indexOf(ending))
}

export const recordFinished = recordEnding('Finished')

export const recordFailed = recordEnding('Failed')
