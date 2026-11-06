// Auth-free installed adapter tests. Fake transport responses, no auth/network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownedAuthLifecycle } from "./auth-lifecycle.mjs";
import {
  cacheActionPermission,
  cacheActionShape,
  loadReviewedCacheAction,
} from "./clerk-cache-action.mjs";
import { authHttpPermission } from "./auth-http.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
import { createCompatibilityDocuments } from "./document-budget.mjs";
const base = "http://localhost:3173",
  origin = "https://fake.clerk.accounts.dev";
const appUrl = base + "/th/sign-in?safe=fake";
const query = "__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0";
const cache = () => ({
  url: appUrl,
  method: "POST",
  body: "[]",
  headers: {
    "content-type": "text/plain;charset=UTF-8",
    accept: "text/x-component",
    origin: base,
    "next-action": "FAKE_ACTION",
    "next-router-state-tree": encodeURIComponent(
      JSON.stringify(["", { children: ["th", { children: ["sign-in", {}] }] }]),
    ),
  },
});
const token = (
  body = "organization_id=FAKE_ORG&tab_state=visible",
  template = "",
) => ({
  url:
    origin + "/v1/client/sessions/sess_owned/tokens" + template + "?" + query,
  method: "POST",
  body,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
const authState = () => ({
  origin,
  sessionId: "sess_owned",
  orgId: "FAKE_ORG",
  cacheUsed: false,
  cacheAction: { matches: (id) => id === "FAKE_ACTION" },
  documentView: {
    available: () => true,
    matchesUrl: (url) => url === appUrl,
    signIn: () => true,
    tabState: "visible",
  },
});
test("installed Next encodeReply proves zero arguments are the exact string [] without loading chunks", async () => {
  const require = createRequire(import.meta.url);
  let loads = 0;
  const loader = () => {
    loads++;
    throw Error("No chunk loading allowed");
  };
  loader.u = loader;
  globalThis.__webpack_require__ = loader;
  const {
    encodeReply,
  } = require("next/dist/compiled/react-server-dom-webpack/client.browser");
  assert.equal(await encodeReply([]), "[]");
  assert.equal(loads, 0);
  delete globalThis.__webpack_require__;
});
test("recorded manifest/export/filename/compiled cookie-only body are pinned without exposing action or encryption key", () => {
  const loaded = loadReviewedCacheAction();
  assert.equal(loaded.proof.exportedName, "invalidateCacheAction");
  assert.equal(loaded.matches("foreign"), false);
  assert.equal(
    loaded.proof.idHash,
    "ccaec521273317453a834af69c91541a749e36b049e5315832d596f28d3360e6",
  );
  assert.doesNotMatch(JSON.stringify(loaded), /encryptionKey|workers|moduleId/);
});
test("cache schema is exact one owned sign-in action and encoded zero args with proper RSC headers", () => {
  const auth = authState();
  assert.equal(
    cacheActionPermission(cache(), { base, auth }),
    "auth-cache-write",
  );
  for (const data of [
    { ...cache(), method: "GET" },
    { ...cache(), body: "[1]" },
    { ...cache(), body: "{}" },
    { ...cache(), body: " [] " },
    { ...cache(), url: appUrl + "&extra=1" },
    { ...cache(), url: appUrl + "#fragment" },
    { ...cache(), url: appUrl.replace("localhost", "127.0.0.1") },
    { ...cache(), headers: { ...cache().headers, "next-action": "FOREIGN" } },
    {
      ...cache(),
      headers: { ...cache().headers, "Next-Action": "FAKE_ACTION" },
    },
    { ...cache(), headers: { ...cache().headers, accept: "text/html" } },
    {
      ...cache(),
      headers: { ...cache().headers, origin: "https://external.example" },
    },
    {
      ...cache(),
      headers: { ...cache().headers, "content-type": "application/json" },
    },
    {
      ...cache(),
      headers: { ...cache().headers, "x-http-method-override": "POST" },
    },
    { ...cache(), headers: { ...cache().headers, "next-url": "/foreign" } },
    {
      ...cache(),
      headers: { ...cache().headers, "next-router-state-tree": "malformed" },
    },
  ])
    assert.equal(cacheActionPermission(data, { base, auth }), "deny");
  for (const changed of [
    { cacheUsed: true },
    { sessionId: undefined },
    { documentView: undefined },
    { documentView: { ...auth.documentView, available: () => false } },
    { documentView: { ...auth.documentView, signIn: () => false } },
  ])
    assert.equal(
      cacheActionPermission(cache(), { base, auth: { ...auth, ...changed } }),
      "deny",
    );
  assert.deepEqual(cacheActionShape(cache(), { auth }), {
    actionIdMatchesReviewedBuild: true,
    emptyArgsMatch: true,
    queryMatchesOwnedDocument: true,
  });
  assert.doesNotMatch(
    JSON.stringify(cacheActionShape(cache(), { auth })),
    /FAKE|safe|localhost/,
  );
});
test("ordinary session tokens permit bound static tab_state only; Convex template body is empty", () => {
  const auth = authState();
  assert.equal(authHttpPermission(token(), { auth }), "auth");
  assert.equal(
    authHttpPermission(token("organization_id=FAKE_ORG"), { auth }),
    "auth",
  );
  for (const state of ["focused", "visible", "hidden"])
    assert.equal(
      authHttpPermission(token("organization_id=FAKE_ORG&tab_state=" + state), {
        auth: {
          ...auth,
          documentView: { ...auth.documentView, tabState: state },
        },
      }),
      "auth",
    );
  for (const body of [
    "organization_id=FOREIGN",
    "organization_id=FAKE_ORG&tab_state=focused",
    "organization_id=FAKE_ORG&tab_state=unknown",
    "organization_id=FAKE_ORG&tab_state=visible&tab_state=visible",
    "organization_id=FAKE_ORG&token=FAKE",
    "organization_id=FAKE_ORG&force_origin=true",
    "organization_id=FAKE_ORG&debug=skip_cache",
    "organization_id=FAKE_ORG&expired_token=FAKE",
    "organization_id=FAKE_ORG&active_organization_id=FAKE_ORG",
  ])
    assert.equal(authHttpPermission(token(body), { auth }), "deny");
  assert.equal(authHttpPermission(token("", "/convex"), { auth }), "auth");
  assert.equal(
    authHttpPermission(token("organization_id=FAKE_ORG", "/convex"), { auth }),
    "deny",
  );
  assert.equal(
    authHttpPermission(token("tab_state=visible", "/convex"), { auth }),
    "deny",
  );
  assert.equal(
    authHttpPermission(
      { ...token(), url: token().url + "&debug=skip_cache" },
      { auth },
    ),
    "deny",
  );
  assert.equal(
    authHttpPermission(
      { ...token(), url: token().url.replace("sess_owned", "sess_foreign") },
      { auth },
    ),
    "deny",
  );
  assert.equal(
    authHttpPermission(token(), { auth: { ...auth, documentView: undefined } }),
    "deny",
  );
});
async function fixture({ pauseAt } = {}) {
  const accounting = createAccounting(),
    auth = authState(),
    events = [],
    documents = createCompatibilityDocuments(base, accounting);
  let url = appUrl,
    tokenId = "11111111-1111-1111-1111-111111111111",
    state = "visible",
    reads = 0,
    release;
  const frame = {
    url: () => url,
    evaluate: async (fn) => {
      const count = reads++;
      if (count === pauseAt)
        await new Promise((resolve) => {
          release = resolve;
        });
      return fn.toString().includes("__s3DocumentReady")
        ? tokenId
        : { url, tabState: state, token: tokenId };
    },
  };
  const page = { mainFrame: () => frame, isClosed: () => false };
  documents.own(page);
  let handler, admit;
  await installContextFence(
    {
      addInitScript: async () => {},
      exposeBinding: async (_, h) => {
        admit = h;
      },
      route: async (_, h) => {
        handler = h;
      },
      routeWebSocket: async () => {},
    },
    {
      base,
      auth,
      accounting,
      documents,
      nextSocketId: () => 1,
      diagnostic: (e) => events.push(e),
    },
  );
  admit({ page, frame }, tokenId, { origin: base, pathname: "/th/sign-in" });
  let sends = 0,
    fulfills = 0;
  const run = (
    data = cache(),
    {
      status = 200,
      redirect,
      wrongType = false,
      subframe = false,
      onFulfill,
    } = {},
  ) =>
    handler({
      request: () => ({
        url: () => data.url,
        method: () => data.method,
        postData: () => data.body,
        headers: () => data.headers,
        frame: () => (subframe ? {} : frame),
      }),
      fetch: async (options) => {
        sends++;
        assert.equal(options.maxRedirects, 0);
        assert.equal(options.maxRetries, 0);
        return {
          status: () => status,
          headers: () => ({
            "content-type": wrongType ? "text/html" : "text/x-component",
            ...(redirect ? { "x-action-redirect": "/foreign" } : {}),
          }),
          body: async () => Buffer.from("fake"),
          json: async () => ({
            response: { status: "complete", created_session_id: "sess_owned" },
          }),
        };
      },
      fulfill: async () => {
        fulfills++;
        onFulfill?.();
      },
      abort: async () => {},
    });
  return {
    accounting,
    auth,
    events,
    documents,
    run,
    counts: () => ({ sends, fulfills }),
    release: () => release(),
    changeUrl: (next) => {
      url = next;
    },
    changeIdentity: () => {
      tokenId = "22222222-2222-2222-2222-222222222222";
    },
    changeState: (next) => {
      state = next;
    },
  };
}
test("installed cache adapter delivers and accounts one auth cache write, then refuses duplicate", async () => {
  const f = await fixture();
  await f.run();
  assert.deepEqual(f.counts(), { sends: 1, fulfills: 1 });
  assert.equal(f.accounting.state.authDeliveries.length, 1);
  assert.equal(f.accounting.state.deliveries.length, 0);
  assert.equal(
    f.events.find((e) => e.kind === "auth-http-delivery").purpose,
    "auth-cache-write",
  );
  await f.run();
  assert.equal(f.counts().sends, 1);
  assert.equal(f.accounting.state.refusals.length, 1);
});
test("installed cache negatives refuse foreign action, args, URL/query and subframe before delivery", async () => {
  for (const [data, options] of [
    [
      { ...cache(), headers: { ...cache().headers, "next-action": "foreign" } },
      {},
    ],
    [{ ...cache(), body: "[{}]" }, {}],
    [{ ...cache(), url: appUrl + "&extra=1" }, {}],
    [cache(), { subframe: true }],
  ]) {
    const f = await fixture();
    await f.run(data, options);
    assert.equal(f.counts().sends, 0);
    assert.equal(f.accounting.state.authDeliveries.length, 0);
    assert.doesNotMatch(
      JSON.stringify(f.events),
      /FAKE_ACTION|safe=fake|sess_owned/,
    );
  }
});
test("cache final boundary blocks refusal, uncertainty, closing, query and identity changes during verification", async () => {
  for (const reason of [
    "refusal",
    "uncertainty",
    "closing",
    "query",
    "identity",
  ]) {
    const f = await fixture({ pauseAt: 3 });
    const pending = f.run();
    await new Promise((resolve) => setImmediate(resolve));
    if (reason === "refusal") f.accounting.refuse("fake");
    if (reason === "uncertainty") f.accounting.uncertain("fake");
    if (reason === "closing") f.auth.closing = true;
    if (reason === "query") f.changeUrl(appUrl + "&changed=1");
    if (reason === "identity") f.changeIdentity();
    f.release();
    await pending;
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("cache redirects, non-RSC results and duplicate concurrent attempts cannot deliver a second write", async () => {
  for (const options of [
    { status: 307 },
    { redirect: true },
    { wrongType: true },
  ]) {
    const f = await fixture();
    await f.run(cache(), options);
    await f.run();
    assert.equal(f.counts().sends, 1);
    assert.equal(f.counts().fulfills, 0);
    assert.ok(f.accounting.state.uncertainties.length);
  }
  const f = await fixture();
  await Promise.all([f.run(), f.run()]);
  assert.equal(f.counts().sends, 1);
});
test("token tab state must still match the owned document at final delivery", async () => {
  const f = await fixture({ pauseAt: 3 });
  const pending = f.run(token());
  await new Promise((resolve) => setImmediate(resolve));
  f.changeState("hidden");
  f.release();
  await pending;
  assert.equal(f.counts().sends, 0);
});
test("installed sign-in response persists exact ticket/session consumption before browser fulfillment", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "s3-response-binding-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lifecycle = ownedAuthLifecycle(
    {
      signInTokens: {
        createSignInToken: async () => ({
          id: "ticket_owned",
          token: "secret-token",
          status: "pending",
          createdAt: 1,
        }),
      },
    },
    dir,
  );
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  const f = await fixture();
  Object.assign(f.auth, {
    sessionId: undefined,
    ticket: "secret-token",
    beginSignIn: lifecycle.beginSignIn,
    recordSignInResponse: lifecycle.recordSignInResponse,
  });
  const data = {
    url: origin + "/v1/client/sign_ins?" + query,
    method: "POST",
    body: "strategy=ticket&ticket=secret-token",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  };
  let observed = false;
  await f.run(data, {
    onFulfill: () => {
      const receipt = JSON.parse(readFileSync(lifecycle.path, "utf8"));
      assert.equal(receipt.ticket.consumption.status, "confirmed");
      assert.equal(receipt.ticket.consumption.sessionId, "sess_owned");
      assert.equal(
        receipt.ticket.consumption.requestNonce,
        receipt.ticket.signInRequest.nonce,
      );
      assert.doesNotMatch(JSON.stringify(receipt), /secret-token/);
      observed = true;
    },
  });
  assert.equal(observed, true);
  assert.equal(f.auth.sessionId, "sess_owned");
  assert.equal(f.accounting.state.refusals.length, 0);
});
test("sign-in persistence failure withholds fulfillment but retains exact response session for cleanup", async () => {
  const f = await fixture();
  Object.assign(f.auth, {
    sessionId: undefined,
    ticket: "secret-token",
    beginSignIn: () => ({}),
    recordSignInResponse: () => {
      throw Error("fake disk error");
    },
  });
  await f.run({
    url: origin + "/v1/client/sign_ins?" + query,
    method: "POST",
    body: "strategy=ticket&ticket=secret-token",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().fulfills, 0);
  assert.equal(f.auth.sessionId, "sess_owned");
  assert.ok(f.accounting.state.uncertainties.length);
});
