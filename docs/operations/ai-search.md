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

## Who can use it

AI Search answers with planner (warehouse), customer and HR pages. A member
sees it, and `search/ai:interpret` accepts them, when they hold any entry
grant for those modules: `hr.self.access`, `masterData.warehouse.read` or
`masterData.customer.read` (`AI_SEARCH_PERMISSION_CODES` in
`convex/model/search/access.ts`). Members who can open none of its answers,
such as Purchasing-only or AI-usage-only members, are refused before any
quota is used or provider is called.

It began in HR, gated on `hr.self.access`. That was where it was built, not
a privacy or cost rule: the action reads no records and sends none to the
provider, and the per-actor quota (`hr.search.ai`, 20 per 10 minutes) and
the `AI_SEARCH` usage ledger apply to every member alike. Answers are still
resolved against the member's own grants (`src/lib/search/resolveIntent.ts`).
Without HR self-service an HR task opens nothing and runs no HR lookup, and
people and periods are only ever read through the protected HR queries.
