import { promptOrdinals } from "@palace/core"
import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { CommandsKey, invocationFor, shortcutRows, toSpecs, type UserCommand } from "../commands/Commands.ts"
import { ListCards } from "../Palace.ts"
import { htmlKey, InjectHtml, rendered } from "../Prose.ts"
import { AppRoute } from "../routes.ts"

const BrowseRoute = AppRoute.subset(["Browse"])
type BrowseRoute = typeof BrowseRoute.Type

export type BrowseMessage = typeof BrowseMessage.Type
export const BrowseMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { q: Schema.String },
  PressedSearch: {}
})

const searchInput = "browse-search"

const FocusSearch = Command.make("palace/FocusSearch", {}, () =>
  Effect.sync(() => {
    const input = document.getElementById(searchInput)
    if (input instanceof HTMLInputElement) {
      input.focus()
      input.select()
    }
  }))

const browseCommands = (route: BrowseRoute): ReadonlyArray<UserCommand<BrowseMessage>> => [
  {
    id: "search",
    title: "Search cards",
    category: "Cards",
    keywords: ["find", "filter"],
    bindings: [{ key: "/" }],
    message: BrowseMessage.PressedSearch()
  },
  {
    id: "clear",
    title: "Clear search",
    category: "Cards",
    keywords: ["reset", "filter"],
    bindings: [{ key: "Escape", whileTyping: true }],
    enabled: route.search.q !== undefined,
    message: BrowseMessage.UpdatedQuery({ q: "" })
  }
]

export const BrowseNoDeps = Html.component({
  name: "Browse",
  props: Schema.Struct({ route: BrowseRoute }),
  model: Schema.Struct({}),
  message: BrowseMessage,
  reads: {
    commands: {
      owner: CommandsKey,
      report: (_model, props) => toSpecs("browse", browseCommands(props.route)),
      onChange: invocationFor("browse", BrowseMessage)
    }
  },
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
      $.run(Router.patchSearch(AppRoute, $.props.route, { q: q === "" ? undefined : q }).pipe(Command.asNoop)),
    PressedSearch: ($) => $.run(FocusSearch.make({}).pipe(Command.asNoop))
  },
  subscriptions: ({ props }) => [HtmlSubscription.shortcuts(shortcutRows(browseCommands(props.route)))],
  head: ($) => [Head.title($.props.route.search.deck ?? "All cards")],
  view: (h) => {
    const { deck, q } = h.props.route.search
    const prose = (html: string, className: string) =>
      h.div.key(htmlKey(html)).class("prose", className).onMount(InjectHtml({ html }))
    return h.section.class("browse").children(
      h.header.class("browse-bar").children(
        h.h1(deck ?? "All cards"),
        h.input.id(searchInput).attrs({ type: "search", placeholder: "Search cards", "aria-label": "Search cards" })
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
