import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  createCompatibilityDocuments,
  createFocusDocuments,
} from "./document-budget.mjs";
import { loadFocusPlan } from "./focus-plan.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const base = "http://localhost:3173",
  origin = "https://fake.clerk.accounts.dev";
const first = "11111111-1111-1111-1111-111111111111",
  second = "22222222-2222-2222-2222-222222222222";
const initial =
  base +
  "/th/sign-in?__clerk_ticket=FAKE_TICKET&redirect_url=%2Fth%2Ffinished-goods";
const destination = base + "/th/finished-goods";
async function fixture({ onEvaluate, mutableToken = false, focusLocale } = {}) {
  const focusPlan = focusLocale ? loadFocusPlan() : undefined;
  const initialUrl = focusPlan ? base + focusPlan.paths[focusLocale] : initial;
  const accounting = createAccounting();
  const auth = {
    origin,
    sessionId: "sess_owned",
    durableSessionId: "sess_owned",
    orgId: "FAKE_ORG",
    ticket: "FAKE_TICKET",
  };
  const documents = focusPlan
    ? createFocusDocuments(base, accounting, auth, focusPlan, focusLocale)
    : createCompatibilityDocuments(base, accounting, auth);
  const scripts = [];
  let sandbox,
    admit,
    handler,
    listener,
    sends = 0,
    routeReads = 0,
    binds = 0;
  const realm = (token, url, ready = true) => {
    const owned = {
      id: "sess_owned",
      lastActiveOrganizationId: "FAKE_ORG",
      lastActiveToken: { getRawString: () => "FAKE_JWT" },
    };
    sandbox = vm.createContext({
      setTimeout,
      clearTimeout,
      location: { href: url },
      document: { hasFocus: () => true, visibilityState: "visible" },
      Clerk: {
        session: owned,
        client: { sessions: [owned] },
        __internal_environment: { authConfig: { sessionMinter: true } },
      },
    });
    Object.defineProperty(sandbox, "__s3DocumentToken", {
      value: token,
      writable: mutableToken,
      configurable: mutableToken,
    });
    Object.defineProperty(sandbox, "__s3DocumentReady", {
      value: Promise.resolve(ready),
    });
    for (const fn of scripts)
      vm.runInContext("(" + fn.toString() + ")()", sandbox);
  };
  realm(first, initialUrl);
  const frame = {
    url: () => sandbox.location.href,
    evaluate: async (fn, args) => {
      if (fn.name === "observeCompatibilityRoute") {
        routeReads++;
        if (args.bind) binds++;
      }
      await onEvaluate?.({
        fn,
        args,
        routeReads,
        auth,
        accounting,
        sandbox,
        replaceRealm: realm,
      });
      sandbox.args = args;
      return vm.runInContext("(" + fn.toString() + ")(args)", sandbox);
    },
  };
  const page = {
    mainFrame: () => frame,
    isClosed: () => false,
    on: (event, fn) => {
      assert.equal(event, "framenavigated");
      listener = fn;
    },
  };
  documents.own(page);
  await installContextFence(
    {
      exposeBinding: async (_, fn) => {
        admit = fn;
      },
      addInitScript: async (fn) => {
        if (
          [
            "installSdkBindingObserver",
            "installCompatibilityRouteObserver",
          ].includes(fn.name)
        ) {
          scripts.push(fn);
          vm.runInContext("(" + fn.toString() + ")()", sandbox);
        }
      },
      route: async (_, fn) => {
        handler = fn;
      },
      routeWebSocket: async () => {},
    },
    { base, auth, accounting, documents, nextSocketId: () => 1 },
  );
  assert.equal(
    admit({ page, frame }, first, {
      origin: base,
      pathname: new URL(initialUrl).pathname,
    }),
    true,
  );
  const request = { frame: () => frame, url: () => initialUrl };
  return {
    auth,
    accounting,
    documents,
    frame,
    page,
    request,
    get sandbox() {
      return sandbox;
    },
    navigate: (url = destination) => {
      sandbox.location.href = url;
      listener(frame);
    },
    newDocument: (token = second, url = destination) => {
      realm(token, url);
      return admit({ page, frame }, token, {
        origin: new URL(url).origin,
        pathname: new URL(url).pathname,
      });
    },
    replaceRealm: realm,
    counts: () => ({ sends, routeReads, binds }),
    run: async ({
      path = "/v1/client/sessions/sess_owned/tokens",
      body = "organization_id=FAKE_ORG&tab_state=focused&token=FAKE_JWT",
      sourceFrame = frame,
      url,
    } = {}) =>
      handler({
        request: () => ({
          url: () =>
            url ??
            origin +
              path +
              "?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0",
          method: () => "POST",
          postData: () => body,
          headers: () => ({
            "content-type": "application/x-www-form-urlencoded",
          }),
          frame: () => sourceFrame,
        }),
        fetch: async (options) => {
          sends++;
          assert.equal(options.maxRedirects, 0);
          return {
            status: () => 200,
            headers: () => ({ "content-type": "application/json" }),
            body: async () => Buffer.from("{}"),
            json: async () => ({}),
          };
        },
        fulfill: async () => {},
        abort: async () => {},
      }),
  };
}
test("installed SPA transition consumes route phase once with concurrent first requests and preserves document/touch/auth state", async () => {
  const f = await fixture();
  const env = await f.documents.capture(f.request);
  f.documents.consume(env);
  await f.run({
    path: "/v1/client/sessions/sess_owned/touch",
    body: "active_organization_id=FAKE_ORG&intent=select_session",
  });
  f.auth.cacheUsed = true;
  f.auth.signInUsed = true;
  f.navigate();
  await Promise.all([f.run(), f.run()]);
  assert.equal(f.counts().sends, 3);
  assert.equal(f.counts().binds, 1);
  assert.equal(f.accounting.state.refusals.length, 0);
  assert.deepEqual(f.documents.summary(), {
    operation: "compatibility",
    documentBudget: 2,
    plannedPaths: ["/th/sign-in", "/th/finished-goods"],
    admitted: 1,
    touches: 1,
    routePhaseBudget: 2,
    routePhasesConsumed: 2,
    transitionKind: "same-document",
  });
  assert.deepEqual(f.documents.sessionTouchSummary(), [
    { document: 1, intents: ["select_session"] },
  ]);
  assert.equal(f.auth.cacheUsed, true);
  assert.equal(f.auth.signInUsed, true);
  assert.equal(await f.documents.capture(f.request), undefined);
  assert.equal(
    (await f.documents.diagnose(f.request)).againstAdmittedInitial.rawUrlEqual,
    true,
  );
  assert.equal(f.accounting.state.deliveries.length, 0);
  await f.run({
    path: "/v1/client/sessions/sess_owned/touch",
    body: "active_organization_id=FAKE_ORG&intent=select_session",
  });
  assert.equal(f.counts().sends, 3);
});
test("full-document alternative consumes the same second route phase; third document is refused", async () => {
  const f = await fixture();
  assert.equal(f.newDocument(), true);
  await f.run();
  assert.equal(f.counts().sends, 1);
  assert.equal(f.documents.summary().transitionKind, "new-document");
  assert.equal(f.documents.summary().admitted, 2);
  assert.equal(f.documents.summary().routePhasesConsumed, 2);
  assert.equal(f.newDocument("33333333-3333-3333-3333-333333333333"), false);
  await f.run();
  assert.equal(f.counts().sends, 1);
});
test("SPA cannot reopen a route phase via reload, reverse or third path", async () => {
  for (const change of ["reload", "reverse", "third", "hash", "query"]) {
    const f = await fixture();
    f.navigate();
    await f.run();
    assert.equal(f.counts().sends, 1);
    if (change === "reload") assert.equal(f.newDocument(), false);
    else
      f.navigate(
        change === "reverse"
          ? base + "/th/sign-in"
          : change === "third"
            ? base + "/th/master-data/storage-layouts"
            : destination + (change === "hash" ? "#x" : "?x=1"),
      );
    f.navigate();
    await f.run();
    assert.equal(f.counts().sends, 1, change);
    assert.equal(f.documents.summary().admitted, 1);
    assert.equal(f.documents.summary().routePhasesConsumed, 2);
    assert.ok(f.accounting.state.refusals.length > 0);
  }
});
test("transition rejects any destination query/hash/credentials/foreign origin/different path", async () => {
  for (const url of [
    destination + "?x=1",
    destination + "#x",
    destination.replace("http://", "http://user@"),
    destination.replace("localhost", "127.0.0.1"),
    base + "/th/master-data/storage-layouts",
    destination + "/",
  ]) {
    const f = await fixture();
    f.navigate(url);
    await f.run();
    assert.equal(f.counts().sends, 0, url);
    assert.equal(f.documents.summary().routePhasesConsumed, 1);
  }
});
test("transition requires durable exact active and unique owned SDK session, ready immutable token and clean live main frame", async () => {
  for (const reason of [
    "durability",
    "foreign-private",
    "foreign-sdk",
    "duplicate",
    "active",
    "absent",
    "org",
    "ready",
    "token",
    "mutable",
    "frame",
    "refusal",
    "uncertainty",
    "closing",
    "closed",
  ]) {
    const f = await fixture({ mutableToken: reason === "mutable" });
    f.navigate();
    if (reason === "durability") f.auth.durableSessionId = undefined;
    if (reason === "foreign-private") f.auth.sessionId = "foreign";
    if (reason === "foreign-sdk")
      f.sandbox.Clerk.client.sessions[0].id = "foreign";
    if (reason === "duplicate")
      f.sandbox.Clerk.client.sessions.push(f.sandbox.Clerk.client.sessions[0]);
    if (reason === "active") f.sandbox.Clerk.session = { id: "foreign" };
    if (reason === "absent") f.sandbox.Clerk.client.sessions = [];
    if (reason === "org")
      f.sandbox.Clerk.client.sessions[0].lastActiveOrganizationId = "foreign";
    if (reason === "ready") f.replaceRealm(first, destination, false);
    if (reason === "token") f.replaceRealm(second, destination);
    if (reason === "refusal") f.accounting.refuse("prior");
    if (reason === "uncertainty") f.accounting.uncertain("prior");
    if (reason === "closing") f.auth.closing = true;
    if (reason === "closed") f.accounting.closed();
    await f.run({
      sourceFrame: reason === "frame" ? { url: () => destination } : f.frame,
    });
    assert.equal(f.counts().sends, 0, reason);
    assert.equal(f.documents.summary().routePhasesConsumed, 1, reason);
  }
});
test("transition rechecks SDK references, session, org, document and sticky state after awaits", async () => {
  for (const reason of [
    "session",
    "active-ref",
    "client",
    "collection",
    "org",
    "document",
    "url",
    "private",
    "refusal",
    "uncertainty",
    "closing",
  ]) {
    const f = await fixture({
      onEvaluate: ({
        fn,
        routeReads,
        sandbox,
        replaceRealm,
        auth,
        accounting,
      }) => {
        if (fn.name !== "observeCompatibilityRoute" || routeReads !== 2) return;
        if (reason === "session")
          sandbox.Clerk.client.sessions[0] = {
            ...sandbox.Clerk.client.sessions[0],
          };
        if (reason === "active-ref")
          sandbox.Clerk.session = { ...sandbox.Clerk.session };
        if (reason === "client")
          sandbox.Clerk.client = { ...sandbox.Clerk.client };
        if (reason === "collection")
          sandbox.Clerk.client.sessions = [...sandbox.Clerk.client.sessions];
        if (reason === "org")
          sandbox.Clerk.client.sessions[0].lastActiveOrganizationId = "foreign";
        if (reason === "document") replaceRealm(second, destination);
        if (reason === "url") sandbox.location.href = destination + "?x=1";
        if (reason === "private") auth.durableSessionId = "foreign";
        if (reason === "refusal") accounting.refuse("during transition");
        if (reason === "uncertainty") accounting.uncertain("during transition");
        if (reason === "closing") auth.closing = true;
      },
    });
    f.navigate();
    await f.run();
    assert.equal(f.counts().sends, 0, reason);
    assert.equal(f.documents.summary().routePhasesConsumed, 1, reason);
  }
});
test("token capability is established after transition and still rejects SDK/token changes at final send", async () => {
  for (const reason of ["token", "session", "active"]) {
    const f = await fixture({
      onEvaluate: ({ fn, args, sandbox }) => {
        if (fn.name !== "observeOwnedSdk" || args.bindSdk === true) return;
        if (reason === "token")
          sandbox.Clerk.client.sessions[0].lastActiveToken = {
            getRawString: () => "CHANGED",
          };
        if (reason === "session")
          sandbox.Clerk.client.sessions[0] = {
            ...sandbox.Clerk.client.sessions[0],
          };
        if (reason === "active")
          sandbox.Clerk.session = { ...sandbox.Clerk.session };
      },
    });
    f.navigate();
    await f.run();
    assert.equal(f.documents.summary().routePhasesConsumed, 2);
    assert.equal(f.counts().sends, 0, reason);
  }
});
test("post-transition app business POST still has zero deliveries", async () => {
  const f = await fixture();
  f.navigate();
  await f.run();
  assert.equal(f.counts().sends, 1);
  await f.run({ url: base + "/api/write", body: "arbitrary=1" });
  assert.equal(f.counts().sends, 1);
  assert.equal(f.accounting.state.deliveries.length, 0);
});

test("token changed during awaited final route verification is rejected by the following combined SDK proof", async () => {
  const f = await fixture({
    onEvaluate: ({ fn, routeReads, sandbox }) => {
      if (fn.name === "observeCompatibilityRoute" && routeReads === 5)
        sandbox.Clerk.client.sessions[0].lastActiveToken = {
          getRawString: () => "CHANGED_DURING_AWAIT",
        };
    },
  });
  f.navigate();
  await f.run();
  assert.equal(f.documents.summary().routePhasesConsumed, 2);
  assert.equal(f.counts().sends, 0);
  assert.ok(f.accounting.state.refusals.length > 0);
});
test("full navigation cannot consume catalogue phase with added query or hash", async () => {
  for (const suffix of ["?x=1", "#x"]) {
    const f = await fixture();
    assert.equal(f.newDocument(second, destination + suffix), false);
    assert.equal(f.documents.summary().routePhasesConsumed, 1);
    assert.equal(f.documents.summary().admitted, 1);
  }
});
test("departure and return while transition awaits cannot hide a reverse or third-route event", async () => {
  let f;
  f = await fixture({
    onEvaluate: ({ fn, routeReads }) => {
      if (fn.name === "observeCompatibilityRoute" && routeReads === 2) {
        f.navigate(base + "/th/sign-in");
        f.navigate();
      }
    },
  });
  f.navigate();
  await f.run();
  assert.equal(f.counts().sends, 0);
  assert.equal(f.documents.summary().routePhasesConsumed, 1);
  assert.ok(f.accounting.state.refusals.length > 0);
});

test("installed focus packing token proof binds exact owned SDK and remains valid without any SPA phase allowance", async () => {
  for (const focusLocale of ["th", "en"]) {
    const f = await fixture({ focusLocale });
    await f.run();
    assert.equal(f.counts().sends, 1);
    assert.equal(f.counts().binds, 0);
    assert.equal(f.documents.summary().routePhasesConsumed, 1);
    assert.equal(f.accounting.state.refusals.length, 0);
    assert.equal(f.accounting.state.deliveries.length, 0);
  }
});
test("installed focus token final boundary rejects changed SDK/org/token/document after awaits and foreign frames", async () => {
  for (const change of [
    "sdk",
    "org",
    "token",
    "document",
    "refusal",
    "uncertainty",
  ]) {
    const f = await fixture({
      focusLocale: "th",
      onEvaluate: ({ fn, args, sandbox, accounting }) => {
        if (fn.name !== "observeOwnedSdk" || args.bindSdk) return;
        if (change === "sdk")
          sandbox.Clerk.client = { sessions: [sandbox.Clerk.session] };
        if (change === "org")
          sandbox.Clerk.session.lastActiveOrganizationId = "foreign";
        if (change === "token")
          sandbox.Clerk.session.lastActiveToken = {
            getRawString: () => "foreign",
          };
        if (change === "document")
          sandbox.location.href = base + "/th/finished-goods";
        if (change === "refusal") accounting.refuse("fake");
        if (change === "uncertainty") accounting.uncertain("fake");
      },
    });
    await f.run();
    assert.equal(f.counts().sends, 0, change);
  }
  const f = await fixture({ focusLocale: "en" });
  await f.run({ sourceFrame: {} });
  assert.equal(f.counts().sends, 0);
});
