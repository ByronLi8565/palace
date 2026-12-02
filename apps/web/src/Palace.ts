import { PalaceApi, Stats } from "@palace/api"
import { Card, DeckSummary } from "@palace/core"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpApiClient } from "effect/http-api"
import { Query } from "effect/ui"

export class Palace extends Context.Service<Palace, HttpApiClient.ForApi<typeof PalaceApi>>()("palace/web/Palace") {
  static readonly layer = Layer.effect(Palace, HttpApiClient.make(PalaceApi))
}

export const LibraryTag = Query.Tag("library")

export class ListDecks extends Query.Service<ListDecks>()("palace/ListDecks", {
  success: Schema.Array(DeckSummary),
  staleTime: "10 seconds",
  tags: [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return () => palace.cards.decks().pipe(Effect.orDie)
  })).pipe(Layer.provide(Palace.layer))
}

export class GetStats extends Query.Service<GetStats>()("palace/GetStats", {
  success: Stats,
  staleTime: "10 seconds",
  tags: [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return () => palace.review.stats({ query: {} }).pipe(Effect.orDie)
  })).pipe(Layer.provide(Palace.layer))
}

export class ListCards extends Query.Service<ListCards>()("palace/ListCards", {
  args: { deck: Schema.optional(Schema.String), q: Schema.optional(Schema.String) },
  success: Schema.Array(Card),
  staleTime: "10 seconds",
  tags: [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return ({ deck, q }) =>
      palace.cards.list({
        query: { ...(deck === undefined ? {} : { deck }), ...(q === undefined ? {} : { q }), limit: 500 }
      }).pipe(Effect.orDie)
  })).pipe(Layer.provide(Palace.layer))
}
