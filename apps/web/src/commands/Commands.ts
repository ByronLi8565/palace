import { Option, Schema } from "effect"
import { Component } from "effect/ui"
import type { HtmlKeyboard } from "effect/ui/html"

export interface Binding {
  readonly key: string
  readonly mod?: boolean
  readonly shift?: boolean
  readonly whileTyping?: boolean
  readonly whileModal?: boolean
}

export interface UserCommand<Msg> {
  readonly id: string
  readonly title: string
  readonly category: string
  readonly message: Msg
  readonly keywords?: ReadonlyArray<string>
  readonly bindings?: ReadonlyArray<Binding>
  readonly enabled?: boolean
}

export const CommandSpec = Schema.Struct({
  scope: Schema.String,
  id: Schema.String,
  title: Schema.String,
  category: Schema.String,
  keywords: Schema.Array(Schema.String),
  shortcut: Schema.NullOr(Schema.String),
  message: Schema.Unknown
})
export type CommandSpec = typeof CommandSpec.Type

export const Invocation = Schema.Struct({ scope: Schema.String, message: Schema.Unknown, seq: Schema.Number })

export const CommandsShared = Schema.Struct({ invocation: Schema.NullOr(Invocation) })

export const CommandsKey = Component.sharedKey({
  name: "CommandHost",
  schema: CommandsShared,
  reports: Schema.Array(CommandSpec)
})

const isMac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform)

const keyLabels: Record<string, string> = {
  " ": "Space",
  Escape: "Esc",
  Enter: "↵",
  ArrowUp: "↑",
  ArrowDown: "↓"
}

export const shortcutLabel = (binding: Binding) =>
  [
    binding.mod === true ? (isMac ? "⌘" : "Ctrl+") : "",
    binding.shift === true ? "⇧" : "",
    keyLabels[binding.key] ?? binding.key.toUpperCase()
  ].join("")

const enabled = <Msg>(command: UserCommand<Msg>) => command.enabled !== false

export const toSpecs = <Msg>(scope: string, commands: ReadonlyArray<UserCommand<Msg>>): ReadonlyArray<CommandSpec> =>
  commands.filter(enabled).map((command) => ({
    scope,
    id: `${scope}.${command.id}`,
    title: command.title,
    category: command.category,
    keywords: command.keywords ?? [],
    shortcut: command.bindings?.[0] === undefined ? null : shortcutLabel(command.bindings[0]),
    message: command.message
  }))

export const shortcutRows = <Msg>(commands: ReadonlyArray<UserCommand<Msg>>): ReadonlyArray<HtmlKeyboard.Shortcut<Msg>> =>
  commands.filter(enabled).flatMap((command) =>
    (command.bindings ?? []).map((binding) => ({ ...binding, message: command.message }))
  )

// Invocations travel as data, so each scope decodes its own messages back from them.
export const invocationFor = <Msg>(scope: string, message: Schema.Codec<Msg, any>) => {
  const decode = Schema.decodeUnknownOption(message as Schema.Codec<Msg, any, never, never>)
  return (shared: typeof CommandsShared.Type): Msg | undefined =>
    shared.invocation === null || shared.invocation.scope !== scope
      ? undefined
      : Option.getOrUndefined(decode(shared.invocation.message))
}

export const CommandUsage = Schema.Struct({ count: Schema.Number, lastUsed: Schema.Number })
export const CommandHistory = Schema.Record(Schema.String, CommandUsage)
export type CommandHistory = typeof CommandHistory.Type

const normalize = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim()

const score = (command: CommandSpec, query: string) => {
  if (query === "") return 0
  const title = normalize(command.title)
  const haystack = normalize([command.title, command.category, ...command.keywords].join(" "))
  if (!query.split(/\s+/u).every((word) => haystack.includes(word))) return -1
  if (title === query) return 4
  if (title.startsWith(query)) return 3
  if (title.includes(query)) return 2
  return 1
}

export const rankCommands = (
  commands: ReadonlyArray<CommandSpec>,
  query: string,
  history: CommandHistory
): ReadonlyArray<CommandSpec> => {
  const normalized = normalize(query)
  return commands
    .map((command, order) => ({ command, order, score: score(command, normalized) }))
    .filter((entry) => entry.score >= 0)
    .toSorted((a, b) =>
      b.score - a.score ||
      (history[b.command.id]?.count ?? 0) - (history[a.command.id]?.count ?? 0) ||
      (history[b.command.id]?.lastUsed ?? 0) - (history[a.command.id]?.lastUsed ?? 0) ||
      a.order - b.order
    )
    .map((entry) => entry.command)
}

export const remember = (history: CommandHistory, id: string, now: number): CommandHistory =>
  Object.fromEntries(
    Object.entries({ ...history, [id]: { count: (history[id]?.count ?? 0) + 1, lastUsed: now } })
      .toSorted(([, a], [, b]) => b.lastUsed - a.lastUsed)
      .slice(0, 200)
  )
