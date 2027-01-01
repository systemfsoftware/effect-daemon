import { it } from '@systemfsoftware/vitest'
import { Match } from 'effect'
import * as Result from 'effect/Result'
import { ClassifyWorkerExit, classifyWorkerExit } from '../WorkerMedium/classify-worker-exit.workflow.js'

it.prop(
  '∀exit_ClassifyWorkerExit_≡WhatWasAskedAndSaid',
  {
    of: [ClassifyWorkerExit],
    subject: classifyWorkerExit,
    cover: {
      asked: [(command) => command.stopping, 0.05],
      finished: [(command) => !command.stopping && command.ending === 'Finished', 0.05],
      unfinished: [(command) => !command.stopping && command.ending !== 'Finished', 0.05],
    },
  },
  (subject, [command]) =>
    Result.match(subject(command), {
      onFailure: () => false,
      onSuccess: (decision) =>
        Match.value(decision).pipe(
          Match.tag('WorkerExitShutdown', () => command.stopping),
          Match.tag('WorkerExitNormal', () => !command.stopping && command.ending === 'Finished'),
          Match.tag(
            'WorkerExitAbnormal',
            ({ code }) => !command.stopping && command.ending !== 'Finished' && code === command.code,
          ),
          Match.exhaustive,
        ),
    }),
)
