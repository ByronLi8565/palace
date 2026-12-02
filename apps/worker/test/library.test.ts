import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun"
import { describe, expect, it } from "@effect/vitest"
import { Scheduler } from "@palace/scheduler"
import { Effect, Exit, Layer } from "effect"
import { Library, migrations } from "../src/Library.ts"

const TestLibrary = Library.layer.pipe(
  Layer.provide(SqliteMigrator.layer({ loader: migrations })),
  Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
  Layer.provide(Scheduler.layerFsrs()),
  Layer.fresh
)

describe("Library", () => {
  it.effect("creates cards with one prompt per cloze ordinal", () =>
    Effect.gen(function*() {
      const library = yield* Library
      yield* library.createCards([
        { deck: "Geo", content: { _tag: "Basic", front: "Capital of France?", back: "Paris" } },
        { deck: "Geo", content: { _tag: "Cloze", text: "{{c1::Berlin}} is in {{c2::Germany}}" } }
      ])
      const [deck] = yield* library.decks
      expect(deck).toMatchObject({ deck: "Geo", cards: 2, prompts: 3, due: 0, fresh: 3 })
      expect(yield* library.due({})).toHaveLength(3)
    }).pipe(Effect.provide(TestLibrary)))

  it.effect("grades, schedules and undoes reviews", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const [card] = yield* library.createCards([{ deck: "D", content: { _tag: "Basic", front: "q", back: "a" } }])
      const log = yield* library.grade({ cardId: card!.id, ordinal: 0, grade: 3, durationMs: 1200 })
      expect(log.before).toBeNull()
      expect(log.after.reps).toBe(1)
      expect(yield* library.due({})).toHaveLength(0)
      yield* library.undo(log.id)
      expect((yield* library.due({}))[0]?.memory).toBeNull()
    }).pipe(Effect.provide(TestLibrary)))

  it.effect("keeps history across edits that preserve ordinals", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const [card] = yield* library.createCards([{ deck: "D", content: { _tag: "Cloze", text: "{{c1::a}} {{c2::b}}" } }])
      yield* library.grade({ cardId: card!.id, ordinal: 1, grade: 3, durationMs: 0 })
      yield* library.updateCard(card!.id, { content: { _tag: "Cloze", text: "{{c1::a!}} and {{c3::c}}" } })
      const stats = yield* library.stats({})
      expect(stats.prompts).toBe(2)
      expect(stats.fresh).toBe(1)
    }).pipe(Effect.provide(TestLibrary)))

  it.effect("rejects invalid cards", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const exit = yield* Effect.exit(library.createCards([{ deck: "D", content: { _tag: "Cloze", text: "none" } }]))
      expect(Exit.isFailure(exit)).toBe(true)
    }).pipe(Effect.provide(TestLibrary)))

  it.effect("imports markdown idempotently and round-trips exports", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const first = yield* library.importDeck({ markdown: "<!-- deck: M -->\n\nQ: $x^2$?\nA: $2x$\n\nC: {{c1::a}}" })
      expect(first.created).toHaveLength(2)
      const exported = yield* library.exportDeck("M")
      expect(yield* library.importDeck({ markdown: exported })).toMatchObject({ created: [], updated: [], unchanged: 2 })
      const edited = yield* library.importDeck({ markdown: exported.replace("$2x$", "$2 x$") })
      expect(edited.updated).toHaveLength(1)
    }).pipe(Effect.provide(TestLibrary)))
})
