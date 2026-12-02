import type { R2 } from "@alchemy.run/cloudflare"
import { MediaError, type MediaRef } from "@palace/api"
import { Effect, Result } from "effect"
import { Digest } from "effect/crypto"
import { Base64 } from "effect/encoding"
import { HttpClient, HttpServerResponse } from "effect/http"

type Bucket = R2.ReadWriteBucketClient

const extensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg"
}

const contentTypes = Object.fromEntries(Object.entries(extensions).map(([type, ext]) => [ext, type]))

const maxBytes = 10 * 1024 * 1024

export const makeMedia = Effect.gen(function*() {
  const digest = yield* Digest.Digest
  const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk)

  const ownerPrefix = (owner: string) =>
    Effect.map(digest.digestHex(Digest.sha256, new TextEncoder().encode(owner.toLowerCase())), (hex) => hex.slice(0, 16))

  const fromUrl = (url: string) =>
    Effect.gen(function*() {
      if (!/^https?:\/\//.test(url)) return yield* new MediaError({ message: "Only http(s) URLs can be fetched" })
      const response = yield* http.get(url).pipe(
        Effect.mapError((error) => new MediaError({ message: `Fetching ${url} failed: ${error.message}` }))
      )
      const bytes = yield* response.arrayBuffer.pipe(
        Effect.mapError((error) => new MediaError({ message: `Reading ${url} failed: ${error.message}` }))
      )
      return { bytes: new Uint8Array(bytes), contentType: response.headers["content-type"] }
    })

  const store = (bucket: Bucket, owner: string, input: { base64?: string; url?: string; contentType?: string }) =>
    Effect.gen(function*() {
      const source = input.url !== undefined
        ? yield* fromUrl(input.url)
        : input.base64 !== undefined
        ? {
          bytes: yield* Result.match(Base64.decode(input.base64.replace(/^data:[^,]*,/, "").trim()), {
            onFailure: () => Effect.fail(new MediaError({ message: "base64 did not decode" })),
            onSuccess: Effect.succeed
          }),
          contentType: undefined
        }
        : yield* new MediaError({ message: "Pass either base64 or url" })
      const contentType = (input.contentType ?? source.contentType ?? "").split(";")[0]!.trim().toLowerCase()
      const ext = extensions[contentType]
      if (ext === undefined) {
        return yield* new MediaError({ message: `Unsupported image type "${contentType}". Use ${Object.keys(extensions).join(", ")}` })
      }
      if (source.bytes.byteLength > maxBytes) return yield* new MediaError({ message: "Images are limited to 10 MB" })
      const hash = yield* digest.digestHex(Digest.sha256, source.bytes)
      const file = `${hash.slice(0, 32)}.${ext}`
      const prefix = yield* ownerPrefix(owner)
      yield* bucket.put(`${prefix}/${file}`, source.bytes, { httpMetadata: { contentType } }).pipe(
        Effect.mapError(() => new MediaError({ message: "Storing the image failed" }))
      )
      return {
        ref: `media:${file}`,
        markdown: `![](media:${file})`,
        bytes: source.bytes.byteLength,
        key: file,
        contentType
      } satisfies MediaRef & { key: string; contentType: string }
    })

  // SVGs can carry scripts, so media never runs in the app's origin.
  const serve = (bucket: Bucket, owner: string, file: string) =>
    Effect.gen(function*() {
      const ext = file.split(".").pop() ?? ""
      if (!/^[0-9a-f]{32}\.[a-z]+$/.test(file) || contentTypes[ext] === undefined) {
        return HttpServerResponse.empty({ status: 404 })
      }
      const object = yield* bucket.get(`${yield* ownerPrefix(owner)}/${file}`).pipe(Effect.orElseSucceed(() => null))
      if (object === null) return HttpServerResponse.empty({ status: 404 })
      const body = yield* object.arrayBuffer().pipe(Effect.orDie)
      return HttpServerResponse.uint8Array(new Uint8Array(body), {
        contentType: contentTypes[ext]!,
        headers: {
          "cache-control": "private, max-age=31536000, immutable",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          "x-content-type-options": "nosniff"
        }
      })
    })

  return { store, serve }
})
