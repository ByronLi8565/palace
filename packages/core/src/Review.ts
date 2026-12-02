import { Schema } from "effect"
import { Card, CardId } from "./Card.ts"
import { clozeOrdinals } from "./Syntax.ts"

export const Grade = Schema.Literals([1, 2, 3, 4])
export type Grade = typeof Grade.Type

export const gradeLabels: Record<Grade, string> = { 1: "Forgot", 2: "Hard", 3: "Good", 4: "Easy" }

export const Phase = Schema.Literals(["New", "Learning", "Review", "Relearning"])
export type Phase = typeof Phase.Type

export const Memory = Schema.Struct({
  phase: Phase,
  due: Schema.Number,
  stability: Schema.Number,
  difficulty: Schema.Number,
  scheduledDays: Schema.Number,
  learningSteps: Schema.Number,
  reps: Schema.Number,
  lapses: Schema.Number,
  lastReview: Schema.NullOr(Schema.Number)
})
export type Memory = typeof Memory.Type

export const Prompt = Schema.Struct({
  cardId: CardId,
  ordinal: Schema.Number
})
export type Prompt = typeof Prompt.Type

export const promptOrdinals = (card: Card): ReadonlyArray<number> =>
  card.content._tag === "Basic" ? [0] : clozeOrdinals(card.content.text)

export const DuePrompt = Schema.Struct({
  card: Card,
  ordinal: Schema.Number,
  memory: Schema.NullOr(Memory)
})
export type DuePrompt = typeof DuePrompt.Type

export const ReviewInput = Schema.Struct({
  cardId: CardId,
  ordinal: Schema.Number,
  grade: Grade,
  durationMs: Schema.Number
})
export type ReviewInput = typeof ReviewInput.Type

export const ReviewLog = Schema.Struct({
  id: Schema.Number,
  cardId: CardId,
  ordinal: Schema.Number,
  grade: Grade,
  reviewedAt: Schema.Number,
  durationMs: Schema.Number,
  before: Schema.NullOr(Memory),
  after: Memory
})
export type ReviewLog = typeof ReviewLog.Type

export const DeckSummary = Schema.Struct({
  deck: Schema.String,
  cards: Schema.Number,
  prompts: Schema.Number,
  due: Schema.Number,
  fresh: Schema.Number
})
export type DeckSummary = typeof DeckSummary.Type
