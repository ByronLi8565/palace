import { Effect, Schema } from "effect"
import { Component, Mount, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { CommandHistory, CommandSpec, rankCommands } from "./Commands.ts"

export const RevealSelection = Mount.make("RevealSelection", {}, (node: HTMLElement) =>
  Effect.sync(() => node.scrollIntoView({ block: "nearest" })).pipe(Effect.as(Component.noop)))

const PaletteMessage = UiSchema.TaggedEnum({
  ChangedQuery: { query: Schema.String },
  MovedSelection: { delta: Schema.Number },
  PressedEnter: {},
  ClickedCommand: { id: Schema.String },
  Dismissed: {}
})

export const PaletteEvents = UiSchema.TaggedEnum({
  Chose: { command: CommandSpec },
  Closed: {}
})

const inPalette = { whileTyping: true, whileModal: true } as const

export const Palette = Html.component({
  name: "Palette",
  props: Schema.Struct({ commands: Schema.Array(CommandSpec), history: CommandHistory }),
  model: Schema.Struct({ query: Schema.String, selected: Schema.Number }),
  message: PaletteMessage,
  events: PaletteEvents
}).make({
  init: () => ({ query: "", selected: 0 }),
  update: {
    ChangedQuery: ($, { query }) => $.evolve({ query, selected: 0 }),
    MovedSelection: ($, { delta }) => {
      const count = rankCommands($.props.commands, $.model.query, $.props.history).length
      return count === 0 ? $.model : $.evolve({ selected: (i) => (i + delta + count) % count })
    },
    PressedEnter: ($) => {
      const ranked = rankCommands($.props.commands, $.model.query, $.props.history)
      const command = ranked[Math.min($.model.selected, ranked.length - 1)]
      return command === undefined ? $.model : $.emit(PaletteEvents.Chose({ command }))
    },
    ClickedCommand: ($, { id }) => {
      const command = $.props.commands.find((c) => c.id === id)
      return command === undefined ? $.model : $.emit(PaletteEvents.Chose({ command }))
    },
    Dismissed: ($) => $.emit(PaletteEvents.Closed())
  },
  view: (h, model) => {
    const commands = rankCommands(h.props.commands, model.query, h.props.history)
    const selected = Math.min(model.selected, Math.max(0, commands.length - 1))
    return h.dialog.class("palette").attr("aria-label", "Command palette").modal(true)
      .on("cancel", PaletteMessage.Dismissed())
      .children(
        h.input.class("palette-input").attrs({
          type: "text",
          role: "combobox",
          "aria-label": "Search commands",
          "aria-expanded": "true",
          "aria-controls": "palette-results",
          "aria-activedescendant": commands.length === 0 ? undefined : `palette-option-${selected}`,
          autocomplete: "off",
          spellcheck: "false",
          autofocus: "",
          placeholder: "Type a command…"
        })
          .value(model.query)
          .on("input", ({ value }) => PaletteMessage.ChangedQuery({ query: value }))
          .on(
            "keydown",
            HtmlKeyboard.shortcuts([
              { key: "ArrowDown", message: PaletteMessage.MovedSelection({ delta: 1 }), ...inPalette },
              { key: "ArrowUp", message: PaletteMessage.MovedSelection({ delta: -1 }), ...inPalette },
              { key: "Enter", message: PaletteMessage.PressedEnter(), ...inPalette }
            ])
          ),
        h.div.id("palette-results").class("palette-results").attr("role", "listbox").children(
          commands.map((command, index) => {
            const option = h.button
              .key(index === selected ? `${command.id}:selected` : command.id)
              .id(`palette-option-${index}`)
              .class("palette-option")
              .attrs({ type: "button", role: "option", tabindex: "-1", "aria-selected": `${index === selected}` })
              .on("click", PaletteMessage.ClickedCommand({ id: command.id }))
            return (index === selected ? option.onMount(RevealSelection()) : option).children(
              h.span.class("palette-title").children(command.title),
              h.span.class("palette-category").children(command.category),
              command.shortcut !== null && h.kbd(command.shortcut)
            )
          })
        ),
        commands.length === 0 && h.p.class("palette-empty").attr("role", "status").children("No matching commands"),
        h.footer.class("palette-hint").children(
          h.span.class("palette-keys").children("↑ ↓ move · ↵ run · Esc close"),
          h.button.class("ghost palette-close").attr("type", "button").on("click", PaletteMessage.Dismissed())
            .children("Close")
        )
      )
  }
})
