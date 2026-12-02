import { Schema } from "effect"
import { Route } from "effect/ui"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Study: Route.make("/study", { search: { deck: Schema.optional(Schema.String) } }),
  Browse: Route.make("/browse", {
    search: { deck: Schema.optional(Schema.String), q: Schema.optional(Schema.String) }
  }),
  NotFound: Route.make("/*")
})
export type AppRoute = typeof AppRoute.Type
