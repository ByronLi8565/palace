import * as Cloudflare from "@alchemy.run/cloudflare"
import type * as cf from "@cloudflare/workers-types"
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-do"
import { CardNotFound, type ImportResult, InvalidCard, ReviewNotFound, type Stats, type TroubleCard } from "@palace/api"
import type { Card, CardDraft, CardPatch, DeckSummary, DuePrompt, ReviewInput, ReviewLog } from "@palace/core"
import { Scheduler } from "@palace/scheduler"
import { Context, Effect, Layer } from "effect"
import { type CardQuery, type DueQuery, Library, migrations } from "./Library.ts"

export interface LibraryRpc {
  readonly decks: () => Effect.Effect<ReadonlyArray<DeckSummary>>
  readonly listCards: (query: CardQuery) => Effect.Effect<ReadonlyArray<Card>>
  readonly getCard: (args: { readonly id: string }) => Effect.Effect<Card, CardNotFound>
  readonly createCards: (args: { readonly cards: ReadonlyArray<CardDraft> }) => Effect.Effect<ReadonlyArray<Card>, InvalidCard>
  readonly updateCard: (args: { readonly id: string; readonly patch: CardPatch }) => Effect.Effect<Card, CardNotFound | InvalidCard>
  readonly removeCard: (args: { readonly id: string }) => Effect.Effect<void, CardNotFound>
  readonly exportDeck: (args: { readonly deck: string }) => Effect.Effect<string>
  readonly importDeck: (
    args: { readonly markdown: string; readonly deck?: string; readonly dryRun?: boolean }
  ) => Effect.Effect<ImportResult, InvalidCard>
  readonly due: (query: DueQuery) => Effect.Effect<ReadonlyArray<DuePrompt>>
  readonly grade: (input: ReviewInput) => Effect.Effect<ReviewLog, CardNotFound>
  readonly undo: (args: { readonly id: number }) => Effect.Effect<void, ReviewNotFound>
  readonly stats: (query: { readonly deck?: string }) => Effect.Effect<Stats>
  readonly trouble: (query: { readonly deck?: string; readonly limit?: number }) => Effect.Effect<ReadonlyArray<TroubleCard>>
  readonly recordMedia: (
    media: { readonly key: string; readonly contentType: string; readonly bytes: number }
  ) => Effect.Effect<void>
}

export class LibraryObject extends Cloudflare.DurableObject<LibraryObject, LibraryRpc>()(
  "Library",
  { errors: [CardNotFound, InvalidCard, ReviewNotFound] }
) {}

export const LibraryObjectLive = LibraryObject.make(
  Effect.gen(function*() {
    const state = yield* Cloudflare.DurableObjectState
    return Effect.gen(function*() {
      const storage = (state.raw as unknown as cf.DurableObjectState).storage
      const context = yield* Layer.build(
        Library.layer.pipe(
          Layer.provide(SqliteMigrator.layer({ loader: migrations })),
          Layer.provideMerge(SqliteClient.layer({ storage: storage as never })),
          Layer.provide(Scheduler.layerFsrs())
        )
      ).pipe(Effect.orDie)
      const library = Context.get(context, Library)
      const rpc: LibraryRpc = {
        decks: () => library.decks,
        listCards: (query) => library.listCards(query),
        getCard: ({ id }) => library.getCard(id),
        createCards: ({ cards }) => library.createCards(cards),
        updateCard: ({ id, patch }) => library.updateCard(id, patch),
        removeCard: ({ id }) => library.removeCard(id),
        exportDeck: ({ deck }) => library.exportDeck(deck),
        importDeck: (request) => library.importDeck(request),
        due: (query) => library.due(query),
        grade: (input) => library.grade(input),
        undo: ({ id }) => library.undo(id),
        stats: (query) => library.stats(query),
        trouble: (query) => library.trouble(query),
        recordMedia: (media) => library.recordMedia(media)
      }
      return rpc
    })
  })
)
