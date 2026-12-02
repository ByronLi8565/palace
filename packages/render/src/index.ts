import { type Card, resolveClozeInTex, scanCloze, scanMath, type Side } from "@palace/core"
import katex from "katex"
import MarkdownIt, { type Env, type StateBlock, type StateInline } from "markdown-it"

interface RenderEnv {
  readonly active: number | null
  readonly side: Side
}

const renderEnv = (env: Env | undefined): RenderEnv => (env as unknown as RenderEnv | undefined) ?? { active: null, side: "back" }

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c] ?? c)

const tex = (source: string, display: boolean, env: RenderEnv) =>
  katex.renderToString(resolveClozeInTex(source, env.active, env.side), {
    displayMode: display,
    throwOnError: false,
    strict: "ignore",
    trust: (context) => context.command === "\\htmlClass"
  })

// Runs before markdown-it's escape rule, so math source is never unescaped,
// emphasised or linkified.
const inlineMath = (state: StateInline, silent: boolean): boolean => {
  const ch = state.src[state.pos]
  if (ch !== "$" && ch !== "\\") return false
  const span = scanMath(state.src.slice(0, state.posMax), state.pos)
  if (span === null) return false
  if (!silent) {
    const token = state.push(span.display ? "math_display_inline" : "math_inline", "", 0)
    token.content = span.content
  }
  state.pos = span.end
  return true
}

const inlineCloze = (state: StateInline, silent: boolean): boolean => {
  if (state.src[state.pos] !== "{") return false
  const cloze = scanCloze(state.src.slice(0, state.posMax), state.pos)
  if (cloze === null) return false
  if (silent) {
    state.pos = cloze.end
    return true
  }
  const env = renderEnv(state.env)
  const isActive = cloze.ordinal === env.active
  if (isActive && env.side === "front") {
    const token = state.push("cloze_blank", "", 0)
    token.content = cloze.hint ?? ""
    state.pos = cloze.end
    return true
  }
  const open = state.push("cloze_open", "span", 1)
  open.attrSet("class", isActive ? "cloze-answer" : "cloze-other")
  const oldMax = state.posMax
  state.pos = cloze.answerStart
  state.posMax = cloze.answerStart + cloze.answer.length
  state.md.inline.tokenize(state)
  state.posMax = oldMax
  state.pos = cloze.end
  state.push("cloze_close", "span", -1)
  return true
}

// $$ or \[ opening a line starts display math that may span blank lines and
// lines that would otherwise parse as lists or headings.
const blockMath = (state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean => {
  const lineStart = (line: number) => (state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0)
  const lineText = (line: number) => state.src.slice(lineStart(line), state.eMarks[line])
  const first = lineText(startLine)
  const [open, close] = first.startsWith("$$") ? ["$$", "$$"] : first.startsWith("\\[") ? ["\\[", "\\]"] : [null, null]
  if (open === null || close === null) return false
  const rest = first.slice(open.length)
  const sameLine = rest.indexOf(close)
  let content: string
  let last = startLine
  if (sameLine !== -1) {
    if (rest.slice(sameLine + close.length).trim().length > 0) return false
    content = rest.slice(0, sameLine)
  } else {
    const lines = [rest]
    let found = false
    for (let line = startLine + 1; line < endLine; line++) {
      const text = lineText(line)
      const at = text.indexOf(close)
      if (at !== -1) {
        if (text.slice(at + close.length).trim().length > 0) return false
        lines.push(text.slice(0, at))
        last = line
        found = true
        break
      }
      lines.push(text)
    }
    if (!found) return false
    content = lines.join("\n")
  }
  if (silent) return true
  const token = state.push("math_block", "", 0)
  token.content = content
  token.map = [startLine, last + 1]
  state.line = last + 1
  return true
}

const makeMarkdown = () => {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: true })
  md.inline.ruler.before("escape", "math_inline", inlineMath)
  md.inline.ruler.before("escape", "cloze", inlineCloze)
  md.block.ruler.before("fence", "math_block", blockMath, { alt: ["paragraph", "reference", "blockquote", "list"] })
  md.renderer.rules["math_inline"] = (tokens, idx, _options, env) =>
    tex(tokens[idx]?.content ?? "", false, renderEnv(env))
  md.renderer.rules["math_display_inline"] = (tokens, idx, _options, env) =>
    tex(tokens[idx]?.content ?? "", true, renderEnv(env))
  md.renderer.rules["math_block"] = (tokens, idx, _options, env) =>
    `<div class="math-block">${tex(tokens[idx]?.content ?? "", true, renderEnv(env))}</div>\n`
  md.renderer.rules["cloze_blank"] = (tokens, idx) => {
    const hint = tokens[idx]?.content ?? ""
    return `<span class="cloze-blank">[${hint.length > 0 ? escapeHtml(hint) : "…"}]</span>`
  }
  const defaultImage = md.renderer.rules.image
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const src = String(token?.attrGet("src") ?? "")
    if (token !== undefined && src.startsWith("media:")) {
      token.attrSet("src", `/media/${src.slice("media:".length)}`)
    }
    token?.attrSet("loading", "lazy")
    return defaultImage === undefined ? self.renderToken(tokens, idx, options) : defaultImage(tokens, idx, options, env, self)
  }
  return md
}

const md = makeMarkdown()

export const renderMarkdown = (source: string, active: number | null = null, side: Side = "back"): string =>
  md.render(source, { active, side } satisfies RenderEnv)

export interface RenderedPrompt {
  readonly front: string
  readonly back: string
  readonly notes: string
}

export const renderPrompt = (card: Card, ordinal: number): RenderedPrompt => {
  const notes = card.notes.length > 0 ? renderMarkdown(card.notes) : ""
  if (card.content._tag === "Basic") {
    return { front: renderMarkdown(card.content.front), back: renderMarkdown(card.content.back), notes }
  }
  return {
    front: renderMarkdown(card.content.text, ordinal, "front"),
    back: renderMarkdown(card.content.text, ordinal, "back"),
    notes
  }
}

const mathTokenTypes = new Set(["math_inline", "math_display_inline", "math_block"])

export const lintMarkdown = (source: string): ReadonlyArray<string> => {
  const problems: Array<string> = []
  const visit = (tokens: ReadonlyArray<{ type: string; content: string; children: Array<any> | null }>) =>
    tokens.forEach((token) => {
      if (mathTokenTypes.has(token.type)) {
        try {
          katex.renderToString(resolveClozeInTex(token.content, null, "back"), {
            displayMode: token.type !== "math_inline",
            throwOnError: true,
            strict: "ignore",
            trust: (context) => context.command === "\\htmlClass"
          })
        } catch (error) {
          problems.push(`${error instanceof Error ? error.message : String(error)} in: ${token.content.trim()}`)
        }
      }
      if (token.children !== null) visit(token.children)
    })
  visit(md.parse(source, { active: null, side: "back" } satisfies RenderEnv))
  return problems
}

export const lintCard = (card: Pick<Card, "content" | "notes">): ReadonlyArray<string> =>
  [
    ...(card.content._tag === "Basic" ? [card.content.front, card.content.back] : [card.content.text]),
    card.notes
  ].flatMap(lintMarkdown)

export const mediaReferences =(source: string): ReadonlyArray<string> =>
  Array.from(source.matchAll(/\]\(media:([^)\s]+)/g), (m) => m[1] ?? "").filter((k) => k.length > 0)
