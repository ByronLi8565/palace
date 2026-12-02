import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { describe, expect, it } from "vitest"
import { invocationFor, rankCommands, remember, shortcutRows, toSpecs, type UserCommand } from "../src/commands/Commands.ts"

const Message = UiSchema.TaggedEnum({ Revealed: {}, Graded: { grade: Schema.Number } })
type Message = typeof Message.Type

const commands: ReadonlyArray<UserCommand<Message>> = [
  { id: "reveal", title: "Reveal answer", category: "Study", bindings: [{ key: " " }, { key: "Enter" }], message: Message.Revealed() },
  { id: "good", title: "Grade Good", category: "Study", keywords: ["answer"], bindings: [{ key: "3" }], enabled: false, message: Message.Graded({ grade: 3 }) },
  { id: "easy", title: "Grade Easy", category: "Study", message: Message.Graded({ grade: 4 }) }
]

describe("commands", () => {
  it("reports only enabled commands, namespaced by scope", () => {
    expect(toSpecs("study", commands).map((c) => c.id)).toEqual(["study.reveal", "study.easy"])
  })

  it("derives keyboard rows from every binding of enabled commands", () => {
    expect(shortcutRows(commands).map((row) => row.key)).toEqual([" ", "Enter"])
  })

  it("ranks title prefixes first and uses history to break ties", () => {
    const specs = toSpecs("study", [...commands.slice(0, 1), ...commands.slice(2)])
    expect(rankCommands(specs, "grade", {})[0]?.title).toBe("Grade Easy")
    expect(rankCommands(specs, "zzz", {})).toEqual([])
    const history = remember({}, "study.easy", 1)
    expect(rankCommands(specs, "", history)[0]?.id).toBe("study.easy")
  })

  it("routes an invocation only to its own scope and decodes the message", () => {
    const route = invocationFor("study", Message)
    const invocation = { scope: "study", message: Message.Graded({ grade: 4 }), seq: 1 }
    expect(route({ invocation })).toEqual(Message.Graded({ grade: 4 }))
    expect(route({ invocation: { ...invocation, scope: "browse" } })).toBeUndefined()
    expect(route({ invocation: null })).toBeUndefined()
  })
})
