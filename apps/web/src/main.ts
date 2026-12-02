import "@fontsource-variable/figtree"
import "katex/dist/katex.min.css"
import "./styles.css"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { currentTheme } from "./Theme.ts"

const props = Effect.map(Router.props(AppRoute), ({ route }) => ({ route, theme: currentTheme() }))

BrowserHost.mount(App, props, document.getElementById("app")!).pipe(
  Layer.provide([BrowserRouter.layer({ routes: AppRoute }), FetchHttpClient.layer]),
  Layer.launch,
  Effect.runFork
)
