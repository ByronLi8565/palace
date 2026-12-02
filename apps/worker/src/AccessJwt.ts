import { Effect, Option } from "effect"
import { createRemoteJWKSet, jwtVerify } from "jose"

export interface AccessClaims {
  readonly email: string | undefined
  readonly serviceToken: boolean
}

export const makeAccessJwt = (team: string, audience: string) => {
  const issuer = `https://${team}.cloudflareaccess.com`
  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))
  return (token: string): Effect.Effect<Option.Option<AccessClaims>> =>
    Effect.tryPromise(() => jwtVerify(token, keys, { issuer, audience })).pipe(
      Effect.map(({ payload }) =>
        Option.some({
          email: typeof payload["email"] === "string" ? payload["email"] : undefined,
          serviceToken: typeof payload["common_name"] === "string"
        })
      ),
      Effect.orElseSucceed(() => Option.none())
    )
}
