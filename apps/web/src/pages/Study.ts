import { DuePrompt, type Grade, gradeLabels } from "@palace/core"
import { makeFsrs } from "@palace/scheduler"
import { Clock, Effect, Layer, Schema } from "effect"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { CommandsKey, invocationFor, shortcutRows, toSpecs, type UserCommand } from "../commands/Commands.ts"
import { LibraryTag, Palace } from "../Palace.ts"
import { htmlKey, InjectHtml, rendered } from "../Prose.ts"
import { AppRoute } from "../routes.ts"

const HistoryEntry = Schema.Struct({
  seq: Schema.Number,
  logId: Schema.NullOr(Schema.Number),
  prompt: DuePrompt,
  requeued: Schema.Boolean
})
type HistoryEntry = typeof HistoryEntry.Type

const StudyModel = Schema.Struct({
  phase: Schema.Literals(["loading", "studying", "done", "failed"]),
  queue: Schema.Array(DuePrompt),
  revealed: Schema.Boolean,
  shownAt: Schema.Number,
  reviewed: Schema.Number,
  history: Schema.Array(HistoryEntry),
  error: Schema.NullOr(Schema.String)
})
type StudyModel = typeof StudyModel.Type

export type StudyMessage = typeof StudyMessage.Type
export const StudyMessage = UiSchema.TaggedEnum({
  LoadedDue: { prompts: Schema.Array(DuePrompt) },
  FailedLoad: { reason: Schema.String },
  StampedShown: { at: Schema.Number },
  PressedReveal: {},
  PressedGrade: { grade: Schema.Literals([1, 2, 3, 4]) },
  PressedUndo: {},
  PressedEnd: {},
  SucceededGrade: { seq: Schema.Number, logId: Schema.Number },
  FailedGrade: { reason: Schema.String },
  SucceededUndo: {},
  FailedUndo: { reason: Schema.String }
})

const describe = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : String(error)

class LoadDue extends Command.Service<LoadDue>()("palace/LoadDue", {
  args: { deck: Schema.optional(Schema.String) },
  success: StudyMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return ({ deck }) =>
      palace.review.due({ query: { ...(deck === undefined ? {} : { deck }), limit: 200, newLimit: 20 } }).pipe(
        Effect.match({
          onSuccess: (prompts) => StudyMessage.LoadedDue({ prompts }),
          onFailure: (error) => StudyMessage.FailedLoad({ reason: describe(error) })
        })
      )
  }))
}

class GradeCard extends Command.Service<GradeCard>()("palace/GradeCard", {
  args: {
    seq: Schema.Number,
    cardId: Schema.String,
    ordinal: Schema.Number,
    grade: Schema.Literals([1, 2, 3, 4]),
    shownAt: Schema.Number
  },
  success: StudyMessage,
  mode: "queue",
  invalidates: () => [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return ({ seq, cardId, ordinal, grade, shownAt }) =>
      Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const payload = { cardId: cardId as DuePrompt["card"]["id"], ordinal, grade, durationMs: Math.max(0, now - shownAt) }
        return yield* palace.review.grade({ payload }).pipe(
          Effect.match({
            onSuccess: (log) => StudyMessage.SucceededGrade({ seq, logId: log.id }),
            onFailure: (error) => StudyMessage.FailedGrade({ reason: describe(error) })
          })
        )
      })
  }))
}

class UndoReview extends Command.Service<UndoReview>()("palace/UndoReview", {
  args: { id: Schema.Number },
  success: StudyMessage,
  mode: "queue",
  invalidates: () => [LibraryTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const palace = yield* Palace
    return ({ id }) =>
      palace.review.undo({ params: { id } }).pipe(
        Effect.match({
          onSuccess: () => StudyMessage.SucceededUndo(),
          onFailure: (error) => StudyMessage.FailedUndo({ reason: describe(error) })
        })
      )
  }))
}

const StampShown = Command.make("palace/StampShown", {}, () =>
  Effect.map(Clock.currentTimeMillis, (at) => StudyMessage.StampedShown({ at })))

const Navigation = Router.navigable(AppRoute)
const scheduler = makeFsrs()

const formatInterval = (ms: number) => {
  const minutes = ms / 60_000
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`
  const hours = minutes / 60
  if (hours < 24) return `${Math.round(hours)}h`
  const days = hours / 24
  if (days < 30) return `${Math.round(days)}d`
  if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, "")}mo`
  return `${(days / 365).toFixed(1).replace(/\.0$/, "")}y`
}

const grades: ReadonlyArray<Grade> = [1, 2, 3, 4]

const gradeCommands = (model: StudyModel): ReadonlyArray<UserCommand<StudyMessage> & { readonly interval: string }> => {
  const current = model.queue[0]
  const preview = current === undefined ? null : scheduler.preview(current.memory, model.shownAt)
  return grades.map((grade) => {
    const interval = preview === null ? "" : formatInterval(preview[grade] - model.shownAt)
    return {
      id: `grade-${grade}`,
      title: `Grade ${gradeLabels[grade]}`,
      category: interval === "" ? "Study" : `Next review in ${interval}`,
      keywords: ["grade", "answer", String(grade)],
      bindings: [{ key: String(grade) }],
      enabled: model.phase === "studying" && model.revealed,
      message: StudyMessage.PressedGrade({ grade }),
      interval
    }
  })
}

const studyCommands = (model: StudyModel): ReadonlyArray<UserCommand<StudyMessage>> => [
  {
    id: "reveal",
    title: "Reveal answer",
    category: "Study",
    keywords: ["show", "flip"],
    bindings: [{ key: " " }, { key: "Enter" }],
    enabled: model.phase === "studying" && !model.revealed,
    message: StudyMessage.PressedReveal()
  },
  ...gradeCommands(model),
  {
    id: "undo",
    title: "Undo last review",
    category: "Study",
    keywords: ["revert", "back"],
    bindings: [{ key: "u" }],
    enabled: model.history.at(-1)?.logId != null,
    message: StudyMessage.PressedUndo()
  },
  {
    id: "end",
    title: "End study session",
    category: "Study",
    keywords: ["stop", "quit", "exit"],
    bindings: [{ key: "Escape" }],
    enabled: model.phase === "studying",
    message: StudyMessage.PressedEnd()
  }
]

export const StudyNoDeps = Html.component({
  name: "Study",
  props: Schema.Struct({ deck: Schema.optional(Schema.String) }),
  model: StudyModel,
  message: StudyMessage,
  reads: {
    commands: {
      owner: CommandsKey,
      report: (model) => toSpecs("study", studyCommands(model)),
      onChange: invocationFor("study", StudyMessage)
    }
  }
}).make({
  init: ($) =>
    $.set({
      phase: "loading",
      queue: [],
      revealed: false,
      shownAt: 0,
      reviewed: 0,
      history: [],
      error: null
    }).run(LoadDue.make({ deck: $.props.deck }), StampShown.make({})),
  update: {
    LoadedDue: ($, { prompts }) =>
      $.evolve({ phase: prompts.length === 0 ? "done" : "studying", queue: prompts, revealed: false }).run(StampShown.make({})),
    FailedLoad: ($, { reason }) => $.evolve({ phase: "failed", error: reason }),
    StampedShown: ($, { at }) => $.evolve({ shownAt: at }),
    PressedReveal: ($) => ($.model.phase === "studying" ? $.evolve({ revealed: true }) : $.model),
    PressedGrade: ($, { grade }) => {
      const [current, ...rest] = $.model.queue
      if (!$.model.revealed || current === undefined) return $.model
      const requeued = grade <= 2
      const seq = $.model.reviewed
      const queue = requeued ? [...rest, current] : rest
      return $.evolve({
        queue,
        revealed: false,
        reviewed: seq + 1,
        phase: queue.length === 0 ? "done" : "studying",
        history: (history) => [...history, { seq, logId: null, prompt: current, requeued }]
      }).run(
        GradeCard.make({
          seq,
          cardId: current.card.id,
          ordinal: current.ordinal,
          grade,
          shownAt: $.model.shownAt
        }),
        StampShown.make({})
      )
    },
    SucceededGrade: ($, { seq, logId }) =>
      $.evolve({ history: (history) => history.map((entry) => (entry.seq === seq ? { ...entry, logId } : entry)) }),
    FailedGrade: ($, { reason }) => $.evolve({ error: `Saving a review failed: ${reason}` }),
    PressedUndo: ($) => {
      const last = $.model.history.at(-1)
      if (last === undefined || last.logId === null) return $.model
      const queue = last.requeued ? $.model.queue.slice(0, -1) : $.model.queue
      return $.evolve({
        queue: [last.prompt, ...queue],
        history: (history) => history.slice(0, -1),
        reviewed: (n) => n - 1,
        revealed: false,
        phase: "studying"
      }).run(UndoReview.make({ id: last.logId }), StampShown.make({}))
    },
    SucceededUndo: ($) => $.model,
    FailedUndo: ($, { reason }) => $.evolve({ error: `Undo failed: ${reason}` }),
    PressedEnd: ($) => $.run(Navigation.Home.push().pipe(Command.asNoop))
  },
  subscriptions: ({ model }) => [HtmlSubscription.shortcuts(shortcutRows(studyCommands(model)))],
  head: ($) => [Head.title($.props.deck ?? "Study")],
  view: (h, model) => {
    const deckLabel = h.props.deck ?? "All decks"
    const error = model.error === null ? null : h.p.class("error").attr("role", "alert").children(model.error)
    if (model.phase === "loading") return h.section.class("study").children(h.p.class("muted").children("Loading…"))
    if (model.phase === "failed") return h.section.class("study").children(error)
    if (model.phase === "done") {
      return h.section.class("study done").children(
        h.h1("All done"),
        h.p.class("muted").children(
          model.reviewed === 0 ? "Nothing is due right now." : `${model.reviewed} reviews this session.`
        ),
        error,
        h.div.class("actions").children(
          h.a.class("button").attr("href", AppRoute.Home.href()).children("Back to decks"),
          model.history.length > 0 &&
            h.button.class("ghost").on("click", StudyMessage.PressedUndo()).children("Undo last (u)")
        )
      )
    }
    const current = model.queue[0]!
    const faces = rendered(current.card, current.ordinal)
    const isCloze = current.card.content._tag === "Cloze"
    const fresh = current.memory === null
    const prose = (html: string, className: string) =>
      h.div.key(htmlKey(html)).class("prose", className).onMount(InjectHtml({ html }))
    return h.section.class("study").children(
      h.header.class("study-bar").children(
        h.span.class("deck").children(current.card.deck === deckLabel ? deckLabel : `${deckLabel} · ${current.card.deck}`),
        h.span.class("muted").children(
          `${model.queue.length} left · ${model.reviewed} done${fresh ? " · new" : ""}`
        )
      ),
      h.article.class("card", model.revealed && "revealed").on("click", StudyMessage.PressedReveal()).children(
        isCloze && model.revealed
          ? prose(faces.back, "face")
          : prose(faces.front, "face"),
        !isCloze && model.revealed && h.hr,
        !isCloze && model.revealed && prose(faces.back, "face"),
        model.revealed && faces.notes !== "" && prose(faces.notes, "notes")
      ),
      error,
      h.footer.class("controls").children(
        model.revealed
          ? h.div.class("grades").children(
            gradeCommands(model).map((command, index) =>
              h.button.key(command.id).class("grade", command.id)
                .on("click", command.message)
                .children(
                  h.span.class("label").children(gradeLabels[grades[index]!]),
                  h.span.class("interval").children(command.interval),
                  h.kbd(String(grades[index]))
                )
            )
          )
          : h.button.class("reveal").on("click", StudyMessage.PressedReveal()).children(
            "Reveal ",
            h.kbd("space")
          ),
        h.div.class("secondary").children(
          h.button.class("ghost").disabled(model.history.length === 0).on("click", StudyMessage.PressedUndo())
            .children("Undo ", h.kbd("u")),
          h.button.class("ghost").on("click", StudyMessage.PressedEnd()).children("End ", h.kbd("esc"))
        )
      )
    )
  }
})

export const Study = StudyNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(LoadDue.layer, GradeCard.layer, UndoReview.layer).pipe(Layer.provide(Palace.layer))
  )
)
