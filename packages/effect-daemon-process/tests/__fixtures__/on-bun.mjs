// The same unruly workers as worker-medium.integration.test.ts, run by Bun: `pnpm test:bun`.
// The test runner itself needs Node, so this stands beside it and fails by its exit code.
import { Effect } from 'effect'
import { deepStrictEqual } from 'node:assert'
import { everyReplacement } from './worker-runs.ts'

const replaced = (reason) => ({ unrulyStarts: 2, neighbourStarts: 1, neighbourFinalized: true, reason })

deepStrictEqual(await Effect.runPromise(everyReplacement), {
  reject: replaced('unasked exit'),
  vanish: replaced('unasked exit'),
  block: replaced('failed probe'),
  sick: replaced('failed probe'),
  swell: replaced('failed probe'),
})
process.exit(0)
