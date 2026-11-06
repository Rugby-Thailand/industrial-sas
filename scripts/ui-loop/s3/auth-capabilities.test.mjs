import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { authHttpPermission } from "./auth-http.mjs";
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
    setTimeout,
    clearTimeout,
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
    captureToken: (value) =>
      docs.capture(
        { frame: () => frame },
        {
          purpose: "tokens",
          sessionId: "sess_owned",
          orgId: "FAKE_ORG",
          suppliedToken: value,
        },
      ),
    diagnoseToken: (value) =>
      docs.diagnose(
        { frame: () => frame, url: () => token().url },
        {
          sessionId: "sess_owned",
          suppliedToken: value,
        },
      ),
    admitCatalogue: () => {
      sandbox.location.href = base + "/th/finished-goods";
      sandbox.__s3DocumentToken = "22222222-2222-2222-2222-222222222222";
      return admit({ page, frame }, sandbox.__s3DocumentToken, {
        origin: base,
        pathname: "/th/finished-goods",
      });
    },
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

const touch = (intent, body) => ({
  url: origin + "/v1/client/sessions/sess_owned/touch?" + sdkQuery,
  method: "POST",
  body:
    body ??
    "active_organization_id=FAKE_ORG" +
      (intent === undefined ? "" : "&intent=" + intent),
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
test("installed bound session touch accepts source-defined intents and absent intent once per document each", async () => {
  const f = await fixture();
  for (const intent of ["select_org", "select_session", "focus", undefined])
    await f.run(touch(intent));
  assert.equal(f.counts().sends, 4);
  assert.equal(f.accounting.state.deliveries.length, 0);
  assert.equal(
    f.events.filter(
      (e) => e.kind === "auth-http-delivery" && e.purpose === "session-touch",
    ).length,
    4,
  );
  await f.run(touch("focus"));
  assert.equal(f.counts().sends, 4);
});
test("installed touch rejects unknown empty duplicate intent and all unbound schemas", async () => {
  for (const reason of [
    "unknown",
    "empty",
    "duplicate",
    "other-org",
    "other-session",
    "ambiguous",
    "absent-session",
    "durable",
    "prior-refusal",
    "prior-uncertainty",
    "closing",
    "foreign-field",
    "legacy-unbound-org",
    "override",
    "wrong-endpoint",
    "wrong-method",
  ]) {
    const f = await fixture();
    let data = touch("focus");
    if (reason === "unknown") data = touch("SECRET_UNKNOWN");
    if (reason === "empty") data = touch("");
    if (reason === "duplicate") data.body += "&intent=focus";
    if (reason === "other-org")
      data.body = data.body.replace("FAKE_ORG", "FOREIGN_ORG");
    if (reason === "other-session")
      data.url = data.url.replace("sess_owned", "sess_foreign");
    if (reason === "ambiguous") f.sandbox.Clerk.client.sessions.push(f.owned);
    if (reason === "absent-session") f.sandbox.Clerk.client.sessions = [];
    if (reason === "durable") delete f.auth.durableSessionId;
    if (reason === "prior-refusal") f.accounting.refuse("prior");
    if (reason === "prior-uncertainty") f.accounting.uncertain("prior");
    if (reason === "closing") f.auth.closing = true;
    if (reason === "foreign-field") data.body += "&other=SECRET";
    if (reason === "legacy-unbound-org")
      data = touch(undefined, "organization_id=FAKE_ORG");
    if (reason === "override") data.headers["x-http-method-override"] = "GET";
    if (reason === "wrong-endpoint")
      data.url = data.url.replace("/touch?", "/remove?");
    if (reason === "wrong-method") data.method = "PATCH";
    await f.run(data);
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("touch final-send revalidation rejects changed SDK org/document/binding and sticky state after await", async () => {
  for (const reason of [
    "org",
    "auth-org",
    "url",
    "document",
    "collection",
    "durable",
    "refusal",
    "uncertainty",
    "closing",
  ]) {
    const f = await fixture({
      beforeFinal: ({ sandbox, auth, accounting, owned }) => {
        if (reason === "org") owned.lastActiveOrganizationId = "OTHER";
        if (reason === "auth-org") auth.orgId = "OTHER";
        if (reason === "url") sandbox.location.href = current + "&changed=1";
        if (reason === "document") sandbox.__s3DocumentToken = "replacement";
        if (reason === "collection")
          sandbox.Clerk.client.sessions = [{ ...owned }];
        if (reason === "durable") auth.durableSessionId = "sess_other";
        if (reason === "refusal") accounting.refuse("prior");
        if (reason === "uncertainty") accounting.uncertain("prior");
        if (reason === "closing") auth.closing = true;
      },
    });
    await f.run(touch("select_session"));
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("concurrent identical session touches have one delivery winner per admitted document intent", async () => {
  for (const intent of ["select_org", "select_session", "focus", undefined]) {
    const f = await fixture();
    await Promise.all([f.run(touch(intent)), f.run(touch(intent))]);
    assert.equal(f.counts().sends, 1, String(intent));
    assert.equal(f.accounting.state.authDeliveries.length, 1);
  }
});
test("touch proof does not require an active pointer, token object, or sessionMinter", async () => {
  const f = await fixture();
  delete f.owned.lastActiveToken;
  f.sandbox.Clerk.__internal_environment.authConfig.sessionMinter = false;
  await f.run(touch());
  assert.equal(f.counts().sends, 1);
});

test("session touch intent cap resets only on the second explicitly admitted catalogue document", async () => {
  const f = await fixture();
  await f.run(touch("focus"));
  assert.equal(f.admitCatalogue(), true);
  await f.run(touch("focus"));
  assert.equal(f.counts().sends, 2);
  await f.run(touch("focus"));
  assert.equal(f.counts().sends, 2);
  assert.equal(f.docs.summary().admitted, 2);
});

test("session-touch write capability is POST-only on the exact TEST origin and rejects URL override aliases", async () => {
  const { authHttpPermission } = await import("./auth-http.mjs");
  const auth = {
    origin,
    sessionId: "sess_owned",
    durableSessionId: "sess_owned",
    orgId: "FAKE_ORG",
    documentView: { available: () => true, matchesOwnedTouch: () => true },
  };
  for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"])
    assert.equal(
      authHttpPermission({ ...touch("focus"), method }, { auth }),
      "deny",
    );
  for (const url of [
    touch("focus").url.replace(
      "fake.clerk.accounts.dev",
      "foreign.clerk.accounts.dev",
    ),
    touch("focus").url + "&_method=POST",
    touch("focus").url + "&__method=POST",
    touch("focus").url + "#fragment",
    touch("focus").url.replace("https://", "https://fake@"),
  ])
    assert.equal(
      authHttpPermission({ ...touch("focus"), url }, { auth }),
      "deny",
    );
});

const refresh = () => {
  const data = token();
  data.url += "&debug=skip_cache";
  data.body += "&force_origin=true";
  return data;
};
test("installed owned SDK refresh accepts only paired exact force_origin/debug and retains normal behavior", async () => {
  for (const request of [token(), refresh()]) {
    const f = await fixture();
    await f.run(request);
    assert.equal(f.counts().sends, 1);
    assert.equal(f.accounting.state.refusals.length, 0);
    assert.equal(f.accounting.state.deliveries.length, 0);
    assert.equal(f.accounting.state.authDeliveries.length, 1);
  }
});
test("refresh rejects wrong values, unpaired/duplicate/unknown keys, foreign endpoint and absent token", async () => {
  const changes = [
    (d) => {
      d.body = d.body.replace("force_origin=true", "force_origin=false");
    },
    (d) => {
      d.body = d.body.replace("force_origin=true", "force_origin=True");
    },
    (d) => {
      d.body = d.body.replace("force_origin=true", "force_origin=1");
    },
    (d) => {
      d.body = d.body.replace("force_origin=true", "force_origin=");
    },
    (d) => {
      d.url = d.url.replace("debug=skip_cache", "debug=true");
    },
    (d) => {
      d.url = d.url.replace("debug=skip_cache", "debug=");
    },
    (d) => {
      d.url = d.url.replace("&debug=skip_cache", "");
    },
    (d) => {
      d.body = d.body.replace("&force_origin=true", "");
    },
    (d) => {
      d.body += "&force_origin=true";
    },
    (d) => {
      d.url += "&debug=skip_cache";
    },
    (d) => {
      d.body += "&unknown=fake";
    },
    (d) => {
      d.url += "&unknown=fake";
    },
    (d) => {
      d.body += "&debug=skip_cache";
    },
    (d) => {
      d.url += "&force_origin=true";
    },
    (d) => {
      d.body += "&expired_token=FAKE_JWT";
    },
    (d) => {
      d.body = d.body.replace("&token=FAKE_JWT", "");
    },
    (d) => {
      d.body = d.body.replace("token=FAKE_JWT", "token=");
    },
    (d) => {
      d.url = d.url.replace("/tokens?", "/tokens/convex?");
      d.body = "";
    },
    (d) => {
      d.url = d.url.replace("sess_owned", "sess_foreign");
    },
    (d) => {
      d.url = d.url.replace("fake.clerk", "other.clerk");
    },
    (d) => {
      d.body += "&_method=POST";
    },
    (d) => {
      d.headers["x-http-method-override"] = "POST";
    },
  ];
  for (const change of changes) {
    const f = await fixture();
    const d = refresh();
    change(d);
    await f.run(d);
    assert.equal(f.counts().sends, 0);
    assert.equal(f.accounting.state.authDeliveries.length, 0);
    assert.equal(f.accounting.state.deliveries.length, 0);
  }
});
test("refresh revalidates unique durable session/org/token/tab/document and rejects changes during await", async () => {
  for (const reason of [
    "session",
    "duplicate",
    "absent",
    "token",
    "token-reference",
    "org",
    "tab",
    "document",
    "config",
    "durable",
    "refusal",
    "uncertainty",
    "closing",
  ]) {
    const f = await fixture({
      beforeFinal: ({ sandbox, auth, accounting, owned }) => {
        if (reason === "session") owned.id = "sess_foreign";
        if (reason === "duplicate") sandbox.Clerk.client.sessions.push(owned);
        if (reason === "absent") sandbox.Clerk.client.sessions = [];
        if (reason === "token")
          owned.lastActiveToken.getRawString = () => "ROTATED_FAKE";
        if (reason === "token-reference")
          owned.lastActiveToken = { getRawString: () => "FAKE_JWT" };
        if (reason === "org") owned.lastActiveOrganizationId = "OTHER";
        if (reason === "tab") sandbox.document.hasFocus = () => false;
        if (reason === "document") sandbox.__s3DocumentToken = "OTHER";
        if (reason === "config")
          sandbox.Clerk.__internal_environment.authConfig.sessionMinter = false;
        if (reason === "durable") auth.durableSessionId = "sess_foreign";
        if (reason === "refusal") accounting.refuse("prior");
        if (reason === "uncertainty") accounting.uncertain("prior");
        if (reason === "closing") auth.closing = true;
      },
    });
    await f.run(refresh());
    assert.equal(f.counts().sends, 0, reason);
    assert.equal(f.accounting.state.authDeliveries.length, 0, reason);
  }
});

test("installed capture creates a valid binding while separate refusal diagnostics intentionally have no key", async () => {
  const f = await fixture();
  vm.runInContext(
    'Object.defineProperty(globalThis, "__s3DocumentToken", {value:__s3DocumentToken,writable:false,configurable:false})',
    f.sandbox,
  );
  const cap = await f.captureToken("FAKE_JWT");
  assert.equal(
    cap.matchesOwnedToken("FAKE_JWT", "sess_owned", "FAKE_ORG"),
    true,
  );
  const diagnostic = await f.diagnoseToken("FAKE_JWT");
  assert.equal(diagnostic.sdk.sdkBindingMatches, false);
  assert.equal(diagnostic.sdk.sdkBindingReason, "binding-key-absent");
  assert.equal(await f.docs.verify(cap), true);
  f.owned.lastActiveToken = { getRawString: () => "ROTATED_FAKE" };
  assert.equal(await f.docs.verify(cap), false);
  const fresh = await f.captureToken("ROTATED_FAKE");
  assert.equal(await f.docs.verify(fresh), true);
  assert.equal(f.counts().sends, 0);
  assert.doesNotMatch(
    JSON.stringify(diagnostic),
    /FAKE_JWT|sess_owned|FAKE_ORG/,
  );
});

test("refresh capability remains POST-only without changing existing HTTP read routing", () => {
  const d = refresh();
  d.method = "GET";
  assert.equal(
    authHttpPermission(d, {
      auth: { origin, sessionId: "sess_owned", durableSessionId: "sess_owned" },
    }),
    "deny",
  );
});
