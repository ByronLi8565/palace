import type { Card, CardId } from "@palace/core"
import { describe, expect, it } from "vitest"
import { lintMarkdown, renderMarkdown, renderPrompt } from "../src/index.ts"

const cloze = (text: string): Card => ({
  id: "c1" as CardId,
  deck: "Test",
  content: { _tag: "Cloze", text },
  notes: "",
  tags: [],
  suspended: false,
  createdAt: 0,
  updatedAt: 0
})

const katexSource = (html: string) =>
  Array.from(html.matchAll(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g), (m) => m[1])

describe("math", () => {
  it("leaves markdown-significant characters inside math alone", () => {
    const html = renderMarkdown("Let $a_1 * b_2 = c_{*}$ and $x \\\\ y$.")
    expect(html).not.toContain("<em>")
    expect(katexSource(html)).toEqual(["a_1 * b_2 = c_{*}", "x \\\\ y"])
  })

  it("does not treat prices as math", () => {
    expect(renderMarkdown("costs $5 and $10")).not.toContain("katex")
  })

  it("renders \\( \\) and \\[ \\] delimiters", () => {
    const html = renderMarkdown("inline \\(e^{i\\pi}\\) here")
    expect(katexSource(html)).toEqual(["e^{i\\pi}"])
  })

  it("keeps display blocks with blank lines and list-like lines together", () => {
    const html = renderMarkdown("Before\n\n$$\n\\begin{aligned}\n- x &= 1 \\\\\n\n# y &= 2\n\\end{aligned}\n$$\n\nAfter")
    expect(html).not.toContain("<li>")
    expect(html).not.toContain("<h1>")
    expect(html).toContain("math-block")
  })

  it("keeps math inside code spans literal", () => {
    expect(renderMarkdown("`$x$`")).toContain("<code>$x$</code>")
  })
})

describe("cloze", () => {
  it("blanks the active deletion and shows the others", () => {
    const card = cloze("{{c1::Paris}} is the capital of {{c2::France::country}}.")
    const one = renderPrompt(card, 1)
    expect(one.front).toContain("cloze-blank")
    expect(one.front).not.toContain("Paris")
    expect(one.front).toContain("France")
    expect(one.back).toContain("cloze-answer")
    expect(renderPrompt(card, 2).front).toContain("[country]")
  })

  it("supports clozes inside math with nested braces", () => {
    const card = cloze("$\\int_0^1 {{c1::\\frac{x^2}{2}}}\\,dx$")
    const { front, back } = renderPrompt(card, 1)
    expect(katexSource(front)[0]).toContain("\\boxed")
    expect(katexSource(back)[0]).toContain("\\frac{x^2}{2}")
  })

  it("supports math inside clozes", () => {
    const { front, back } = renderPrompt(cloze("Euler: {{c1::$e^{i\\pi}+1=0$}}"), 1)
    expect(front).not.toContain("katex")
    expect(back).toContain("katex")
  })
})

describe("lint", () => {
  it("reports KaTeX errors with their source", () => {
    expect(lintMarkdown("fine $x^2$ and broken $\\frac{1$")).toHaveLength(1)
    expect(lintMarkdown("all good $\\alpha$ $$\\sum_i i$$")).toEqual([])
  })
})

describe("images", () => {
  it("rewrites media: references", () => {
    expect(renderMarkdown("![diagram](media:abc.png)")).toContain("src=\"/media/abc.png\"")
  })
})
