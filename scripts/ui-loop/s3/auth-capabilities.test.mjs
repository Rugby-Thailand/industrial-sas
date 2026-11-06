import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { matchesOwnedTicketRemoval } from "./auth-capabilities.mjs";
import { createCompatibilityDocuments } from "./document-budget.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const base = "http://localhost:3173",
  origin = "https://fake.clerk.accounts.dev";
const initial =
  base +
  "/th/sign-in?__clerk_ticket=FAKE_TICKET&redirect_url=%2Fth%2Ffinished-goods&__clerk_status=sign_in";
const current = initial.replace("__clerk_ticket=FAKE_TICKET&", "");
const sdkQuery = "__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0";
const cache = (url = initial) => ({
  url,
  method: "POST",
  body: "[]",
  headers: {
    "next-action": "FAKE_ACTION",
    accept: "text/x-component",
    "content-type": "text/plain;charset=UTF-8",
    origin: base,
    "next-router-state-tree": encodeURIComponent(JSON.stringify(["", {}])),
  },
});
const token = (
  body = "organization_id=FAKE_ORG&tab_state=focused&token=FAKE_JWT",
) => ({
  url: origin + "/v1/client/sessions/sess_owned/tokens?" + sdkQuery,
  method: "POST",
  body,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
test("ticket-removal capability accepts exact initial raw URL and only the single owned ticket removed from current", () => {
  assert.equal(
    matchesOwnedTicketRemoval(initial, initial, current, "FAKE_TICKET"),
    true,
  );
  assert.equal(
    matchesOwnedTicketRemoval(
      initial,
      initial,
      current.replaceAll("%2F", "%2f"),
      "FAKE_TICKET",
    ),
    true,
  );
  for (const [request, start, now, ticket] of [
    [initial, initial, current, "FOREIGN"],
    [initial, initial, current, undefined],
    [initial + "&extra=1", initial, current, "FAKE_TICKET"],
    [initial, initial, current + "&extra=1", "FAKE_TICKET"],
    [initial, initial, current.replace("sign_in", "changed"), "FAKE_TICKET"],
    [
      initial,
      initial,
      current.replace("&__clerk_status=sign_in", ""),
      "FAKE_TICKET",
    ],
    [
      initial,
      initial,
      current + "&redirect_url=%2Fth%2Ffinished-goods",
      "FAKE_TICKET",
    ],
    [
      initial + "&__clerk_ticket=FAKE_TICKET",
      initial + "&__clerk_ticket=FAKE_TICKET",
      current,
      "FAKE_TICKET",
    ],
    [initial, initial, current + "&__clerk_ticket=FAKE_TICKET", "FAKE_TICKET"],
    [
      initial,
      initial,
      current.replace("localhost", "127.0.0.1"),
      "FAKE_TICKET",
    ],
    [
      initial,
      initial,
      current.replace("sign-in", "finished-goods"),
      "FAKE_TICKET",
    ],
    [initial, initial, current + "#x", "FAKE_TICKET"],
    [
      initial,
      initial,
      current.replace("http://", "http://fake@"),
      "FAKE_TICKET",
    ],
    [initial.replace("%2F", "%2f"), initial, current, "FAKE_TICKET"],
  ])
    assert.equal(matchesOwnedTicketRemoval(request, start, now, ticket), false);
});
async function fixture({
  initialUrl = initial,
  currentUrl = current,
  beforeFinal,
} = {}) {
  const accounting = createAccounting();
  const auth = {
    origin,
    sessionId: "sess_owned",
    durableSessionId: "sess_owned",
    orgId: "FAKE_ORG",
    ticket: "FAKE_TICKET",
    cacheAction: { matches: (id) => id === "FAKE_ACTION" },
  };
  const docs = createCompatibilityDocuments(base, accounting);
  const owned = {
    id: "sess_owned",
    lastActiveOrganizationId: "FAKE_ORG",
    lastActiveToken: { getRawString: () => "FAKE_JWT" },
  };
  const sandbox = vm.createContext({
    location: { href: initialUrl },
    document: { hasFocus: () => true, visibilityState: "visible" },
    Clerk: {
      session: null,
      client: { sessions: [owned] },
      __internal_environment: { authConfig: { sessionMinter: true } },
    },
    __s3DocumentToken: "11111111-1111-1111-1111-111111111111",
    __s3DocumentReady: Promise.resolve(true),
  });
  let identities = 0,
    sdkReads = 0,
    handler,
    admit,
    sends = 0,
    fulfills = 0;
  const events = [];
  const frame = {
    url: () => sandbox.location.href,
    evaluate: async (fn, args) => {
      if (fn.name === "observeOwnedSdk") sdkReads++;
      if (fn.toString().includes("__s3DocumentReady")) {
        identities++;
        if (identities === 2) {
          await Promise.resolve();
          beforeFinal?.({ sandbox, auth, accounting, owned });
        }
      }
      sandbox.__args = args;
      return vm.runInContext("(" + fn.toString() + ")(__args)", sandbox);
    },
  };
  const page = { mainFrame: () => frame, isClosed: () => false };
  docs.own(page);
  await installContextFence(
    {
      exposeBinding: async (_, fn) => {
        admit = fn;
      },
      addInitScript: async (fn) => {
        if (fn.name === "installSdkBindingObserver")
          vm.runInContext("(" + fn.toString() + ")()", sandbox);
      },
      route: async (_, fn) => {
        handler = fn;
      },
      routeWebSocket: async () => {},
    },
    {
      base,
      auth,
      accounting,
      documents: docs,
      nextSocketId: () => 1,
      diagnostic: (event) => events.push(event),
    },
  );
  admit({ page, frame }, sandbox.__s3DocumentToken, {
    origin: base,
    pathname: "/th/sign-in",
  });
  sandbox.location.href = currentUrl;
  return {
    auth,
    accounting,
    sandbox,
    owned,
    events,
    docs,
    counts: () => ({ sends, fulfills, sdkReads }),
    run: async (data) =>
      handler({
        request: () => ({
          url: () => data.url,
          method: () => data.method,
          postData: () => data.body,
          headers: () => data.headers,
          frame: () => frame,
        }),
        fetch: async (options) => {
          sends++;
          assert.equal(options.maxRedirects, 0);
          return {
            status: () => 200,
            headers: () => ({ "content-type": "text/x-component" }),
            body: async () => Buffer.from("fake"),
            json: async () => ({}),
          };
        },
        fulfill: async () => {
          fulfills++;
        },
        abort: async () => {},
      }),
  };
}
test("installed exact initial-ticket cache delivery retains max-one cap and zero business writes", async () => {
  const f = await fixture();
  await f.run(cache());
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().fulfills, 1);
  assert.equal(f.accounting.state.deliveries.length, 0);
  await f.run(cache());
  assert.equal(f.counts().sends, 1);
  assert.equal(f.accounting.state.refusals.length, 1);
});
test("installed initial-ticket negatives refuse changed/extra/duplicate query and foreign private ticket", async () => {
  for (const change of [
    "changed",
    "extra",
    "duplicate",
    "missing",
    "foreign-ticket",
  ]) {
    const f = await fixture();
    if (change === "changed")
      f.sandbox.location.href = current.replace("sign_in", "other");
    if (change === "extra") f.sandbox.location.href = current + "&extra=1";
    if (change === "duplicate")
      f.sandbox.location.href =
        current + "&redirect_url=%2Fth%2Ffinished-goods";
    if (change === "missing")
      f.sandbox.location.href = current.replace("&__clerk_status=sign_in", "");
    if (change === "foreign-ticket") f.auth.ticket = "FOREIGN";
    await f.run(cache());
    assert.equal(f.counts().sends, 0, change);
  }
});
test("installed cache capability rejects duplicate initial tickets and a request not raw-equal to admission", async () => {
  const duplicated = initial + "&__clerk_ticket=FAKE_TICKET";
  const duplicate = await fixture({ initialUrl: duplicated });
  await duplicate.run(cache(duplicated));
  assert.equal(duplicate.counts().sends, 0);
  const reordered = await fixture();
  await reordered.run(cache(initial.replace("%2F", "%2f")));
  assert.equal(reordered.counts().sends, 0);
});
test("cache final-send revalidation rejects stale/replaced document and changed owned ticket", async () => {
  for (const reason of [
    "url",
    "document",
    "ticket",
    "refusal",
    "uncertainty",
    "closing",
  ]) {
    const f = await fixture({
      beforeFinal: ({ sandbox, auth, accounting }) => {
        if (reason === "url") sandbox.location.href = current + "&extra=1";
        if (reason === "document") sandbox.__s3DocumentToken = "replacement";
        if (reason === "ticket") auth.ticket = "OTHER";
        if (reason === "refusal") accounting.refuse("prior");
        if (reason === "uncertainty") accounting.uncertain("prior");
        if (reason === "closing") auth.closing = true;
      },
    });
    await f.run(cache());
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("installed unique durable owned SDK token works before active pointer publication and rechecks before send", async () => {
  const f = await fixture();
  await f.run(token());
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().fulfills, 1);
  assert.equal(f.counts().sdkReads, 2);
  assert.equal(f.accounting.state.refusals.length, 0);
  assert.equal(f.accounting.state.deliveries.length, 0);
});
test("installed SDK token permission denies foreign/duplicate/absent session, mismatch/empty token, config false and unpersisted identity", async () => {
  for (const reason of [
    "foreign",
    "duplicate",
    "absent",
    "mismatch",
    "empty",
    "config",
    "durable",
    "org",
    "tab",
    "force_origin",
    "debug",
    "expired_token",
  ]) {
    const f = await fixture();
    let data = token();
    if (reason === "foreign") f.owned.id = "sess_foreign";
    if (reason === "duplicate") f.sandbox.Clerk.client.sessions.push(f.owned);
    if (reason === "absent") f.sandbox.Clerk.client.sessions = [];
    if (reason === "mismatch")
      f.owned.lastActiveToken.getRawString = () => "OTHER";
    if (reason === "empty")
      data = token("organization_id=FAKE_ORG&tab_state=focused&token=");
    if (reason === "config")
      f.sandbox.Clerk.__internal_environment.authConfig.sessionMinter = false;
    if (reason === "durable") delete f.auth.durableSessionId;
    if (reason === "org") f.owned.lastActiveOrganizationId = "OTHER";
    if (reason === "tab") f.sandbox.document.hasFocus = () => false;
    if (["force_origin", "debug", "expired_token"].includes(reason))
      data = token(data.body + "&" + reason + "=fake");
    await f.run(data);
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("installed SDK final-send proof rejects token/org/config/tab/document/SDK-binding changes after await", async () => {
  for (const reason of [
    "token",
    "org",
    "auth-org",
    "config",
    "tab",
    "document",
    "session-id",
    "duplicate",
    "clerk-binding",
    "client-binding",
    "session-binding",
    "token-binding",
    "config-binding",
    "collection-binding",
    "durable",
    "refusal",
  ]) {
    const f = await fixture({
      beforeFinal: ({ sandbox, auth, accounting, owned }) => {
        if (reason === "token")
          owned.lastActiveToken.getRawString = () => "OTHER";
        if (reason === "org") owned.lastActiveOrganizationId = "OTHER";
        if (reason === "auth-org") auth.orgId = "OTHER";
        if (reason === "config")
          sandbox.Clerk.__internal_environment.authConfig.sessionMinter = false;
        if (reason === "tab") sandbox.document.hasFocus = () => false;
        if (reason === "document") sandbox.__s3DocumentToken = "replacement";
        if (reason === "session-id") owned.id = "sess_foreign";
        if (reason === "duplicate") sandbox.Clerk.client.sessions.push(owned);
        if (reason === "clerk-binding") sandbox.Clerk = { ...sandbox.Clerk };
        if (reason === "client-binding")
          sandbox.Clerk.client = { ...sandbox.Clerk.client };
        if (reason === "session-binding")
          sandbox.Clerk.client.sessions = [{ ...owned }];
        if (reason === "token-binding")
          owned.lastActiveToken = { getRawString: () => "FAKE_JWT" };
        if (reason === "config-binding")
          sandbox.Clerk.__internal_environment.authConfig = {
            sessionMinter: true,
          };
        if (reason === "collection-binding")
          sandbox.Clerk.client.sessions = [owned];
        if (reason === "durable") auth.durableSessionId = "sess_other";
        if (reason === "refusal") accounting.refuse("prior");
      },
    });
    await f.run(token());
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("no-token path retains existing behavior without sessionMinter or durable token capability", async () => {
  const f = await fixture();
  delete f.auth.durableSessionId;
  f.sandbox.Clerk.__internal_environment.authConfig.sessionMinter = false;
  await f.run(token("organization_id=FAKE_ORG&tab_state=focused"));
  assert.equal(f.counts().sends, 1);
});
