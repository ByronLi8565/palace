import type { Card } from "@palace/core"
import { renderPrompt, type RenderedPrompt } from "@palace/render"
import { Effect, Schema } from "effect"
import { Component, Mount } from "effect/ui"

// Rendered card HTML is produced by our own Markdown/KaTeX pipeline with raw
// HTML disabled, so it is safe to inject.
export const InjectHtml = Mount.make(
  "InjectHtml",
  { args: { html: Schema.String } },
  (node: HTMLElement, { html }) =>
    Effect.sync(() => {
      node.innerHTML = html
    }).pipe(Effect.as(Component.noop))
)

const cache = new Map<string, RenderedPrompt>()

export const rendered = (card: Card, ordinal: number): RenderedPrompt => {
  const key = `${card.id}:${ordinal}:${card.updatedAt}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const result = renderPrompt(card, ordinal)
  if (cache.size > 500) cache.clear()
  cache.set(key, result)
  return result
}

let counter = 0
const ids = new Map<string, number>()

export const htmlKey = (html: string) => {
  let id = ids.get(html)
  if (id === undefined) {
    id = ++counter
    if (ids.size > 1000) ids.clear()
    ids.set(html, id)
  }
  return `html-${id}`
}
