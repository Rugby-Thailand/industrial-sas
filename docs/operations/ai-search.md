# AI Search request path

AI Search uses the Next.js `POST /api/ai/search` route handler, with a small
`fetch` client and validated request/response contracts in `src/lib/ai`.
The browser obtains cached Clerk session/Convex tokens for its active
organization. Clerk middleware authenticates the session bearer token; the route
verifies the Convex JWT's signature, time validity, audience, issuer, origin,
user and organization before forwarding it. Cookie-only clients retain the
existing server-token path. Convex owns tenant authorization, durable quotas,
grounding and OpenRouter credentials. `Server-Timing` reports route
authentication and Convex-call durations; it excludes Clerk proxy time. The SDK
caches signing keys; optional `CLERK_JWT_KEY` accepts the Clerk PEM public key to
avoid the initial JWKS request. Maintain that configuration when Clerk rotates
its signing key.
