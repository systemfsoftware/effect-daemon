import { WorkerMedium } from '@systemfsoftware/effect-daemon-process'
import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect, Layer } from 'effect'
import { type Act, endingOf, replacementOf } from './__fixtures__/worker-runs.js'

const Feature = makeFeature({ it })

Feature('Supervising worker threads', { timeout: 60_000 })
  .withLayer(Layer.empty)
  .live('every scenario runs real worker threads')
  .body(({ scenario, scenarioOutline }) => {
    scenarioOutline(
      'A worker that <trouble> is replaced alone',
      [
        { trouble: 'leaves a rejected promise unhandled', act: 'reject', reason: 'unasked exit' },
        { trouble: 'exits cleanly without finishing', act: 'vanish', reason: 'unasked exit' },
        { trouble: 'is stuck in a loop', act: 'block', reason: 'failed probe' },
        { trouble: 'says it is not doing its work', act: 'sick', reason: 'failed probe' },
        { trouble: 'outgrows its heap limit', act: 'swell', reason: 'failed probe' },
      ] as const satisfies ReadonlyArray<{ trouble: string; act: Act; reason: string }>,
      (row) =>
        Gherkin.Do.pipe(
          Given('a worker in trouble beside a good one')('act', () => Effect.succeed(row.act)),
          When('the supervisor has replaced it')('seen', ({ act }) => replacementOf(act)),
          Then('the good worker ran on and was asked to leave at the end')(({ seen }, expect) =>
            expect(seen).toEqual({
              unrulyStarts: 2,
              neighbourStarts: 1,
              neighbourFinalized: true,
              reason: row.reason,
            })
          ),
        ),
    )

    scenarioOutline(
      'A worker that <ending>',
      [
        { ending: 'finishes ended normally', act: 'finish', ask: undefined, reason: { _tag: 'Normal' }, finalized: 1 },
        {
          ending: 'is asked to stop runs its finalizers',
          act: 'serve',
          ask: { _tag: 'Graceful', millis: 10_000 },
          reason: { _tag: 'Shutdown' },
          finalized: 1,
        },
        {
          ending: 'will not leave is ended after the window',
          act: 'refuse-to-leave',
          ask: { _tag: 'Graceful', millis: 200 },
          reason: { _tag: 'Shutdown' },
          finalized: 0,
        },
      ] as const,
      (row) =>
        Gherkin.Do.pipe(
          Given('a ready worker')('row', () => Effect.succeed(row)),
          When('it ends')('seen', () => endingOf(row)),
          Then('its ending is told apart')(({ seen }, expect) =>
            expect(seen).toEqual({ reason: row.reason, finalized: row.finalized })
          ),
        ),
    )

    scenario(
      'A worker whose module does not exist ends abnormally',
      Gherkin.Do.pipe(
        Given('an entry that is not there')('entry', () => Effect.succeed(new URL('./missing.mjs', import.meta.url))),
        When('the medium starts it')('reason', ({ entry }) =>
          Effect.gen(function*() {
            const { medium } = yield* WorkerMedium.port
            return yield* medium.report(yield* medium.start({ entry }))
          }).pipe(Effect.scoped, Effect.provide(WorkerMedium.layer()))),
        Then('the start does not hang and the report says it failed')(({ reason }, expect) =>
          expect(reason).toEqual(
            {
              _tag: 'Abnormal',
              report: { _tag: 'ExitReport', code: 1, signal: '' },
            } satisfies Supervisor.Medium.TerminationReason,
          )
        ),
      ),
    )
  })
