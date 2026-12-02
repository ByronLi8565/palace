import { Context, Effect, Layer, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Command } from "effect/ui"
import { CommandHistory } from "./commands/Commands.ts"
import { Theme } from "./Theme.ts"

const themeKey = "palace-theme"
const historyKey = "palace-command-history"
const chrome: Record<Theme, string> = { light: "#eee8d5", dark: "#002b36" }

export class Preferences extends Context.Service<Preferences, {
  readonly history: Effect.Effect<CommandHistory>
  readonly saveHistory: (history: CommandHistory) => Effect.Effect<void>
  readonly applyTheme: (theme: Theme) => Effect.Effect<void>
}>()("palace/Preferences") {
  static readonly layer = Layer.effect(
    Preferences,
    Effect.gen(function*() {
      const store = yield* KeyValueStore.KeyValueStore
      const histories = KeyValueStore.toSchemaStore(store, Schema.toCodecJson(CommandHistory))
      return Preferences.of({
        history: histories.get(historyKey).pipe(
          Effect.map(Option.getOrElse(() => ({}))),
          Effect.orElseSucceed(() => ({}))
        ),
        saveHistory: (history) => histories.set(historyKey, history).pipe(Effect.ignore),
        applyTheme: (theme) =>
          Effect.sync(() => {
            document.documentElement.dataset["theme"] = theme
            document.querySelector('meta[name="theme-color"]')?.setAttribute("content", chrome[theme])
          }).pipe(Effect.andThen(store.set(themeKey, theme)), Effect.ignore)
      })
    })
  ).pipe(Layer.provide(KeyValueStore.layerStorage(() => localStorage)))
}

export class LoadHistory extends Command.Service<LoadHistory>()("palace/LoadHistory", {
  success: CommandHistory
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const preferences = yield* Preferences
    return () => preferences.history
  }))
}

export class SaveHistory extends Command.Service<SaveHistory>()("palace/SaveHistory", {
  args: { history: CommandHistory },
  success: Schema.Void
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const preferences = yield* Preferences
    return ({ history }: { readonly history: CommandHistory }) => preferences.saveHistory(history)
  }))
}

export class ApplyTheme extends Command.Service<ApplyTheme>()("palace/ApplyTheme", {
  args: { theme: Theme },
  success: Schema.Void
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const preferences = yield* Preferences
    return ({ theme }: { readonly theme: Theme }) => preferences.applyTheme(theme)
  }))
}

export const PreferencesCommands = Layer.mergeAll(LoadHistory.layer, SaveHistory.layer, ApplyTheme.layer).pipe(
  Layer.provide(Preferences.layer)
)
