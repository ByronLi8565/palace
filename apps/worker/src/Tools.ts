import { CardNotFound, ImportResult, InvalidCard, MediaError, MediaRef, Stats, TroubleCard } from "@palace/api"
import { Card, CardContent, CardDraft, CardId, DeckName, DeckSummary } from "@palace/core"
import { Schema } from "effect"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { Tool, Toolkit } from "effect/ai"
import { CurrentUser } from "./CurrentUser.ts"

export const instructions = `Palace is a spaced-repetition flashcard library. Cards live in decks and are scheduled with FSRS.

Card content is Markdown with KaTeX math:
- Basic cards: {"_tag":"Basic","front":"...","back":"..."}
- Cloze cards: {"_tag":"Cloze","text":"..."} with deletions written {{c1::answer}} or {{c1::answer::hint}}.
  Each distinct number is reviewed separately; reuse a number to hide several spans together.
  Clozes work inside math: $\\int_0^1 {{c1::x^2}}\\,dx = {{c2::\\tfrac13}}$, and math works inside clozes: {{c1::$e^{i\\pi}$}}.
- Math: $inline$, $$display$$, \\(inline\\), \\[display\\]. Math source is never touched by Markdown,
  so write LaTeX exactly as you would in a .tex file (no doubled backslashes beyond JSON escaping).
  "$5 and $10" stays text: a $ followed by a space or closed before a digit is not math.
- Images: upload with upload_image, then embed the returned markdown, e.g. ![diagram](media:<hash>.png).
- notes: optional Markdown shown after the answer. tags: free-form strings.

Workflow: run check_cards before create_cards/update_card to catch KaTeX errors. Editing a card keeps its review
history; removing a cloze number deletes that deletion's history. Prefer one fact per card, phrased so the answer
is unambiguous. import_markdown/export_deck use this format:

<!-- deck: Deck Name -->

<!-- id: existing-card-id -->
Q: front
A: back
N: notes
T: tag1, tag2

C: {{c1::cloze}} text`

const forUser = { dependencies: [CurrentUser] }

const DeckQuery = Schema.Struct({
  deck: Schema.optionalKey(Schema.String).annotate({ description: "Limit to one deck" })
})

export const ListDecks = Tool.make("list_decks", {
  ...forUser,
  description: "List decks with card, due and new counts",
  success: Schema.Array(DeckSummary)
}).annotate(Tool.Readonly, true)

export const SearchCards = Tool.make("search_cards", {
  ...forUser,
  description: "Find cards by deck, tag or a case-insensitive substring of their text",
  parameters: Schema.Struct({
    deck: Schema.optionalKey(Schema.String),
    query: Schema.optionalKey(Schema.String),
    tag: Schema.optionalKey(Schema.String),
    limit: Schema.optionalKey(Schema.Number)
  }),
  success: Schema.Array(Card)
}).annotate(Tool.Readonly, true)

export const GetCard = Tool.make("get_card", {
  ...forUser,
  description: "Fetch one card by id",
  parameters: Schema.Struct({ id: CardId }),
  success: Card,
  failure: CardNotFound,
  failureMode: "return"
}).annotate(Tool.Readonly, true)

export const CheckCards = Tool.make("check_cards", {
  description: "Validate card content without saving: KaTeX errors and cloze numbers per card",
  parameters: Schema.Struct({
    cards: Schema.Array(Schema.Struct({ content: CardContent, notes: Schema.optionalKey(Schema.String) }))
  }),
  success: Schema.Array(Schema.Struct({ ordinals: Schema.Array(Schema.Number), problems: Schema.Array(Schema.String) }))
}).annotate(Tool.Readonly, true)

export const CreateCards = Tool.make("create_cards", {
  ...forUser,
  description: "Create cards. Returns them with their new ids",
  parameters: Schema.Struct({ cards: Schema.Array(CardDraft) }),
  success: Schema.Array(Card),
  failure: InvalidCard,
  failureMode: "return"
})

export const UpdateCard = Tool.make("update_card", {
  ...forUser,
  description: "Change a card's deck, content, notes, tags or suspension. Omitted fields are kept",
  parameters: Schema.Struct({
    id: CardId,
    deck: Schema.optionalKey(DeckName),
    content: Schema.optionalKey(CardContent),
    notes: Schema.optionalKey(Schema.String),
    tags: Schema.optionalKey(Schema.Array(Schema.String)),
    suspended: Schema.optionalKey(Schema.Boolean)
  }),
  success: Card,
  failure: Schema.Union([CardNotFound, InvalidCard]),
  failureMode: "return"
}).annotate(Tool.Idempotent, true)

export const DeleteCard = Tool.make("delete_card", {
  ...forUser,
  description: "Delete a card and its review history",
  parameters: Schema.Struct({ id: CardId }),
  success: Schema.Struct({ deleted: CardId }),
  failure: CardNotFound,
  failureMode: "return"
}).annotate(Tool.Destructive, true)

export const ImportMarkdown = Tool.make("import_markdown", {
  ...forUser,
  description: "Create or update many cards from deck markdown. Cards with an id comment update that card. " +
    "Nothing is written if any card has issues; use dry_run to preview",
  parameters: Schema.Struct({
    markdown: Schema.String,
    deck: Schema.optionalKey(Schema.String),
    dry_run: Schema.optionalKey(Schema.Boolean)
  }),
  success: ImportResult,
  failure: InvalidCard,
  failureMode: "return"
})

export const ExportDeck = Tool.make("export_deck", {
  ...forUser,
  description: "Export a deck as markdown, including card ids, for bulk editing and re-import",
  parameters: Schema.Struct({ deck: Schema.String }),
  success: Schema.Struct({ markdown: Schema.String })
}).annotate(Tool.Readonly, true)

export const ReviewStats = Tool.make("review_stats", {
  ...forUser,
  description: "Card counts, due counts, reviews today and 30-day retention",
  parameters: DeckQuery,
  success: Stats
}).annotate(Tool.Readonly, true)

export const TroubleCards = Tool.make("trouble_cards", {
  ...forUser,
  description: "Cards that keep lapsing or are likely forgotten: candidates to rewrite, split or delete",
  parameters: Schema.Struct({
    deck: Schema.optionalKey(Schema.String),
    limit: Schema.optionalKey(Schema.Number)
  }),
  success: Schema.Array(TroubleCard)
}).annotate(Tool.Readonly, true)

export const UploadImage = Tool.make("upload_image", {
  dependencies: [CurrentUser, RuntimeContext],
  description: "Store an image (base64 bytes or a public URL) and get the markdown to embed it in a card",
  parameters: Schema.Struct({
    base64: Schema.optionalKey(Schema.String),
    url: Schema.optionalKey(Schema.String),
    content_type: Schema.optionalKey(Schema.String)
  }),
  success: MediaRef,
  failure: MediaError,
  failureMode: "return"
}).annotate(Tool.Idempotent, true)

export const PalaceTools = Toolkit.make(
  ListDecks,
  SearchCards,
  GetCard,
  CheckCards,
  CreateCards,
  UpdateCard,
  DeleteCard,
  ImportMarkdown,
  ExportDeck,
  ReviewStats,
  TroubleCards,
  UploadImage
)
