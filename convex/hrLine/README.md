# HR LINE connector (backend)

One **HR LINE Official Account per organization**. Every employee uses the same OA. LINE only starts work. The web app shows the data after it checks the signed-in session again. Plan: `docs/research/hr-ai-chat-2026-11-28/final-redesign-plan.md` §§7–9 and `line-hr-authorization-and-cards.md`.

## Web URL contract

The origin comes from the `HR_LINE_APP_ORIGIN` env var: an `https://` origin with no path, for example `https://app.example.com`. If it is missing or invalid, the worker sends nothing and the work ends as `failed`. The locale is the organization's `settings.locale` when it is `th` or `en`, and `th` otherwise.

| Card button                      | URL                           | Page calls                                                              |
| -------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| **เชื่อมบัญชี** (unbound sender) | `/{locale}/hr/line?link=<id>` | `api.hrLine.self.context({ link })`, then `api.hrLine.self.confirmLink` |
| Every other button               | `/{locale}/hr/line?ref=<id>`  | `api.hrLine.self.resolveHandoff({ ref })`                               |

`<id>` is a random 128-bit base64url value (22 characters). The server stores only its SHA-256 hash. The URL never carries an org, user, employee, record, type, or date. The page must ignore any other query parameters or hash, and it must require sign-in. When sign-in returns to the page, it should land on the same path and query.

## Public Convex functions

Each function returns the usual `TenantFunctionOutcome` (`{ ok, requestId, value }` or an authorization denial). Self functions need `hr.self.access` in the **active** organization of the session. Admin functions need `hr.admin.manage`.

### `api.hrLine.self.context({ link?: string })` (query)

```ts
{
  available: boolean;        // the org has an active, enabled HR OA
  status: "none" | "linking" | "linked" | "failed"; // for "LINE ของฉัน"
  basicId?: string;          // OA basic id (for line.me/R/oaMessage/{basicId}), when available
  link?:                     // only when `link` was passed
    | { ok: true; employeeName: string; organizationName: string; replacesOther: boolean; replacementRef?: string }
    | { ok: false };         // neutral page; no reason given
}
```

### `api.hrLine.self.confirmLink({ link: string, replace: boolean, replacementRef?: string })` (mutation)

```ts
| { ok: true; redirectUrl: string }  // https://access.line.me/dialog/bot/accountLink?linkToken=…&nonce=…
| { ok: false; code: "LINK_UNAVAILABLE" | "REPLACE_REQUIRED" | "REPLACEMENT_CHANGED" }
```

`REPLACE_REQUIRED` means this employee is already linked to another LINE account. Ask **ใช้ LINE นี้แทน**, then send `replace: true` and the opaque `replacementRef` from that preview. A changed or removed binding returns `REPLACEMENT_CHANGED`; use a fresh preview and consent. If it changes before LINE calls back, nothing is linked. Release the pending-write guard before navigating to the validated LINE redirect. The binding is written only when LINE's signed `accountLink` webhook arrives and passes every check again. The page should then show `context().status`.

### `api.hrLine.self.resolveHandoff({ ref: string })` (mutation, no writes)

```ts
| { ok: true; handoffId: string; target: Target; path: string; fixedType?: "PERSONAL" }
| { ok: false }                      // one neutral page for every failure
type Target = "LEAVE" | "PERSONAL_LEAVE" | "CORRECTION" | "REQUESTS" | "TASKS" | "TODAY";
```

`path` has no locale. The page prefixes its own locale and uses `router.replace`.

| target           | path                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| `LEAVE`          | `/hr/leave?new=1`                                                                                    |
| `PERSONAL_LEAVE` | `/hr/leave?new=1` plus `fixedType: "PERSONAL"`. The web creates the grant (§6.2a) and appends `&g=`. |
| `CORRECTION`     | `/hr/time`                                                                                           |
| `REQUESTS`       | `/hr/requests?tab=leave`                                                                             |
| `TASKS`          | `/hr/tasks`                                                                                          |
| `TODAY`          | `/hr/today`                                                                                          |

`handoffId` keys the LINE return marker (`hr-line-return:…`). Each call checks all of these again: the ref has not expired (24 h), the session user is the user the ref was issued for, the active org owns it, the connection is active and enabled at the same revision, the binding is active at the same generation, the employee is `ACTIVE`, employed today, and still linked to the same user, and the actor holds `hr.self.access`.

### `api.hrLine.self.unlink({})` (mutation)

Returns `{ unlinked: boolean }`. It revokes the caller's active bindings and bumps the employee's fence. Every ref, queued reply, and pending link attempt issued before that stops working.

### Admin (`hr.admin.manage`)

- `api.hrLine.admin.status({})` (query) returns `{ connection: null | { name, basicId, state: "active" | "disconnected", enabled, webhookPath, identityVerifiedAt } }`.
- `api.hrLine.transport.connect({ channelSecret, accessToken })` (action) verifies the bot through `GET /v2/bot/info` before any claim. It throws `ConvexError({ code })` with one of `LINE_CREDENTIALS_INVALID`, `LINE_STORAGE_UNAVAILABLE`, `LINE_PROVIDER_UNAVAILABLE`, `LINE_BOT_VERIFICATION_FAILED`, `LINE_OA_IN_USE` (**OA นี้ใช้กับระบบอื่นอยู่**), `HR_LINE_ALREADY_CONNECTED`, or `LINE_CONNECTION_UNAVAILABLE`.
- `api.hrLine.admin.setEnabled({ enabled })`, `api.hrLine.admin.disconnect({})` (**ตัดการเชื่อม**: `revision + 1`, credentials cleared, claim kept), and the action `api.hrLine.transport.remove({})` (**ลบ OA**: deletes the route and connection and releases the claim). Each returns `{ changed: boolean }`. A new connection starts with `enabled: false` until an admin turns it on.

The webhook URL that admins paste into the LINE console is `{CONVEX_SITE_URL}/webhooks/hr-line/<webhookKey>`. It is shown as `webhookPath`.

## LINE behaviour

- Only signed, one-on-one events (`source.type === "user"`) are handled. Group and room events, standby events, and redeliveries are dropped. Dedupe uses `(connectionId, webhookEventId)` and runs in the same transaction as the event's effect.
- The rich menu and buttons send postbacks with fixed data: `hr:LEAVE`, `hr:PERSONAL_LEAVE`, `hr:CORRECTION`, `hr:REQUESTS`, `hr:TASKS`, `hr:MENU`. The LINE adapter uses the shared assistant classifier and keeps only an allowed category. Ambiguous or unsupported text gets the menu. Text never sets `PERSONAL_LEAVE`, and raw text is never stored or passed to a mutation.
- Every reply is a fixed Flex template from `cards.ts`. It carries no names, dates, statuses, or user text.
- Replies are queued in `hrLineWork`. Every attempt goes through `authorizeDispatch`, which checks live identity (lease, connection revision, flag, binding, employee, membership, and `hr.self.access`). The `fetch` happens right after it. There is no push (P1N).

When employment, the linked employee account, organization membership or the last effective self-service grant is revoked, the same transaction revokes the binding and advances the employee fence. Restored access requires linking again.

## Release configuration

- LINE uses the shared local classifier. The optional model handles ambiguous web requests.
- HR administrators use `hr.admin.manage` to configure the OA.
- Install the [rich-menu definition and image](../../docs/operations/hr-line/) on the pilot OA and verify the native LINE account link and Flex card rendering before activation.
