import { Effect, Schema } from "effect"
import { Command } from "effect/ui"

export const Theme = Schema.Literals(["light", "dark"])
export type Theme = typeof Theme.Type

export const storageKey = "palace-theme"

const chrome: Record<Theme, string> = { light: "#eee8d5", dark: "#002b36" }

export const currentTheme = (): Theme => (document.documentElement.dataset["theme"] === "dark" ? "dark" : "light")

export const ApplyTheme = Command.make("palace/ApplyTheme", { args: { theme: Theme } }, ({ theme }) =>
  Effect.sync(() => {
    document.documentElement.dataset["theme"] = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", chrome[theme])
    localStorage.setItem(storageKey, theme)
  }))
