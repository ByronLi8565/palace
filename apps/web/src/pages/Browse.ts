import { promptOrdinals } from "@palace/core"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ListCards } from "../Palace.ts"
import { htmlKey, InjectHtml, rendered } from "../Prose.ts"
import { AppRoute } from "../routes.ts"

const BrowseRoute = AppRoute.subset(["Browse"])

export const BrowseMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { q: Schema.String }
})

export const BrowseNoDeps = Html.component({
  name: "Browse",
  props: Schema.Struct({ route: BrowseRoute }),
  model: Schema.Struct({}),
  message: BrowseMessage,
  queries: {
    cards: {
      query: ListCards,
      debounce: "200 millis",
      args: ({ props }) => ({ deck: props.route.search.deck, q: props.route.search.q })
    }
  }
}).make({
  init: () => ({}),
  update: {
    UpdatedQuery: ($, { q }) =>
      $.run(Router.patchSearch(AppRoute, $.props.route, { q: q === "" ? undefined : q }).pipe(Command.asNoop))
  },
  head: ($) => [Head.title($.props.route.search.deck ?? "All cards")],
  view: (h) => {
    const { deck, q } = h.props.route.search
    const prose = (html: string, className: string) =>
      h.div.key(htmlKey(html)).class("prose", className).onMount(InjectHtml({ html }))
    return h.section.class("browse").children(
      h.header.class("browse-bar").children(
        h.h1(deck ?? "All cards"),
        h.input.attrs({ type: "search", placeholder: "Search cards", "aria-label": "Search cards" })
          .value(q ?? "")
          .on("input", ({ value }) => BrowseMessage.UpdatedQuery({ q: value })),
        deck !== undefined &&
          h.a.class("button small").attr("href", AppRoute.Study.href({ search: { deck } })).children("Study")
      ),
      AsyncResult.match(h.queries.cards, {
        onInitial: () => h.p.class("muted").children("Loading…"),
        onFailure: () => h.p.class("error").children("Cards couldn't be loaded."),
        onSuccess: ({ value: cards, waiting }) =>
          h.ol.class("card-list").attr("aria-busy", `${waiting}`).children(
            cards.map((card) => {
              const faces = rendered(card, promptOrdinals(card)[0] ?? 0)
              return h.li.key(card.id).class("card-row", card.suspended && "suspended").children(
                card.content._tag === "Basic"
                  ? h.div.class("qa").children(prose(faces.front, "q"), prose(faces.back, "a"))
                  : prose(faces.back, "cloze"),
                h.div.class("meta").children(
                  deck === undefined && h.span.class("tag").children(card.deck),
                  card.tags.map((tag) => h.span.key(tag).class("tag").children(tag)),
                  card.suspended && h.span.class("tag").children("suspended")
                )
              )
            })
          )
      })
    )
  }
})

export const Browse = BrowseNoDeps.pipe(Component.provide(ListCards.layer))
