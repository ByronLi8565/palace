import { Schema } from "effect"

export const CardId = Schema.String.pipe(Schema.brand("CardId"))
export type CardId = typeof CardId.Type

export const DeckName = Schema.NonEmptyString
export type DeckName = typeof DeckName.Type

export const BasicContent = Schema.TaggedStruct("Basic", {
  front: Schema.String,
  back: Schema.String
})
export type BasicContent = typeof BasicContent.Type

export const ClozeContent = Schema.TaggedStruct("Cloze", {
  text: Schema.String
})
export type ClozeContent = typeof ClozeContent.Type

export const CardContent = Schema.Union([BasicContent, ClozeContent])
export type CardContent = typeof CardContent.Type

export const Card = Schema.Struct({
  id: CardId,
  deck: DeckName,
  content: CardContent,
  notes: Schema.String,
  tags: Schema.Array(Schema.String),
  suspended: Schema.Boolean,
  createdAt: Schema.Number,
  updatedAt: Schema.Number
})
export type Card = typeof Card.Type

export const CardDraft = Schema.Struct({
  deck: DeckName,
  content: CardContent,
  notes: Schema.optionalKey(Schema.String),
  tags: Schema.optionalKey(Schema.Array(Schema.String))
})
export type CardDraft = typeof CardDraft.Type

export const CardPatch = Schema.Struct({
  deck: Schema.optionalKey(DeckName),
  content: Schema.optionalKey(CardContent),
  notes: Schema.optionalKey(Schema.String),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  suspended: Schema.optionalKey(Schema.Boolean)
})
export type CardPatch = typeof CardPatch.Type

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"

export const makeCardId = (now: number, random: Uint8Array): CardId => {
  const time = now.toString(36).padStart(9, "0")
  const suffix = Array.from(random.slice(0, 10), (byte) => alphabet[byte % 36]).join("")
  return CardId.make(time + suffix)
}
