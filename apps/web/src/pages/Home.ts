import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { GetStats, ListDecks } from "../Palace.ts"
import { AppRoute } from "../routes.ts"

const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`)

export const HomeNoDeps = Html.component({
  name: "Home",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: {
    decks: { query: ListDecks, args: () => ({}) },
    stats: { query: GetStats, args: () => ({}) }
  }
}).make({
  init: () => ({}),
  update: {},
  head: () => [Head.title("Decks")],
  view: (h) =>
    h.section.class("home").children(
      AsyncResult.match(h.queries.stats, {
        onInitial: () => null,
        onFailure: () => null,
        onSuccess: ({ value: stats }) =>
          h.div.class("stats").children(
            h.div.class("stat").children(h.strong(String(stats.due)), h.span("due")),
            h.div.class("stat").children(h.strong(String(stats.fresh)), h.span("new")),
            h.div.class("stat").children(h.strong(String(stats.reviewsToday)), h.span("reviewed today")),
            h.div.class("stat").children(h.strong(percent(stats.retention30d)), h.span("30-day retention")),
            h.a.class("button primary").attr("href", AppRoute.Study.href()).children("Study all")
          )
      }),
      AsyncResult.match(h.queries.decks, {
        onInitial: () => h.p.class("muted").children("Loading decks…"),
        onFailure: () => h.p.class("error").children("Decks couldn't be loaded."),
        onSuccess: ({ value: decks }) =>
          decks.length === 0
            ? h.div.class("empty").children(
              h.h2("No cards yet"),
              h.p(
                "Connect an agent to ",
                h.code(`${location.origin}/mcp`),
                " and ask it to write cards, or POST deck markdown to ",
                h.code("/api/decks/import"),
                "."
              )
            )
            : h.table.class("decks").children(
              h.thead(h.tr(h.th("Deck"), h.th("Due"), h.th("New"), h.th("Cards"), h.th())),
              h.tbody(decks.map((deck) =>
                h.tr.key(deck.deck).children(
                  h.td(h.a.attr("href", AppRoute.Browse.href({ search: { deck: deck.deck } })).children(deck.deck)),
                  h.td.class("num", deck.due > 0 && "due").children(String(deck.due)),
                  h.td.class("num").children(String(deck.fresh)),
                  h.td.class("num muted").children(String(deck.cards)),
                  h.td.class("action").children(
                    deck.due + deck.fresh > 0 &&
                      h.a.class("button small").attr("href", AppRoute.Study.href({ search: { deck: deck.deck } }))
                        .children("Study")
                  )
                )
              ))
            )
      })
    )
})

export const Home = HomeNoDeps.pipe(Component.provide(Layer.mergeAll(ListDecks.layer, GetStats.layer)))
