import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Stage } from "alchemy/Stage"
import * as Effect from "effect/Effect"
import Palace from "./apps/worker/src/Worker.ts"

export default Alchemy.Stack(
  "Palace",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function*() {
    const stage = yield* Stage
    const worker = yield* Palace
    if (stage !== "prod") return { url: worker.url }
    const agents = yield* Cloudflare.Access.ServiceToken("AgentToken", { name: "palace-agents", duration: "8760h" })
    return { url: worker.url, agentClientId: agents.clientId }
  })
)
