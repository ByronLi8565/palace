import { Effect, Layer } from "effect"
import { McpClient, McpProtocol } from "effect/ai"
import { FetchHttpClient } from "effect/http"

const base = process.argv[2] ?? "http://localhost:1337"
const deck = `e2e-${Date.now()}`
const headers: Record<string, string> = { "content-type": "application/json" }
if (process.env["CF_ACCESS_CLIENT_ID"] !== undefined) {
  headers["CF-Access-Client-Id"] = process.env["CF_ACCESS_CLIENT_ID"]
  headers["CF-Access-Client-Secret"] = process.env["CF_ACCESS_CLIENT_SECRET"] ?? ""
}

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  return { status: response.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text }
}

const check = (label: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : ` ${JSON.stringify(detail)}`}`)
  if (!ok) process.exitCode = 1
}

const markdown = [
  `<!-- deck: ${deck} -->`,
  "Q: State the fundamental theorem of calculus.\nA: $$\n\\int_a^b f(x)\\,dx = F(b) - F(a)\n$$",
  "C: The derivative of $e^{x}$ is {{c1::$e^{x}$}} and $\\int_0^1 {{c2::x^2}}\\,dx = {{c3::\\tfrac13}}$."
].join("\n\n")

const imported = await call("POST", "/api/decks/import", { markdown })
check("import", imported.status === 200 && imported.body.created?.length === 2, imported)

const due = await call("GET", `/api/review/due?deck=${deck}`)
check("due lists every prompt", due.status === 200 && due.body.length === 4, due)
const first = due.body[0]
const graded = await call("POST", "/api/review", { cardId: first.card.id, ordinal: first.ordinal, grade: 3, durationMs: 3200 })
check("grade", graded.status === 200 && graded.body.after.reps === 1, graded)
check("graded prompt leaves queue", (await call("GET", `/api/review/due?deck=${deck}`)).body.length === 3)
check("undo", (await call("POST", `/api/review/${graded.body.id}/undo`)).status === 204)
check("second undo is 404", (await call("POST", `/api/review/${graded.body.id}/undo`)).status === 404)
check("invalid card is 422", (await call("POST", "/api/cards", { cards: [{ deck, content: { _tag: "Cloze", text: "x" } }] })).status === 422)
check("export round-trips", String((await call("GET", `/api/decks/${deck}/export`)).body).includes("{{c2::x^2}}"))

const mcp = await Effect.gen(function*() {
  const client = yield* McpClient.McpClient
  const tools = yield* client.listTools()
  const tool = (name: string) => tools.find((t) => t.name === name)!
  const lint = yield* client.callTool({
    tool: tool("check_cards"),
    arguments: { cards: [{ content: { _tag: "Cloze", text: "Broken $\\frac{1$ and {{c1::x}}" } }] }
  })
  const created = yield* client.callTool({
    tool: tool("create_cards"),
    arguments: { cards: [{ deck, content: { _tag: "Basic", front: "$\\nabla \\cdot \\mathbf{B}$?", back: "$0$" } }] }
  })
  return { names: tools.map((t) => t.name), lint, created }
}).pipe(
  Effect.provide(
    McpClient.layerHttp({ name: "e2e", version: "0.0.0", protocol: McpProtocol.v2026_07_28, url: `${base}/mcp`, headers })
      .pipe(Layer.provide(FetchHttpClient.layer))
  ),
  Effect.runPromise
)
check("mcp tools", mcp.names.includes("create_cards") && mcp.names.includes("upload_image"), mcp.names)
check("mcp check_cards flags KaTeX error", JSON.stringify(mcp.lint).includes("frac"), mcp.lint)
check("mcp create_cards", JSON.stringify(mcp.created).includes(deck), mcp.created)

const cards = await call("GET", `/api/cards?deck=${deck}`)
await Promise.all(cards.body.map((card: { id: string }) => call("DELETE", `/api/cards/${card.id}`)))
check("cleanup", (await call("GET", `/api/cards?deck=${deck}`)).body.length === 0)
