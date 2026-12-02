import { describe, expect, it } from "vitest"
import { type Card, CardId, clozeOrdinals, formatDeck, parseDeck } from "../src/index.ts"

describe("clozeOrdinals", () => {
  it("collects distinct ordinals, including inside math", () => {
    expect(clozeOrdinals("{{c2::a}} {{c1::b}} $x={{c3::\\frac{1}{2}}}$ {{c2::c}}")).toEqual([1, 2, 3])
  })

  it("ignores code spans and escaped braces", () => {
    expect(clozeOrdinals("`{{c1::x}}` \\{{c2::y}}")).toEqual([])
  })
})

describe("deck format", () => {
  const source = `<!-- deck: Geography -->

<!-- id: 0abc -->
Q: What is the capital of France?
A: Paris
T: europe, capitals

C: {{c1::Berlin}} is in Germany.
N: Since 1990.

Q: Show the identity
A:
$$
e^{i\\pi} + 1 = 0
$$
`

  it("parses ids, multi-line fields and tags", () => {
    const parsed = parseDeck(source)
    expect(parsed.issues).toEqual([])
    expect(parsed.deck).toBe("Geography")
    expect(parsed.cards).toHaveLength(3)
    expect(parsed.cards[0]?.id).toBe("0abc")
    expect(parsed.cards[0]?.tags).toEqual(["europe", "capitals"])
    expect(parsed.cards[1]?.notes).toBe("Since 1990.")
    const third = parsed.cards[2]?.content
    expect(third?._tag === "Basic" && third.back).toBe("$$\ne^{i\\pi} + 1 = 0\n$$")
  })

  it("reports malformed cards", () => {
    const parsed = parseDeck("Q: lonely\n\nC: no deletions")
    expect(parsed.issues.map((i) => i.line)).toEqual([1, 3])
  })

  it("round-trips through formatDeck", () => {
    const cards: Array<Card> = parseDeck(source).cards.map((c, i) => ({
      ...c,
      id: c.id ?? CardId.make(`id${i}`),
      deck: "Geography",
      suspended: false,
      createdAt: 0,
      updatedAt: 0
    }))
    const again = parseDeck(formatDeck("Geography", cards))
    expect(again.issues).toEqual([])
    expect(again.cards.map((c) => c.content)).toEqual(cards.map((c) => c.content))
  })
})
