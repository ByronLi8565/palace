import { Schema } from "effect"
import { type Card, CardContent, CardId } from "./Card.ts"
import { clozeOrdinals } from "./Syntax.ts"

export const ParsedCard = Schema.Struct({
  id: Schema.NullOr(CardId),
  content: CardContent,
  notes: Schema.String,
  tags: Schema.Array(Schema.String)
})
export type ParsedCard = typeof ParsedCard.Type

export const ParseIssue = Schema.Struct({ line: Schema.Number, message: Schema.String })
export type ParseIssue = typeof ParseIssue.Type

export const ParsedDeck = Schema.Struct({
  deck: Schema.NullOr(Schema.String),
  cards: Schema.Array(ParsedCard),
  issues: Schema.Array(ParseIssue)
})
export type ParsedDeck = typeof ParsedDeck.Type

type Field = "Q" | "A" | "C" | "N" | "T"

interface Draft {
  line: number
  id: string | null
  fields: Partial<Record<Field, Array<string>>>
  last: Field | null
}

const deckComment = /^<!--\s*deck:\s*(.+?)\s*-->\s*$/
const idComment = /^<!--\s*id:\s*([0-9a-z]+)\s*-->\s*$/
const fieldLine = /^([QACNT]):(?:\s|$)(.*)$/

const emptyDraft = (line: number, id: string | null): Draft => ({ line, id, fields: {}, last: null })

const hasContent = (draft: Draft) => Object.keys(draft.fields).length > 0

const text = (lines: Array<string> | undefined) => (lines ?? []).join("\n").trim()

const finish = (draft: Draft, issues: Array<ParseIssue>): ParsedCard | null => {
  const { Q, A, C, N, T } = draft.fields
  const notes = text(N)
  const tags = text(T).split(",").map((t) => t.trim()).filter((t) => t.length > 0)
  const id = draft.id === null ? null : CardId.make(draft.id)
  if (C !== undefined) {
    if (Q !== undefined || A !== undefined) {
      issues.push({ line: draft.line, message: "A card cannot mix C: with Q:/A:" })
      return null
    }
    const body = text(C)
    if (clozeOrdinals(body).length === 0) {
      issues.push({ line: draft.line, message: "Cloze card has no {{cN::...}} deletions" })
      return null
    }
    return { id, content: { _tag: "Cloze", text: body }, notes, tags }
  }
  if (Q === undefined || A === undefined) {
    issues.push({ line: draft.line, message: "Basic card needs both Q: and A:" })
    return null
  }
  return { id, content: { _tag: "Basic", front: text(Q), back: text(A) }, notes, tags }
}

export const parseDeck = (source: string): ParsedDeck => {
  const lines = source.replace(/\r\n?/g, "\n").split("\n")
  const cards: Array<ParsedCard> = []
  const issues: Array<ParseIssue> = []
  let deck: string | null = null
  let draft = emptyDraft(1, null)
  let fenced = false

  const flush = () => {
    if (hasContent(draft)) {
      const card = finish(draft, issues)
      if (card !== null) cards.push(card)
    } else if (draft.id !== null) {
      issues.push({ line: draft.line, message: "Id comment with no card after it" })
    }
  }

  lines.forEach((raw, index) => {
    const lineNo = index + 1
    if (!fenced) {
      const deckMatch = deckComment.exec(raw)
      if (deckMatch !== null && cards.length === 0 && !hasContent(draft)) {
        deck = deckMatch[1] ?? null
        return
      }
      const idMatch = idComment.exec(raw)
      if (idMatch !== null) {
        flush()
        draft = emptyDraft(lineNo, idMatch[1] ?? null)
        return
      }
      const fieldMatch = fieldLine.exec(raw)
      if (fieldMatch !== null) {
        const field = fieldMatch[1] as Field
        const startsCard = (field === "Q" || field === "C") &&
          (draft.fields.Q !== undefined || draft.fields.C !== undefined)
        if (startsCard) {
          flush()
          draft = emptyDraft(lineNo, null)
        }
        if (draft.fields[field] !== undefined) {
          issues.push({ line: lineNo, message: `Duplicate ${field}: field` })
        }
        draft.fields[field] = [fieldMatch[2] ?? ""]
        draft.last = field
        if (!hasContent(draft)) draft.line = lineNo
        return
      }
    }
    if (/^\s*(```|~~~)/.test(raw)) fenced = !fenced
    if (draft.last !== null) {
      draft.fields[draft.last]?.push(raw)
    } else if (raw.trim().length > 0) {
      issues.push({ line: lineNo, message: "Text outside of any card field" })
    }
  })
  flush()
  return { deck, cards, issues }
}

const field = (marker: Field, value: string) => `${marker}: ${value}`

export const formatCard = (card: Card): string => {
  const lines = [`<!-- id: ${card.id} -->`]
  if (card.content._tag === "Basic") {
    lines.push(field("Q", card.content.front), field("A", card.content.back))
  } else {
    lines.push(field("C", card.content.text))
  }
  if (card.notes.length > 0) lines.push(field("N", card.notes))
  if (card.tags.length > 0) lines.push(field("T", card.tags.join(", ")))
  return lines.join("\n")
}

export const formatDeck = (deck: string, cards: ReadonlyArray<Card>): string =>
  [`<!-- deck: ${deck} -->`, ...cards.map(formatCard)].join("\n\n") + "\n"
