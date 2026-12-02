import { DeckSummary } from "@palace/core"
import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html"
import { AddCard } from "./AddCard.ts"
import { CommandHost } from "./commands/CommandHost.ts"
import {
  CommandHistory,
  CommandSpec,
  Invocation,
  remember,
  shortcutLabel,
  shortcutRows,
  toSpecs,
  type UserCommand
} from "./commands/Commands.ts"
import { Palette } from "./commands/Palette.ts"
import { ListDecks } from "./Palace.ts"
import { Browse } from "./pages/Browse.ts"
import { Home } from "./pages/Home.ts"
import { Study } from "./pages/Study.ts"
import { ApplyTheme, LoadHistory, PreferencesCommands, SaveHistory } from "./Preferences.ts"
import { AppRoute } from "./routes.ts"
import { Theme } from "./Theme.ts"

const Navigation = Router.navigable(AppRoute)

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ToggledTheme: {},
  ToggledPalette: {},
  ClosedPalette: {},
  OpenedAddCard: {},
  ClosedAddCard: {},
  AddedCard: { deck: Schema.String },
  ChoseCommand: { command: CommandSpec },
  LoadedHistory: { history: CommandHistory },
  WentHome: {},
  WentBrowse: { deck: Schema.optional(Schema.String) },
  WentStudy: { deck: Schema.optional(Schema.String) }
})
type AppMessage = typeof AppMessage.Type

const decodeAppMessage = Schema.decodeUnknownOption(AppMessage)

const Dispatch = Command.make("palace/Dispatch", { args: { message: AppMessage } }, ({ message }) =>
  Effect.succeed(message))

const Model = Schema.Struct({
  route: AppRoute,
  theme: Theme,
  paletteOpen: Schema.Boolean,
  addOpen: Schema.Boolean,
  lastDeck: Schema.NullOr(Schema.String),
  history: CommandHistory,
  invocation: Schema.NullOr(Invocation),
  seq: Schema.Number
})
type Model = typeof Model.Type

const paletteBinding = { key: "k", mod: true, whileTyping: true, whileModal: true } as const

const appCommands = (model: Model, decks: ReadonlyArray<DeckSummary>): ReadonlyArray<UserCommand<AppMessage>> => [
  {
    id: "add",
    title: "Add card",
    category: "Cards",
    keywords: ["new", "create", "note"],
    bindings: [{ key: "n" }],
    enabled: !model.addOpen && model.route._tag !== "Study",
    message: AppMessage.OpenedAddCard()
  },
  {
    id: "theme",
    title: `Switch to ${model.theme === "light" ? "dark" : "light"} theme`,
    category: "Appearance",
    keywords: ["theme", "dark", "light", "mode", "colors"],
    message: AppMessage.ToggledTheme()
  },
  { id: "home", title: "Go to decks", category: "Navigate", keywords: ["home"], message: AppMessage.WentHome() },
  {
    id: "browse",
    title: "Browse all cards",
    category: "Navigate",
    keywords: ["search", "cards"],
    message: AppMessage.WentBrowse({})
  },
  { id: "study", title: "Study all due cards", category: "Study", keywords: ["review"], message: AppMessage.WentStudy({}) },
  ...decks.flatMap((deck): ReadonlyArray<UserCommand<AppMessage>> => [
    {
      id: `study:${deck.deck}`,
      title: `Study ${deck.deck}`,
      category: deck.due + deck.fresh > 0 ? `${deck.due} due · ${deck.fresh} new` : "Nothing due",
      keywords: ["review", "deck"],
      message: AppMessage.WentStudy({ deck: deck.deck })
    },
    {
      id: `browse:${deck.deck}`,
      title: `Browse ${deck.deck}`,
      category: deck.cards === 1 ? "1 card" : `${deck.cards} cards`,
      keywords: ["deck", "cards"],
      message: AppMessage.WentBrowse({ deck: deck.deck })
    }
  ])
]

const decksOf = (result: AsyncResult.AsyncResult<ReadonlyArray<DeckSummary>, unknown>) =>
  AsyncResult.isSuccess(result) ? result.value : []

export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute, theme: Theme }),
  model: Model,
  message: AppMessage,
  queries: { decks: { query: ListDecks, args: () => ({}) } }
}).make({
  init: ($) =>
    $.set({
      route: $.props.route,
      theme: $.props.theme,
      paletteOpen: false,
      addOpen: false,
      lastDeck: null,
      history: {},
      invocation: null,
      seq: 0
    }).run(LoadHistory.make({}).pipe(Command.map((history) => AppMessage.LoadedHistory({ history })))),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    ToggledTheme: ($) => {
      const theme = $.model.theme === "light" ? "dark" : "light"
      return $.evolve({ theme }).run(ApplyTheme.make({ theme }).pipe(Command.asNoop))
    },
    ToggledPalette: ($) => $.evolve({ paletteOpen: (open) => !open }),
    ClosedPalette: ($) => $.evolve({ paletteOpen: false }),
    OpenedAddCard: ($) => $.evolve({ addOpen: true, paletteOpen: false }),
    ClosedAddCard: ($) => $.evolve({ addOpen: false }),
    AddedCard: ($, { deck }) => $.evolve({ lastDeck: deck }),
    LoadedHistory: ($, { history }) => $.evolve({ history }),
    ChoseCommand: ($, { command }) => {
      const history = remember($.model.history, command.id, Date.now())
      const closed = $.evolve({ paletteOpen: false, history }).run(SaveHistory.make({ history }).pipe(Command.asNoop))
      if (command.scope === "app") {
        return Option.match(decodeAppMessage(command.message), {
          onNone: () => closed,
          onSome: (message) => closed.run(Dispatch.make({ message }))
        })
      }
      const seq = $.model.seq + 1
      return closed.evolve({ seq, invocation: { scope: command.scope, message: command.message, seq } })
    },
    WentHome: ($) => $.run(Navigation.Home.push().pipe(Command.asNoop)),
    WentBrowse: ($, { deck }) =>
      $.run(Navigation.Browse.push({ search: deck === undefined ? {} : { deck } }).pipe(Command.asNoop)),
    WentStudy: ($, { deck }) =>
      $.run(Navigation.Study.push({ search: deck === undefined ? {} : { deck } }).pipe(Command.asNoop))
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.shortcuts([
      ...shortcutRows(appCommands(model, [])),
      { ...paletteBinding, message: AppMessage.ToggledPalette() }
    ])
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Palace`), HtmlHead.lang("en")],
  view: (h, model) => {
    const { route, theme } = model
    const add = appCommands(model, []).find((command) => command.id === "add")!
    return CommandHost(h, {
      props: { invocation: model.invocation },
      view: (host) =>
        h.div.class("shell", route._tag === "Study" && "studying").children(
          h.button.class("theme-switch")
            .attr("aria-label", `Switch to ${theme === "light" ? "dark" : "light"} theme`)
            .on("click", AppMessage.ToggledTheme()),
          h.nav.class("top").children(
            h.a.class("brand").attr("href", AppRoute.Home.href()).children("Palace"),
            h.a.attr("href", AppRoute.Browse.href()).children("Cards"),
            h.button.class("ghost add-button").attr("aria-label", "Add card")
              .disabled(add.enabled === false).on("click", add.message)
              .children("+"),
            h.button.class("ghost palette-button").attr("aria-label", "Open command palette")
              .on("click", AppMessage.ToggledPalette())
              .children(h.span.class("palette-button-label").children("Commands"), h.kbd(shortcutLabel(paletteBinding)))
          ),
          h.main(
            AppRoute.match(route, {
              Home: (route) => Home(h, { key: AppRoute.printPath(route) }),
              Study: (route) =>
                Study(h, {
                  key: AppRoute.print(route),
                  props: route.search.deck === undefined ? {} : { deck: route.search.deck }
                }),
              Browse: (route) => Browse(h, { key: AppRoute.printPath(route), props: { route } }),
              NotFound: () =>
                h.section.children(h.h1("Not found"), h.a.attr("href", AppRoute.Home.href()).children("Back to decks"))
            })
          ),
          model.addOpen &&
            AddCard(h, {
              key: "add-card",
              props: {
                decks: decksOf(h.queries.decks).map((deck) => deck.deck),
                defaultDeck: (route._tag === "Browse" ? route.search.deck : undefined) ?? model.lastDeck ??
                  decksOf(h.queries.decks)[0]?.deck ?? "Inbox"
              },
              onEmit: {
                Closed: () => AppMessage.ClosedAddCard(),
                Added: ({ deck }) => AppMessage.AddedCard({ deck })
              }
            }),
          model.paletteOpen &&
            Palette(h, {
              key: "palette",
              props: {
                commands: [...toSpecs("app", appCommands(model, decksOf(h.queries.decks))), ...host.commands],
                history: model.history
              },
              onEmit: {
                Chose: ({ command }) => AppMessage.ChoseCommand({ command }),
                Closed: () => AppMessage.ClosedPalette()
              }
            })
        )
    })
  }
})

export const App = AppNoDeps.pipe(Component.provide(Layer.mergeAll(ListDecks.layer, PreferencesCommands)))
