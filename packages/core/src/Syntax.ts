export interface MathSpan {
  readonly display: boolean
  readonly content: string
  readonly end: number
}

export interface ClozeSpan {
  readonly ordinal: number
  readonly answer: string
  readonly hint: string | null
  readonly answerStart: number
  readonly end: number
}

export const codeSpanEnd = (text: string, start: number): number => {
  let run = 0
  while (text[start + run] === "`") run++
  if (run === 0) return -1
  let i = start + run
  while (i < text.length) {
    if (text[i] !== "`") {
      i++
      continue
    }
    let close = 0
    while (text[i + close] === "`") close++
    if (close === run) return i + close
    i += close
  }
  return -1
}

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9"

const findUnescaped = (text: string, needle: string, from: number): number => {
  let i = from
  while (i < text.length) {
    if (text[i] === "\\") {
      if (text.startsWith(needle, i) && needle.startsWith("\\")) return i
      i += 2
      continue
    }
    if (text.startsWith(needle, i)) return i
    i++
  }
  return -1
}

// Pandoc's rule for single dollars: no space just inside either delimiter and
// no digit right after the closing one, so "$5 and $10" stays text.
export const scanMath = (text: string, start: number): MathSpan | null => {
  if (text.startsWith("$$", start)) {
    const close = findUnescaped(text, "$$", start + 2)
    if (close === -1) return null
    return { display: true, content: text.slice(start + 2, close), end: close + 2 }
  }
  if (text[start] === "$") {
    if (isSpace(text[start + 1])) return null
    let i = start + 1
    while (i < text.length) {
      const ch = text[i]
      if (ch === "\\") {
        i += 2
        continue
      }
      if (ch === "\n" && text[i + 1] === "\n") return null
      if (ch === "$") {
        if (isSpace(text[i - 1]) || isDigit(text[i + 1])) return null
        return { display: false, content: text.slice(start + 1, i), end: i + 1 }
      }
      i++
    }
    return null
  }
  if (text.startsWith("\\(", start)) {
    const close = text.indexOf("\\)", start + 2)
    if (close === -1) return null
    return { display: false, content: text.slice(start + 2, close), end: close + 2 }
  }
  if (text.startsWith("\\[", start)) {
    const close = text.indexOf("\\]", start + 2)
    if (close === -1) return null
    return { display: true, content: text.slice(start + 2, close), end: close + 2 }
  }
  return null
}

const clozeOpen = /^\{\{c(\d+)::/

export const scanCloze = (text: string, start: number): ClozeSpan | null => {
  const open = clozeOpen.exec(text.slice(start, start + 16))
  if (open === null) return null
  const ordinal = Number(open[1])
  const bodyStart = start + open[0].length
  let depth = 0
  let hintAt = -1
  let i = bodyStart
  while (i < text.length) {
    const ch = text[i]
    if (ch === "\\") {
      i += 2
      continue
    }
    if (ch === "`") {
      const end = codeSpanEnd(text, i)
      if (end !== -1) {
        i = end
        continue
      }
    }
    if (depth === 0 && text.startsWith("}}", i)) {
      const answerEnd = hintAt === -1 ? i : hintAt
      return {
        ordinal,
        answer: text.slice(bodyStart, answerEnd),
        hint: hintAt === -1 ? null : text.slice(hintAt + 2, i),
        answerStart: bodyStart,
        end: i + 2
      }
    }
    if (depth === 0 && hintAt === -1 && text.startsWith("::", i)) {
      hintAt = i
      i += 2
      continue
    }
    if (ch === "{") depth++
    else if (ch === "}") depth--
    i++
  }
  return null
}

export const clozes = (text: string): ReadonlyArray<ClozeSpan> => {
  const found: Array<ClozeSpan> = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "\\" && text[i + 1] !== "(" && text[i + 1] !== "[") {
      i += 2
      continue
    }
    if (ch === "`") {
      const end = codeSpanEnd(text, i)
      if (end !== -1) {
        i = end
        continue
      }
    }
    if (ch === "{") {
      const cloze = scanCloze(text, i)
      if (cloze !== null) {
        found.push(cloze)
        found.push(...clozes(cloze.answer))
        i = cloze.end
        continue
      }
    }
    i++
  }
  return found
}

export const clozeOrdinals = (text: string): ReadonlyArray<number> =>
  Array.from(new Set(clozes(text).map((c) => c.ordinal))).sort((a, b) => a - b)

export type Side = "front" | "back"

const texText = (s: string) =>
  `\\text{${s.replace(/[{}\\$&#_%]/g, (c) => (c === "\\" ? "\\textbackslash{}" : `\\${c}`))}}`

export const resolveClozeInTex = (tex: string, active: number | null, side: Side): string => {
  let out = ""
  let i = 0
  while (i < tex.length) {
    if (tex[i] === "\\") {
      out += tex.slice(i, i + 2)
      i += 2
      continue
    }
    if (tex[i] === "{") {
      const cloze = scanCloze(tex, i)
      if (cloze !== null) {
        const inner = resolveClozeInTex(cloze.answer, active, side)
        if (cloze.ordinal !== active) out += `{${inner}}`
        else if (side === "front") out += `\\htmlClass{cloze-blank}{\\boxed{${cloze.hint === null ? "\\,?\\," : texText(cloze.hint)}}}`
        else out += `\\htmlClass{cloze-answer}{${inner}}`
        i = cloze.end
        continue
      }
    }
    out += tex[i]
    i++
  }
  return out
}
