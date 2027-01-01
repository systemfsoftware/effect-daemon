import { Supervisor } from '@systemfsoftware/effect-daemon-spec'
import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Array as Arr, Effect, Layer, Match, Ref, type Scope } from 'effect'
import { settled, stoppedIn, traceUntil } from './__fixtures__/SupervisorHarness.js'

const Feature = makeFeature({ it })

/** A child's answers to its probes, one list for each time it is started; the last answer repeats. */
type Answers = ReadonlyArray<Effect.Effect<boolean>>

const ProbedPort = Supervisor.Medium.MediumPort<Answers, never, Scope.Scope>('ProbedTestMedium')

interface ProbedStarted extends Supervisor.Medium.Started {
  readonly answer: Effect.Effect<boolean>
}

const isProbedStarted = (evidence: Supervisor.Medium.Started): evidence is ProbedStarted => 'answer' in evidence

const probedMedium = (starts: Ref.Ref<number>) =>
  Supervisor.Medium.make<Answers>({
    declaration: { reporting: 'inferred', groupStop: 'atomic' },
    start: (answers) =>
      Effect.map(Ref.getAndUpdate(starts, (count) => count + 1), (turn): ProbedStarted => ({
        ...Supervisor.Medium.started(Effect.void),
        answer: answers[turn] ?? Effect.succeed(true),
      })),
    report: () => Effect.never,
    probe: (evidence) => isProbedStarted(evidence) ? evidence.answer : Effect.succeed(false),
    stop: () => Effect.succeed(Supervisor.Medium.stopped),
  })

/** The probes that counted: one answered after its child was replaced is stale and decides nothing. */
const probesOf = (trace: ReadonlyArray<Supervisor.TraceEntry>): ReadonlyArray<string> =>
  Arr.flatMap(trace, ({ event, decision }) =>
    Match.value(event).pipe(
      Match.tag('ProbeResult', ({ alive, generation }) =>
        Match.value(decision).pipe(
          Match.tag('Stale', (): ReadonlyArray<string> => []),
          Match.orElse(() => [`${generation} ${alive ? 'alive' : 'not alive'}`]),
        )),
      Match.orElse((): ReadonlyArray<string> => []),
    ))

const watched = (answers: Answers) =>
  Effect.gen(function*() {
    const medium = probedMedium(yield* Ref.make(0))
    const supervisor = yield* Supervisor.make('probed-tree').pipe(
      Supervisor.livenessTick(100),
      Supervisor.children([Supervisor.ChildSpecs.on(ProbedPort)('child', answers)]),
    ).scoped.pipe(Effect.provideService(ProbedPort, { medium }))
    const trace = yield* settled(
      yield* traceUntil(supervisor, (seen) => probesOf(seen).filter((probe) => /^\d+ alive$/.test(probe)).length >= 3),
    )
    return { probes: probesOf(trace), replaced: stoppedIn(trace) }
  })

Feature('Asking a running child whether it is alive')
  .withLayer(Layer.empty)
  .body(({ scenarioOutline }) => {
    scenarioOutline(
      '<child> is <outcome>',
      [
        {
          child: 'A child that answers',
          outcome: 'left alone',
          answers: [Effect.succeed(true)],
          probes: ['0 alive', '0 alive', '0 alive'],
          replaced: [],
        },
        {
          child: 'A child that says it is not alive',
          outcome: 'stopped and started again',
          answers: [Effect.succeed(false)],
          probes: ['0 not alive', '0 not alive', '1 alive', '1 alive', '1 alive'],
          replaced: ['child'],
        },
        {
          child: 'A child that never answers',
          outcome: 'stopped and started again',
          answers: [Effect.never],
          probes: ['0 not alive', '0 not alive', '1 alive', '1 alive', '1 alive'],
          replaced: ['child'],
        },
      ],
      (row) =>
        Gherkin.Do.pipe(
          Given('a supervisor that asks its one child every 100 milliseconds')('answers', () =>
            Effect.succeed(row.answers)),
          When('three healthy answers have come back')('seen', ({ answers }) =>
            watched(answers)),
          Then('the child was replaced only when it was not alive')(({ seen }, expect) =>
            expect(seen).toEqual({ probes: row.probes, replaced: row.replaced })
          ),
        ),
    )
  })
