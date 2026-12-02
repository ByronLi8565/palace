import type { Grade, Memory, Phase } from "@palace/core"
import { Context, Layer } from "effect"
import { type Card as FsrsCard, createEmptyCard, fsrs, generatorParameters, State } from "ts-fsrs"

export interface SchedulerShape {
  readonly name: string
  readonly review: (memory: Memory | null, grade: Grade, now: number) => Memory
  readonly preview: (memory: Memory | null, now: number) => Record<Grade, number>
  readonly retrievability: (memory: Memory, now: number) => number
}

export class Scheduler extends Context.Service<Scheduler, SchedulerShape>()("palace/Scheduler") {
  static readonly layerFsrs = (options: { readonly desiredRetention?: number } = {}) =>
    Layer.succeed(Scheduler, makeFsrs(options))
}

const phases: Record<State, Phase> = {
  [State.New]: "New",
  [State.Learning]: "Learning",
  [State.Review]: "Review",
  [State.Relearning]: "Relearning"
}

const states: Record<Phase, State> = {
  New: State.New,
  Learning: State.Learning,
  Review: State.Review,
  Relearning: State.Relearning
}

const toFsrs = (memory: Memory | null, now: number): FsrsCard => {
  if (memory === null) return createEmptyCard(new Date(now))
  const card: FsrsCard = {
    due: new Date(memory.due),
    stability: memory.stability,
    difficulty: memory.difficulty,
    scheduled_days: memory.scheduledDays,
    learning_steps: memory.learningSteps,
    reps: memory.reps,
    lapses: memory.lapses,
    state: states[memory.phase]
  }
  if (memory.lastReview !== null) card.last_review = new Date(memory.lastReview)
  return card
}

const fromFsrs = (card: FsrsCard): Memory => ({
  phase: phases[card.state],
  due: card.due.getTime(),
  stability: card.stability,
  difficulty: card.difficulty,
  scheduledDays: card.scheduled_days,
  learningSteps: card.learning_steps,
  reps: card.reps,
  lapses: card.lapses,
  lastReview: card.last_review?.getTime() ?? null
})

const grades: ReadonlyArray<Grade> = [1, 2, 3, 4]

export const makeFsrs = (options: { readonly desiredRetention?: number } = {}): SchedulerShape => {
  const engine = fsrs(generatorParameters({
    request_retention: options.desiredRetention ?? 0.9,
    enable_fuzz: true,
    enable_short_term: true
  }))
  return {
    name: "fsrs-6",
    review: (memory, grade, now) => fromFsrs(engine.next(toFsrs(memory, now), new Date(now), grade).card),
    preview: (memory, now) => {
      const card = toFsrs(memory, now)
      const at = new Date(now)
      const entries = grades.map((grade) => [grade, engine.next(card, at, grade).card.due.getTime()] as const)
      return Object.fromEntries(entries) as Record<Grade, number>
    },
    retrievability: (memory, now) => engine.retrievability(toFsrs(memory, now), new Date(now))
  }
}
