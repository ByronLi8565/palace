import * as Cloudflare from "@alchemy.run/cloudflare"
import { PalaceApi } from "@palace/api"
import { clozeOrdinals } from "@palace/core"
import { lintCard } from "@palace/render"
import { Config, Effect, Layer, Option, Path, Schema } from "effect"
import { McpProtocol, McpServer } from "effect/ai"
import { Digest } from "effect/crypto"
import { Etag, FetchHttpClient, HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { makeAccessJwt } from "./AccessJwt.ts"
import { CurrentUser } from "./CurrentUser.ts"
import { LibraryObject, LibraryObjectLive } from "./LibraryObject.ts"
import { makeMedia } from "./Media.ts"
import { instructions, PalaceTools } from "./Tools.ts"

export const MediaBucket = Cloudflare.R2.Bucket("Media")

const HttpPlatformStub = Layer.succeed(HttpPlatform.HttpPlatform, {
  platform: "web",
  compression: {
    algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
    compressResponse: (response) => Effect.succeed(response)
  },
  fileResponse: () => Effect.die("HttpPlatform.fileResponse not supported"),
  fileWebResponse: () => Effect.die("HttpPlatform.fileWebResponse not supported")
})

// Props are evaluated at runtime too, so every Config read here must also be read in the body to be bound.
export default Cloudflare.Worker(
  "Palace",
  Effect.gen(function*() {
    const owner = yield* Config.String("PALACE_OWNER_EMAIL")
    const domain = yield* Config.String("PALACE_DOMAIN")
    return {
      main: import.meta.url,
      domain,
      observability: { enabled: true },
      assets: {
        directory: "apps/web/dist",
        notFoundHandling: "single-page-application" as const,
        runWorkerFirst: ["/api/*", "/mcp", "/media/*"]
      },
      access: {
        name: "Palace",
        sessionDuration: "720h",
        policies: [
          { name: "Owner", decision: "allow" as const, include: [{ email: owner }] },
          { name: "Agents", decision: "non_identity" as const, include: ["anyValidServiceToken" as const] }
        ]
      },
      dev: { access: { identity: { email: owner } } }
    }
  }),
  Effect.gen(function*() {
    const libraries = yield* LibraryObject
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(MediaBucket)
    const owner = (yield* Config.String("PALACE_OWNER_EMAIL")).toLowerCase()
    const domain = yield* Config.String("PALACE_DOMAIN")
    const verifyJwt = makeAccessJwt(
      yield* Config.String("PALACE_ACCESS_TEAM"),
      yield* Config.String("PALACE_ACCESS_AUD")
    )
    const media = yield* makeMedia.pipe(Effect.provide([Digest.layerWebCrypto, FetchHttpClient.layer]))

    const library = Effect.map(CurrentUser, ({ email }) => libraries.getByName(email))

    // Service-token requests carry no email; only the owner's agents hold one.
    // workerd leaves ctx.access unset on deployed custom domains, so the Access JWT is verified directly there.
    const resolveUser = Effect.gen(function*() {
      const access = yield* Cloudflare.Access.Context
      if (access !== undefined) {
        const identity = yield* access.getIdentity().pipe(Effect.orElseSucceed(() => undefined))
        return { email: identity?.email?.toLowerCase() ?? owner }
      }
      const request = yield* HttpServerRequest.HttpServerRequest
      const token = request.headers["cf-access-jwt-assertion"]
      if (token === undefined) return null
      const claims = yield* verifyJwt(token)
      if (Option.isNone(claims)) return null
      return { email: claims.value.email?.toLowerCase() ?? owner }
    })

    const uploadImage = (input: { base64?: string; url?: string; contentType?: string }) =>
      Effect.gen(function*() {
        const { email } = yield* CurrentUser
        const stored = yield* media.store(bucket, email, input)
        yield* (yield* library).recordMedia({ key: stored.key, contentType: stored.contentType, bytes: stored.bytes })
        return { ref: stored.ref, markdown: stored.markdown, bytes: stored.bytes }
      })

    const CardsLive = HttpApiBuilder.group(PalaceApi, "cards", (handlers) =>
      handlers
        .handle("decks", () => Effect.flatMap(library, (l) => l.decks()))
        .handle("list", ({ query }) => Effect.flatMap(library, (l) => l.listCards(query)))
        .handle("get", ({ params }) => Effect.flatMap(library, (l) => l.getCard({ id: params.id })))
        .handle("create", ({ payload }) => Effect.flatMap(library, (l) => l.createCards(payload)))
        .handle("update", ({ params, payload }) =>
          Effect.flatMap(library, (l) => l.updateCard({ id: params.id, patch: payload })))
        .handle("remove", ({ params }) => Effect.flatMap(library, (l) => l.removeCard({ id: params.id })))
        .handle("exportDeck", ({ params }) => Effect.flatMap(library, (l) => l.exportDeck({ deck: params.deck })))
        .handle("importDeck", ({ payload }) => Effect.flatMap(library, (l) => l.importDeck(payload))))

    const ReviewLive = HttpApiBuilder.group(PalaceApi, "review", (handlers) =>
      handlers
        .handle("due", ({ query }) => Effect.flatMap(library, (l) => l.due(query)))
        .handle("grade", ({ payload }) => Effect.flatMap(library, (l) => l.grade(payload)))
        .handle("undo", ({ params }) => Effect.flatMap(library, (l) => l.undo({ id: params.id })))
        .handle("stats", ({ query }) => Effect.flatMap(library, (l) => l.stats(query)))
        .handle("trouble", ({ query }) => Effect.flatMap(library, (l) => l.trouble(query))))

    const MediaLive = HttpApiBuilder.group(PalaceApi, "media", (handlers) =>
      handlers.handle("upload", ({ payload }) => uploadImage(payload)))

    const ToolsLive = PalaceTools.toLayer({
      list_decks: () => Effect.flatMap(library, (l) => l.decks()),
      search_cards: ({ query, ...rest }) =>
        Effect.flatMap(library, (l) => l.listCards({ ...rest, ...(query === undefined ? {} : { q: query }) })),
      get_card: ({ id }) => Effect.flatMap(library, (l) => l.getCard({ id })),
      check_cards: ({ cards }) =>
        Effect.succeed(cards.map((card) => ({
          ordinals: card.content._tag === "Basic" ? [0] : clozeOrdinals(card.content.text),
          problems: lintCard({ content: card.content, notes: card.notes ?? "" })
        }))),
      create_cards: ({ cards }) => Effect.flatMap(library, (l) => l.createCards({ cards })),
      update_card: ({ id, ...patch }) => Effect.flatMap(library, (l) => l.updateCard({ id, patch })),
      delete_card: ({ id }) => Effect.as(Effect.flatMap(library, (l) => l.removeCard({ id })), { deleted: id }),
      import_markdown: ({ markdown, deck, dry_run }) =>
        Effect.flatMap(library, (l) =>
          l.importDeck({
            markdown,
            ...(deck === undefined ? {} : { deck }),
            ...(dry_run === undefined ? {} : { dryRun: dry_run })
          })),
      export_deck: ({ deck }) =>
        Effect.map(Effect.flatMap(library, (l) => l.exportDeck({ deck })), (markdown) => ({ markdown })),
      review_stats: (query) => Effect.flatMap(library, (l) => l.stats(query)),
      trouble_cards: (query) => Effect.flatMap(library, (l) => l.trouble(query)),
      upload_image: ({ content_type, ...rest }) =>
        uploadImage({ ...rest, ...(content_type === undefined ? {} : { contentType: content_type }) })
    })

    const McpLive = McpServer.layerHttpRequestScoped({
      name: "palace",
      version: "0.1.0",
      instructions,
      path: "/mcp",
      protocols: [McpProtocol.v2026_07_28],
      allowedOrigins: [`https://${domain}`],
      registrations: McpServer.toolkit(PalaceTools).pipe(Layer.provide(ToolsLive))
    })

    const MediaRoute = HttpRouter.add(
      "GET",
      "/media/:file",
      Effect.gen(function*() {
        const { file } = yield* HttpRouter.schemaPathParams(Schema.Struct({ file: Schema.String }))
        const { email } = yield* CurrentUser
        return yield* media.serve(bucket, email, file)
      }).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 404 }))))
    )

    const App = Layer.mergeAll(
      HttpApiBuilder.layer(PalaceApi, { openapiPath: "/api/openapi.json" }).pipe(
        Layer.provide([CardsLive, ReviewLive, MediaLive])
      ),
      McpLive,
      MediaRoute
    ).pipe(Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]))

    const handler = yield* HttpRouter.toHttpEffect(App).pipe(Effect.orDie)

    return {
      fetch: Effect.gen(function*() {
        const user = yield* resolveUser
        if (user === null) return HttpServerResponse.text("Cloudflare Access is required", { status: 401 })
        return yield* handler.pipe(Effect.provideService(CurrentUser, user))
      })
    }
  }).pipe(Effect.provide([LibraryObjectLive, Cloudflare.R2.ReadWriteBucketBinding]))
)
