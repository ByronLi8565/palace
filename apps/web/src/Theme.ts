import { Schema } from "effect"

export const Theme = Schema.Literals(["light", "dark"])
export type Theme = typeof Theme.Type

export const currentTheme = (): Theme => (document.documentElement.dataset["theme"] === "dark" ? "dark" : "light")
