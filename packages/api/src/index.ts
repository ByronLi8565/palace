import {
  Card,
  CardDraft,
  CardId,
  CardPatch,
  DeckSummary,
  DuePrompt,
  ParseIssue,
  ReviewInput,
  ReviewLog
} from "@palace/core"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

export class CardNotFound extends Schema.TaggedError<CardNotFound>()(
  "CardNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 }
) {}

export class InvalidCard extends Schema.TaggedError<InvalidCard>()(
  "InvalidCard",
  { message: Schema.String },
  { httpApiStatus: 422 }
) {}

export class ReviewNotFound extends Schema.TaggedError<ReviewNotFound>()(
  "ReviewNotFound",
  { id: Schema.Number },
  { httpApiStatus: 404 }
) {}

export class MediaError extends Schema.TaggedError<MediaError>()(
  "MediaError",
  { message: Schema.String },
  { httpApiStatus: 422 }
) {}

export const CardQuery = Schema.Struct({
  deck: Schema.optionalKey(Schema.String),
  q: Schema.optionalKey(Schema.String),
  tag: Schema.optionalKey(Schema.String),
  limit: Schema.optionalKey(Schema.NumberFromString)
})

export const DueQuery = Schema.Struct({
  deck: Schema.optionalKey(Schema.String),
  limit: Schema.optionalKey(Schema.NumberFromString),
  newLimit: Schema.optionalKey(Schema.NumberFromString)
})

export const ImportRequest = Schema.Struct({
  markdown: Schema.String,
  deck: Schema.optionalKey(Schema.String),
  dryRun: Schema.optionalKey(Schema.Boolean)
})

export const ImportResult = Schema.Struct({
  deck: Schema.String,
  created: Schema.Array(CardId),
  updated: Schema.Array(CardId),
  unchanged: Schema.Number,
  issues: Schema.Array(ParseIssue)
})
export type ImportResult = typeof ImportResult.Type

export const Stats = Schema.Struct({
  cards: Schema.Number,
  prompts: Schema.Number,
  due: Schema.Number,
  fresh: Schema.Number,
  reviewsToday: Schema.Number,
  retention30d: Schema.NullOr(Schema.Number)
})
export type Stats = typeof Stats.Type

export const TroubleCard = Schema.Struct({
  card: Card,
  ordinal: Schema.Number,
  lapses: Schema.Number,
  reps: Schema.Number,
  retrievability: Schema.Number
})
export type TroubleCard = typeof TroubleCard.Type

export const MediaUpload = Schema.Struct({
  base64: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  contentType: Schema.optionalKey(Schema.String)
})

export const MediaRef = Schema.Struct({
  ref: Schema.String,
  markdown: Schema.String,
  bytes: Schema.Number
})
export type MediaRef = typeof MediaRef.Type

export class CardsApi extends HttpApiGroup.make("cards")
  .add(
    HttpApiEndpoint.get("decks", "/decks", { success: Schema.Array(DeckSummary) }),
    HttpApiEndpoint.get("list", "/cards", { query: CardQuery.fields, success: Schema.Array(Card) }),
    HttpApiEndpoint.get("get", "/cards/:id", { params: { id: CardId }, success: Card, error: CardNotFound }),
    HttpApiEndpoint.post("create", "/cards", {
      payload: Schema.Struct({ cards: Schema.Array(CardDraft) }),
      success: Schema.Array(Card),
      error: InvalidCard
    }),
    HttpApiEndpoint.patch("update", "/cards/:id", {
      params: { id: CardId },
      payload: CardPatch,
      success: Card,
      error: [CardNotFound, InvalidCard]
    }),
    HttpApiEndpoint.delete("remove", "/cards/:id", {
      params: { id: CardId },
      success: HttpApiSchema.NoContent,
      error: CardNotFound
    }),
    HttpApiEndpoint.get("exportDeck", "/decks/:deck/export", {
      params: { deck: Schema.String },
      success: Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" }))
    }),
    HttpApiEndpoint.post("importDeck", "/decks/import", { payload: ImportRequest, success: ImportResult, error: InvalidCard })
  )
  .prefix("/api")
{}

export class ReviewApi extends HttpApiGroup.make("review")
  .add(
    HttpApiEndpoint.get("due", "/review/due", { query: DueQuery.fields, success: Schema.Array(DuePrompt) }),
    HttpApiEndpoint.post("grade", "/review", { payload: ReviewInput, success: ReviewLog, error: CardNotFound }),
    HttpApiEndpoint.post("undo", "/review/:id/undo", {
      params: { id: Schema.NumberFromString },
      success: HttpApiSchema.NoContent,
      error: ReviewNotFound
    }),
    HttpApiEndpoint.get("stats", "/stats", { query: { deck: Schema.optionalKey(Schema.String) }, success: Stats }),
    HttpApiEndpoint.get("trouble", "/trouble", {
      query: { deck: Schema.optionalKey(Schema.String), limit: Schema.optionalKey(Schema.NumberFromString) },
      success: Schema.Array(TroubleCard)
    })
  )
  .prefix("/api")
{}

export class MediaApi extends HttpApiGroup.make("media")
  .add(HttpApiEndpoint.post("upload", "/media", { payload: MediaUpload, success: MediaRef, error: MediaError }))
  .prefix("/api")
{}

export class PalaceApi extends HttpApi.make("palace")
  .add(CardsApi)
  .add(ReviewApi)
  .add(MediaApi)
  .annotateMerge(OpenApi.annotations({
    title: "Palace",
    description: "Spaced repetition cards and reviews. Card syntax: see the MCP server instructions."
  }))
{}
