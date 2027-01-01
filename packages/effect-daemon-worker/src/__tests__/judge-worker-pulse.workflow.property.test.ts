import { it } from '@systemfsoftware/vitest'
import { Match, Option } from 'effect'
import * as Result from 'effect/Result'
import { JudgeWorkerPulse, judgeWorkerPulse } from '../WorkerMedium/judge-worker-pulse.workflow.js'

it.prop(
  '∀pulse_JudgeWorkerPulse_≡SilenceThenHeap',
  {
    of: [JudgeWorkerPulse],
    subject: judgeWorkerPulse,
    cover: {
      silent: [(command) => command.silentMillis > command.silentAfterMillis, 0.05],
      overHeap: [
        (command) =>
          command.silentMillis <= command.silentAfterMillis &&
          Option.exists(command.heapLimitBytes, (limit) => command.heapBytes > limit),
        0.05,
      ],
      steady: [
        (command) =>
          command.silentMillis <= command.silentAfterMillis &&
          !Option.exists(command.heapLimitBytes, (limit) => command.heapBytes > limit),
        0.05,
      ],
    },
  },
  (subject, [command]) => {
    const silent = command.silentMillis > command.silentAfterMillis
    const over = Option.exists(command.heapLimitBytes, (limit) => command.heapBytes > limit)
    return Result.match(subject(command), {
      onFailure: () => false,
      onSuccess: (decision) =>
        Match.value(decision).pipe(
          Match.tag('PulseSilent', () => silent),
          Match.tag('PulseOverHeap', () => !silent && over),
          Match.tag('PulseSteady', () => !silent && !over),
          Match.exhaustive,
        ),
    })
  },
)
