import { CardNotFound, type ImportResult, InvalidCard, ReviewNotFound, type Stats, type TroubleCard } from "@palace/api"
import {
  type Card,
  type CardContent,
  type CardDraft,
  CardId,
  type CardPatch,
  type DeckSummary,
  type DuePrompt,
  formatDeck,
  makeCardId,
  type Memory,
  parseDeck,
  promptOrdinals,
  type ReviewInput,
  type ReviewLog
} from "@palace/core"
import { Scheduler } from "@palace/scheduler"
import { Clock, Context, Effect, Layer, Random } from "effect"
import { Migrator, SqlClient, type SqlError } from "effect/sql"

export const migrations = Migrator.fromRecord({
  "0001_init": Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE cards (
      id TEXT PRIMARY KEY,
      deck TEXT NOT NULL,
      content TEXT NOT NULL,
      search TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      suspended INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`
    yield* sql`CREATE INDEX cards_deck ON cards(deck, created_at)`
    yield* sql`CREATE TABLE prompts (
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL,
      due INTEGER,
      memory TEXT,
      PRIMARY KEY (card_id, ordinal)
    )`
    yield* sql`CREATE INDEX prompts_due ON prompts(due)`
    yield* sql`CREATE TABLE reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      grade INTEGER NOT NULL,
      reviewed_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      before TEXT,
      after TEXT NOT NULL,
      scheduler TEXT NOT NULL
    )`
    yield* sql`CREATE INDEX reviews_prompt ON reviews(card_id, ordinal, id)`
    yield* sql`CREATE INDEX reviews_time ON reviews(reviewed_at)`
    yield* sql`CREATE TABLE media (
      key TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`
  })
})

interface CardRow {
  readonly id: string
  readonly deck: string
  readonly content: string
  readonly notes: string
  readonly tags: string
  readonly suspended: number
  readonly created_at: number
  readonly updated_at: number
}

interface PromptRow extends CardRow {
  readonly ordinal: number
  readonly memory: string | null
}

interface ReviewRow {
  readonly id: number
  readonly card_id: string
  readonly ordinal: number
  readonly grade: number
  readonly reviewed_at: number
  readonly duration_ms: number
  readonly before: string | null
  readonly after: string
}

const toCard = (row: CardRow): Card => ({
  id: CardId.make(row.id),
  deck: row.deck,
  content: JSON.parse(row.content) as CardContent,
  notes: row.notes,
  tags: JSON.parse(row.tags) as Array<string>,
  suspended: row.suspended === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at
})

const parseMemory = (json: string | null): Memory | null => (json === null ? null : (JSON.parse(json) as Memory))

const toReview = (row: ReviewRow): ReviewLog => ({
  id: row.id,
  cardId: CardId.make(row.card_id),
  ordinal: row.ordinal,
  grade: row.grade as ReviewLog["grade"],
  reviewedAt: row.reviewed_at,
  durationMs: row.duration_ms,
  before: parseMemory(row.before),
  after: JSON.parse(row.after) as Memory
})

const searchText = (card: Card) =>
  [
    card.content._tag === "Basic" ? `${card.content.front}\n${card.content.back}` : card.content.text,
    card.notes,
    card.tags.join(" ")
  ].join("\n").toLowerCase()

const validate = (card: Card): Effect.Effect<void, InvalidCard> => {
  if (card.deck.trim().length === 0) return Effect.fail(new InvalidCard({ message: "Deck name is empty" }))
  if (card.content._tag === "Basic" && (card.content.front.trim() === "" || card.content.back.trim() === "")) {
    return Effect.fail(new InvalidCard({ message: "Basic cards need a front and a back" }))
  }
  if (promptOrdinals(card).length === 0) {
    return Effect.fail(new InvalidCard({ message: "Cloze cards need at least one {{cN::...}} deletion" }))
  }
  return Effect.void
}

const unchanged = (a: Card, b: Pick<Card, "deck" | "content" | "notes" | "tags">) =>
  a.deck === b.deck && a.notes === b.notes && JSON.stringify(a.content) === JSON.stringify(b.content) &&
  JSON.stringify(a.tags) === JSON.stringify(b.tags)

const day = 86_400_000

export interface CardQuery {
  readonly deck?: string
  readonly q?: string
  readonly tag?: string
  readonly limit?: number
}

export interface DueQuery {
  readonly deck?: string
  readonly limit?: number
  readonly newLimit?: number
}

export interface LibraryShape {
  readonly decks: Effect.Effect<ReadonlyArray<DeckSummary>>
  readonly listCards: (query: CardQuery) => Effect.Effect<ReadonlyArray<Card>>
  readonly getCard: (id: string) => Effect.Effect<Card, CardNotFound>
  readonly createCards: (drafts: ReadonlyArray<CardDraft>) => Effect.Effect<ReadonlyArray<Card>, InvalidCard>
  readonly updateCard: (id: string, patch: CardPatch) => Effect.Effect<Card, CardNotFound | InvalidCard>
  readonly removeCard: (id: string) => Effect.Effect<void, CardNotFound>
  readonly exportDeck: (deck: string) => Effect.Effect<string>
  readonly importDeck: (
    request: { readonly markdown: string; readonly deck?: string; readonly dryRun?: boolean }
  ) => Effect.Effect<ImportResult, InvalidCard>
  readonly due: (query: DueQuery) => Effect.Effect<ReadonlyArray<DuePrompt>>
  readonly grade: (input: ReviewInput) => Effect.Effect<ReviewLog, CardNotFound>
  readonly undo: (id: number) => Effect.Effect<void, ReviewNotFound>
  readonly stats: (query: { readonly deck?: string }) => Effect.Effect<Stats>
  readonly trouble: (query: { readonly deck?: string; readonly limit?: number }) => Effect.Effect<ReadonlyArray<TroubleCard>>
  readonly recordMedia: (media: { readonly key: string; readonly contentType: string; readonly bytes: number }) => Effect.Effect<void>
}

export class Library extends Context.Service<Library, LibraryShape>()("palace/Library") {
  static readonly layer = Layer.effect(
    Library,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const scheduler = yield* Scheduler

      const orDie = <A, E, R>(effect: Effect.Effect<A, E | SqlError.SqlError, R>) =>
        effect.pipe(Effect.catchTag("SqlError", Effect.die)) as Effect.Effect<A, Exclude<E, SqlError.SqlError>, R>

      const deckFilter = (deck: string | undefined) => (deck === undefined ? sql`` : sql`AND c.deck = ${deck}`)

      const findCard = (id: string) =>
        Effect.map(
          sql<CardRow>`SELECT * FROM cards c WHERE c.id = ${id}`,
          (rows) => (rows[0] === undefined ? null : toCard(rows[0]))
        )

      const requireCard = (id: string) =>
        findCard(id).pipe(
          Effect.flatMap((card) => (card === null ? Effect.fail(new CardNotFound({ id })) : Effect.succeed(card)))
        )

      // Ordinals that disappear from an edited cloze take their history with them.
      const writeCard = (card: Card) =>
        Effect.gen(function*() {
          yield* sql`INSERT INTO cards ${
            sql.insert({
              id: card.id,
              deck: card.deck,
              content: JSON.stringify(card.content),
              search: searchText(card),
              notes: card.notes,
              tags: JSON.stringify(card.tags),
              suspended: card.suspended ? 1 : 0,
              created_at: card.createdAt,
              updated_at: card.updatedAt
            })
          } ON CONFLICT(id) DO UPDATE SET deck = excluded.deck, content = excluded.content,
            search = excluded.search, notes = excluded.notes, tags = excluded.tags,
            suspended = excluded.suspended, updated_at = excluded.updated_at`
          const ordinals = promptOrdinals(card)
          yield* sql`DELETE FROM prompts WHERE card_id = ${card.id} AND ordinal NOT IN ${sql.in(ordinals)}`
          yield* Effect.forEach(
            ordinals,
            (ordinal) => sql`INSERT OR IGNORE INTO prompts (card_id, ordinal) VALUES (${card.id}, ${ordinal})`,
            { discard: true }
          )
        })

      const newCard = Effect.fnUntraced(function*(
        draft: CardDraft,
        id?: CardId
      ) {
        const now = yield* Clock.currentTimeMillis
        const random = yield* Effect.forEach(Array.from({ length: 10 }), () => Random.nextIntBetween(0, 256))
        const card: Card = {
          id: id ?? makeCardId(now, Uint8Array.from(random)),
          deck: draft.deck.trim(),
          content: draft.content,
          notes: draft.notes ?? "",
          tags: draft.tags ?? [],
          suspended: false,
          createdAt: now,
          updatedAt: now
        }
        return card
      })

      const decks = Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sql<DeckSummary>`
          SELECT c.deck AS deck,
            COUNT(DISTINCT c.id) AS cards,
            COUNT(p.ordinal) AS prompts,
            COALESCE(SUM(c.suspended = 0 AND p.memory IS NOT NULL AND p.due <= ${now}), 0) AS due,
            COALESCE(SUM(c.suspended = 0 AND p.memory IS NULL), 0) AS fresh
          FROM cards c LEFT JOIN prompts p ON p.card_id = c.id
          GROUP BY c.deck ORDER BY c.deck`)

      const listCards = (query: CardQuery) =>
        Effect.map(
          sql<CardRow>`SELECT * FROM cards c WHERE ${
            sql.and([
              query.deck === undefined ? sql`1 = 1` : sql`c.deck = ${query.deck}`,
              query.q === undefined || query.q.trim() === ""
                ? sql`1 = 1`
                : sql`c.search LIKE ${`%${query.q.trim().toLowerCase()}%`}`,
              query.tag === undefined ? sql`1 = 1` : sql`EXISTS (SELECT 1 FROM json_each(c.tags) WHERE value = ${query.tag})`
            ])
          } ORDER BY c.deck, c.created_at LIMIT ${query.limit ?? 500}`,
          (rows) => rows.map(toCard)
        )

      const createCards = (drafts: ReadonlyArray<CardDraft>) =>
        Effect.gen(function*() {
          const cards = yield* Effect.forEach(drafts, (draft) => newCard(draft))
          yield* Effect.forEach(cards, validate, { discard: true })
          yield* sql.withTransaction(Effect.forEach(cards, writeCard, { discard: true }))
          return cards
        })

      const updateCard = (id: string, patch: CardPatch) =>
        Effect.gen(function*() {
          const card = yield* requireCard(id)
          const next: Card = { ...card, ...patch, updatedAt: yield* Clock.currentTimeMillis }
          yield* validate(next)
          yield* sql.withTransaction(writeCard(next))
          return next
        })

      const removeCard = (id: string) =>
        Effect.gen(function*() {
          yield* requireCard(id)
          yield* sql.withTransaction(Effect.all([
            sql`DELETE FROM prompts WHERE card_id = ${id}`,
            sql`DELETE FROM cards WHERE id = ${id}`
          ]))
        })

      const exportDeck = (deck: string) =>
        Effect.map(listCards({ deck, limit: 1_000_000 }), (cards) => formatDeck(deck, cards))

      const importDeck = (request: { readonly markdown: string; readonly deck?: string; readonly dryRun?: boolean }) =>
        Effect.gen(function*() {
          const parsed = parseDeck(request.markdown)
          const deck = (request.deck ?? parsed.deck ?? "").trim()
          if (deck === "") {
            return yield* new InvalidCard({ message: "No deck name: pass one or start with <!-- deck: Name -->" })
          }
          const now = yield* Clock.currentTimeMillis
          const result = { deck, created: [] as Array<CardId>, updated: [] as Array<CardId>, unchanged: 0 }
          const writes: Array<Card> = []
          for (const entry of parsed.cards) {
            const fields = { deck, content: entry.content, notes: entry.notes, tags: entry.tags }
            const existing = entry.id === null ? null : yield* findCard(entry.id)
            if (existing === null) {
              const card = yield* newCard(fields, entry.id ?? undefined)
              result.created.push(card.id)
              writes.push(card)
            } else if (unchanged(existing, fields)) {
              result.unchanged++
            } else {
              result.updated.push(existing.id)
              writes.push({ ...existing, ...fields, updatedAt: now })
            }
          }
          yield* Effect.forEach(writes, validate, { discard: true })
          if (request.dryRun !== true && parsed.issues.length === 0) {
            yield* sql.withTransaction(Effect.forEach(writes, writeCard, { discard: true }))
          }
          return { ...result, issues: parsed.issues } satisfies ImportResult
        })

      const due = (query: DueQuery) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const reviews = yield* sql<PromptRow>`
            SELECT c.*, p.ordinal, p.memory FROM prompts p JOIN cards c ON c.id = p.card_id
            WHERE c.suspended = 0 ${deckFilter(query.deck)} AND p.memory IS NOT NULL AND p.due <= ${now}
            ORDER BY p.due LIMIT ${query.limit ?? 200}`
          const fresh = yield* sql<PromptRow>`
            SELECT c.*, p.ordinal, p.memory FROM prompts p JOIN cards c ON c.id = p.card_id
            WHERE c.suspended = 0 ${deckFilter(query.deck)} AND p.memory IS NULL
            ORDER BY c.created_at, p.ordinal LIMIT ${query.newLimit ?? 20}`
          return [...reviews, ...fresh].map((row): DuePrompt => ({
            card: toCard(row),
            ordinal: row.ordinal,
            memory: parseMemory(row.memory)
          }))
        })

      const grade = (input: ReviewInput) =>
        Effect.gen(function*() {
          yield* requireCard(input.cardId)
          const now = yield* Clock.currentTimeMillis
          return yield* sql.withTransaction(Effect.gen(function*() {
            const [prompt] = yield* sql<{ memory: string | null }>`
              SELECT memory FROM prompts WHERE card_id = ${input.cardId} AND ordinal = ${input.ordinal}`
            const before = parseMemory(prompt?.memory ?? null)
            const after = scheduler.review(before, input.grade, now)
            yield* sql`INSERT INTO prompts ${
              sql.insert({ card_id: input.cardId, ordinal: input.ordinal, due: after.due, memory: JSON.stringify(after) })
            } ON CONFLICT(card_id, ordinal) DO UPDATE SET due = excluded.due, memory = excluded.memory`
            const [row] = yield* sql<ReviewRow>`INSERT INTO reviews ${
              sql.insert({
                card_id: input.cardId,
                ordinal: input.ordinal,
                grade: input.grade,
                reviewed_at: now,
                duration_ms: Math.round(input.durationMs),
                before: before === null ? null : JSON.stringify(before),
                after: JSON.stringify(after),
                scheduler: scheduler.name
              })
            } RETURNING *`
            return toReview(row!)
          }))
        })

      // Only the latest review of a prompt can be undone, so history never forks.
      const undo = (id: number) =>
        Effect.gen(function*() {
          const [review] = yield* sql<ReviewRow>`SELECT * FROM reviews WHERE id = ${id}`
          if (review === undefined) return yield* new ReviewNotFound({ id })
          const [latest] = yield* sql<{ id: number }>`
            SELECT MAX(id) AS id FROM reviews WHERE card_id = ${review.card_id} AND ordinal = ${review.ordinal}`
          if (latest?.id !== id) return yield* new ReviewNotFound({ id })
          yield* sql.withTransaction(Effect.all([
            sql`UPDATE prompts SET due = ${parseMemory(review.before)?.due ?? null}, memory = ${review.before}
                WHERE card_id = ${review.card_id} AND ordinal = ${review.ordinal}`,
            sql`DELETE FROM reviews WHERE id = ${id}`
          ]))
        })

      const stats = (query: { readonly deck?: string }) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const [counts] = yield* sql<{ cards: number; prompts: number; due: number; fresh: number }>`
            SELECT COUNT(DISTINCT c.id) AS cards, COUNT(p.ordinal) AS prompts,
              COALESCE(SUM(c.suspended = 0 AND p.memory IS NOT NULL AND p.due <= ${now}), 0) AS due,
              COALESCE(SUM(c.suspended = 0 AND p.memory IS NULL), 0) AS fresh
            FROM cards c LEFT JOIN prompts p ON p.card_id = c.id WHERE 1 = 1 ${deckFilter(query.deck)}`
          const monthAgo = now - 30 * day
          const [reviews] = yield* sql<{ today: number; recalled: number; graded: number }>`
            SELECT COALESCE(SUM(r.reviewed_at >= ${now - (now % day)}), 0) AS today,
              COALESCE(SUM(r.reviewed_at >= ${monthAgo} AND json_extract(r.before, '$.phase') = 'Review' AND r.grade > 1), 0) AS recalled,
              COALESCE(SUM(r.reviewed_at >= ${monthAgo} AND json_extract(r.before, '$.phase') = 'Review'), 0) AS graded
            FROM reviews r JOIN cards c ON c.id = r.card_id WHERE 1 = 1 ${deckFilter(query.deck)}`
          return {
            cards: counts?.cards ?? 0,
            prompts: counts?.prompts ?? 0,
            due: counts?.due ?? 0,
            fresh: counts?.fresh ?? 0,
            reviewsToday: reviews?.today ?? 0,
            retention30d: reviews === undefined || reviews.graded === 0 ? null : reviews.recalled / reviews.graded
          } satisfies Stats
        })

      const trouble = (query: { readonly deck?: string; readonly limit?: number }) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const rows = yield* sql<PromptRow & { memory: string }>`
            SELECT c.*, p.ordinal, p.memory FROM prompts p JOIN cards c ON c.id = p.card_id
            WHERE p.memory IS NOT NULL ${deckFilter(query.deck)}`
          return rows
            .map((row): TroubleCard => {
              const memory = JSON.parse(row.memory) as Memory
              return {
                card: toCard(row),
                ordinal: row.ordinal,
                lapses: memory.lapses,
                reps: memory.reps,
                retrievability: scheduler.retrievability(memory, now)
              }
            })
            .filter((t) => t.lapses >= 2 || t.retrievability < 0.8)
            .sort((a, b) => b.lapses - a.lapses || a.retrievability - b.retrievability)
            .slice(0, query.limit ?? 50)
        })

      const recordMedia = (media: { readonly key: string; readonly contentType: string; readonly bytes: number }) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          sql`INSERT OR IGNORE INTO media ${
            sql.insert({ key: media.key, content_type: media.contentType, bytes: media.bytes, created_at: now })
          }`)

      return Library.of({
        decks: orDie(decks),
        listCards: (query) => orDie(listCards(query)),
        getCard: (id) => orDie(requireCard(id)),
        createCards: (drafts) => orDie(createCards(drafts)),
        updateCard: (id, patch) => orDie(updateCard(id, patch)),
        removeCard: (id) => orDie(removeCard(id)),
        exportDeck: (deck) => orDie(exportDeck(deck)),
        importDeck: (request) => orDie(importDeck(request)),
        due: (query) => orDie(due(query)),
        grade: (input) => orDie(grade(input)),
        undo: (id) => orDie(undo(id)),
        stats: (query) => orDie(stats(query)),
        trouble: (query) => orDie(trouble(query)),
        recordMedia: (media) => orDie(Effect.asVoid(recordMedia(media)))
      })
    })
  )
}
