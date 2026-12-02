import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { CommandsKey, CommandsShared, CommandSpec, Invocation } from "./Commands.ts"

export const CommandHost = Html.component({
  name: "CommandHost",
  props: Schema.Struct({ invocation: Schema.NullOr(Invocation) }),
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    key: CommandsKey,
    schema: CommandsShared,
    value: ({ props }) => ({ invocation: props.invocation }),
    collects: { schema: Schema.Array(CommandSpec) }
  }
}).make({
  init: () => null,
  update: ($) => $.model,
  parts: (p) => ({ commands: p.collected.flat() })
})
