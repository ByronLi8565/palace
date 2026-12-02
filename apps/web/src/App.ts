import { Schema } from "effect"
import { Command, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { Browse } from "./pages/Browse.ts"
import { Home } from "./pages/Home.ts"
import { Study } from "./pages/Study.ts"
import { AppRoute } from "./routes.ts"
import { ApplyTheme, Theme } from "./Theme.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedTheme: {}
})

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute, theme: Theme }),
  model: Schema.Struct({ route: AppRoute, theme: Theme }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route, theme: $.props.theme }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    ClickedTheme: ($) => {
      const theme = $.model.theme === "light" ? "dark" : "light"
      return $.evolve({ theme }).run(ApplyTheme.make({ theme }).pipe(Command.asNoop))
    }
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Palace`), HtmlHead.lang("en")],
  view: (h, { route, theme }) =>
    h.div.class("shell", route._tag === "Study" && "studying").children(
      h.button.class("theme-switch")
        .attr("aria-label", `Switch to ${theme === "light" ? "dark" : "light"} theme`)
        .on("click", AppMessage.ClickedTheme()),
      h.nav.class("top").children(
        h.a.class("brand").attr("href", AppRoute.Home.href()).children("Palace"),
        h.a.attr("href", AppRoute.Browse.href()).children("Cards")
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
      )
    )
})
