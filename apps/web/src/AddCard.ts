import { Card, type CardContent, clozeOrdinals } from "@palace/core"
import { lintCard } from "@palace/render"
import { Effect, Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { CommandsKey, invocationFor, shortcutRows, toSpecs, type UserCommand } from "./commands/Commands.ts"
import { LibraryTag, Palace } from "./Palace.ts"

const Field = Schema.Literals(["deck", "front", "back"])
type Field = typeof Field.Type

const Draft = Schema.Struct({ deck: Schema.String, front: Schema.String, back: Schema.String })

const AddCardModel = Schema.Struct({
  deck: Schema.String,
  front: Schema.String,
  back: Schema.String,
  draft: Draft,
  added: Schema.Array(Card),
  cursor: Schema.NullOr(Schema.Number),
  focused: Field,
  saving: Schema.Boolean,
  error: Schema.NullOr(Schema.String)
})
type AddCardModel = typeof AddCardModel.Type

export type AddCardMessage = typeof AddCardMessage.Type
export const AddCardMessage = UiSchema.TaggedEnum({
  ChangedDeck: { deck: Schema.String },
  ChangedFront: { front: Schema.String },
  ChangedBack: { back: Schema.String },
  FocusedField: { field: Field },
  PressedSubmit: {},
  PressedSwap: {},
  PressedDeck: {},
  PressedPrevious: {},
  PressedNext: {},
  PressedClose: {},
  SavedCard: { card: Card, created: Schema.Boolean },
  FailedSave: { reason: Schema.String }
})

export const AddCardEvents = UiSchema.TaggedEnum({
  Closed: {},
  Added: { deck: Schema.String }
})

const fieldId = (field: Field) => `add-card-${field}`

const FocusField = Command.make("palace/FocusField", { args: { field: Field } }, ({ field }) =>
  Effect.sync(() => {
    const element = document.getElementById(fieldId(field))
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    }
  }))

const describe = (error: unknown) =>
  typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error)

class SaveCard extends Command.Service<SaveCard>()("palace/SaveCard", {
  args: { id: Schema.NullOr(Schema.String), deck: Schema.String, content: Schema.Unknown },
  success: AddCardMessage,
  mode: "queue",
  invalidates: () => [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return ({ id, deck, content }) => {
      const cardContent = content as CardContent
      const save = id === null
        ? Effect.map(palace.cards.create({ payload: { cards: [{ deck, content: cardContent }] } }), (cards) =>
          AddCardMessage.SavedCard({ card: cards[0]!, created: true }))
        : Effect.map(palace.cards.update({ params: { id: id as Card["id"] }, payload: { deck, content: cardContent } }), (card) =>
          AddCardMessage.SavedCard({ card, created: false }))
      return save.pipe(Effect.catch((error) => Effect.succeed(AddCardMessage.FailedSave({ reason: describe(error) }))))
    }
  })).pipe(Layer.provide(Palace.layer))
}

const isCloze = (front: string) => /\{\{c\d*/.test(front)

const contentOf = (model: AddCardModel): CardContent =>
  isCloze(model.front)
    ? { _tag: "Cloze", text: model.front.trim() }
    : { _tag: "Basic", front: model.front.trim(), back: model.back.trim() }

const problemOf = (model: AddCardModel): string | null => {
  if (model.deck.trim() === "") return "Choose a deck"
  if (model.front.trim() === "") return null
  if (isCloze(model.front)) {
    return clozeOrdinals(model.front).length === 0 ? "Finish the deletion: {{c1::answer}}" : null
  }
  return model.back.trim() === "" ? "Add a back, or turn the front into a cloze with {{c1::…}}" : null
}

const fieldsOf = (card: Card) =>
  card.content._tag === "Basic"
    ? { front: card.content.front, back: card.content.back }
    : { front: card.content.text, back: "" }

const addCardCommands = (model: AddCardModel): ReadonlyArray<UserCommand<AddCardMessage>> => {
  const typing = { whileTyping: true, whileModal: true } as const
  return [
    {
      id: "submit",
      title: model.cursor === null ? "Add card" : "Save card",
      category: "Add card",
      keywords: ["create", "save"],
      bindings: [{ key: "Enter", shift: false, ...typing }],
      enabled: !model.saving,
      message: AddCardMessage.PressedSubmit()
    },
    {
      id: "swap",
      title: "Switch between front and back",
      category: "Add card",
      bindings: [{ key: "Tab", shift: false, ...typing }],
      message: AddCardMessage.PressedSwap()
    },
    {
      id: "deck",
      title: "Change deck",
      category: "Add card",
      bindings: [{ key: "Tab", shift: true, ...typing }],
      message: AddCardMessage.PressedDeck()
    },
    {
      id: "previous",
      title: "Previous added card",
      category: "Add card",
      keywords: ["back", "history", "edit"],
      bindings: [{ key: "ArrowLeft", shift: true, ...typing }],
      enabled: !model.saving && model.added.length > 0 && model.cursor !== 0,
      message: AddCardMessage.PressedPrevious()
    },
    {
      id: "next",
      title: model.cursor === model.added.length - 1 ? "Back to new card" : "Next added card",
      category: "Add card",
      keywords: ["forward", "history"],
      bindings: [{ key: "ArrowRight", shift: true, ...typing }],
      enabled: !model.saving && model.cursor !== null,
      message: AddCardMessage.PressedNext()
    },
    {
      id: "close",
      title: "Close add card",
      category: "Add card",
      keywords: ["cancel", "done"],
      message: AddCardMessage.PressedClose()
    }
  ]
}

const focus = (field: Field) => FocusField.make({ field }).pipe(Command.asNoop)

const load = (model: AddCardModel, cursor: number) => {
  const card = model.added[cursor]!
  return { cursor, deck: card.deck, error: null, ...fieldsOf(card) }
}

export const AddCardNoDeps = Html.component({
  name: "AddCard",
  props: Schema.Struct({ decks: Schema.Array(Schema.String), defaultDeck: Schema.String }),
  model: AddCardModel,
  message: AddCardMessage,
  events: AddCardEvents,
  reads: {
    commands: {
      owner: CommandsKey,
      report: (model) => toSpecs("add", addCardCommands(model)),
      onChange: invocationFor("add", AddCardMessage)
    }
  }
}).make({
  init: ($) => ({
    deck: $.props.defaultDeck,
    front: "",
    back: "",
    draft: { deck: $.props.defaultDeck, front: "", back: "" },
    added: [],
    cursor: null,
    focused: "front",
    saving: false,
    error: null
  }),
  update: {
    ChangedDeck: ($, { deck }) => $.evolve({ deck, error: null }),
    ChangedFront: ($, { front }) => $.evolve({ front, error: null }),
    ChangedBack: ($, { back }) => $.evolve({ back, error: null }),
    FocusedField: ($, { field }) => $.evolve({ focused: field }),
    PressedSubmit: ($) => {
      if ($.model.saving) return $.model
      const problem = $.model.front.trim() === "" ? "Write a front first" : problemOf($.model)
      if (problem !== null) return $.evolve({ error: problem })
      const id = $.model.cursor === null ? null : $.model.added[$.model.cursor]!.id
      return $.evolve({ saving: true, error: null })
        .run(SaveCard.make({ id, deck: $.model.deck.trim(), content: contentOf($.model) }))
    },
    PressedSwap: ($) =>
      $.run(focus($.model.focused === "front" && !isCloze($.model.front) ? "back" : "front")),
    PressedDeck: ($) => $.run(focus("deck")),
    PressedPrevious: ($) => {
      if ($.model.saving || $.model.added.length === 0 || $.model.cursor === 0) return $.model
      const draft = $.model.cursor === null ? { deck: $.model.deck, front: $.model.front, back: $.model.back } : $.model.draft
      const cursor = $.model.cursor === null ? $.model.added.length - 1 : $.model.cursor - 1
      return $.evolve({ draft, ...load($.model, cursor) }).run(focus("front"))
    },
    PressedNext: ($) => {
      if ($.model.saving || $.model.cursor === null) return $.model
      if ($.model.cursor === $.model.added.length - 1) {
        return $.evolve({ cursor: null, ...$.model.draft, error: null })
          .run(focus("front"))
      }
      return $.evolve(load($.model, $.model.cursor + 1)).run(focus("front"))
    },
    PressedClose: ($) => $.emit(AddCardEvents.Closed()),
    SavedCard: ($, { card, created }) => {
      const added = created
        ? [...$.model.added, card]
        : $.model.added.map((existing) => (existing.id === card.id ? card : existing))
      const fields = created ? { front: "", back: "" } : fieldsOf(card)
      return $.evolve({ added, saving: false, deck: card.deck, ...fields })
        .emit(AddCardEvents.Added({ deck: card.deck }))
        .run(focus("front"))
    },
    FailedSave: ($, { reason }) => $.evolve({ saving: false, error: reason })
  },
  view: (h, model) => {
    const commands = addCardCommands(model)
    const keys = HtmlKeyboard.shortcuts(shortcutRows(commands))
    const close = commands.find((command) => command.id === "close")!
    const cloze = isCloze(model.front)
    const lint = model.front.trim() === "" ? [] : lintCard({ content: contentOf(model), notes: "" })
    const editing = model.cursor === null ? null : model.cursor + 1
    const problem = model.error ?? (model.front.trim() === "" ? null : problemOf(model)) ?? lint[0] ?? null
    const field = (name: "front" | "back", value: string, placeholder: string) =>
      h.textarea.id(fieldId(name)).class("add-field", `add-${name}`)
        .attrs({ rows: name === "front" ? "3" : "2", placeholder, "aria-label": name === "front" ? "Front" : "Back" })
        .attr("autofocus", name === "front" ? "" : undefined)
        .attr("readonly", model.saving ? "" : undefined)
        .value(value)
        .on("input", ({ value }) =>
          name === "front" ? AddCardMessage.ChangedFront({ front: value }) : AddCardMessage.ChangedBack({ back: value }))
        .on("focus", AddCardMessage.FocusedField({ field: name }))
        .on("keydown", keys, { preventDefault: true })
    return h.dialog.class("add-card").attr("aria-label", "Add card").modal(true)
      .on("cancel", close.message)
      .children(
        h.header.class("add-head").children(
          h.span.class("add-mode").children(
            editing === null ? (cloze ? "New cloze card" : "New card") : `Editing added card ${editing} of ${model.added.length}`
          ),
          h.input.id(fieldId("deck")).class("add-deck")
            .attrs({ list: "add-card-decks", "aria-label": "Deck", placeholder: "Deck", autocomplete: "off" })
            .attr("readonly", model.saving ? "" : undefined)
            .value(model.deck)
            .on("input", ({ value }) => AddCardMessage.ChangedDeck({ deck: value }))
            .on("focus", AddCardMessage.FocusedField({ field: "deck" }))
            .on("keydown", ({ key, shift }) =>
              (key === "Enter" || key === "Tab") && !shift ? AddCardMessage.PressedSwap() : undefined, { preventDefault: true }),
          h.button.class("ghost").attr("type", "button").on("click", close.message).children("Close"),
          h.datalist.id("add-card-decks").children(h.props.decks.map((deck) => h.option.key(deck).attr("value", deck)))
        ),
        field("front", model.front, "Front, or {{c1::cloze}} text"),
        !cloze && field("back", model.back, "Back"),
        h.p.class("add-status", problem !== null && "error").attr("role", "status").children(
          problem ?? (model.added.length === 0 ? "" : `${model.added.length} added this session`)
        ),
        h.footer.class("add-foot").children(
          h.span.class("add-keys").children("↵ add · ⇧↵ newline · ⇥ switch · ⇧← ⇧→ added cards · Esc close"),
          h.div.class("add-actions").children(
            commands.filter((c) => c.id === "previous" || c.id === "next").map((command) =>
              h.button.key(command.id).class("ghost").attr("type", "button")
                .attr("aria-label", command.title).disabled(command.enabled === false)
                .on("click", command.message).children(command.id === "previous" ? "‹" : "›")
            ),
            h.button.class("primary-action").attr("type", "button").disabled(model.saving)
              .on("click", commands[0]!.message)
              .children(model.cursor === null ? "Add" : "Save")
          )
        )
      )
  }
})

export const AddCard = AddCardNoDeps.pipe(Component.provide(SaveCard.layer))
