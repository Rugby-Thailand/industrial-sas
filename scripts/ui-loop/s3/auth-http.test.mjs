// Exact SDK HTTP schemas and installed delivery boundary; fake data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authHttpPermission, boundDevBrowserValue } from "./auth-http.mjs";
import { createCompatibilityDocuments } from "./document-budget.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const base = "http://localhost:3173";
const origin = "https://fake.clerk.accounts.dev";
const query = "__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0";
const headers = { "content-type": "application/x-www-form-urlencoded" };
const names = ["__clerk_db_jwt_12345678", "__clerk_db_jwt"];
const cookies = [
  { name: names[0], value: "FAKE_DEV", domain: "localhost", path: "/" },
];
const authState = () => ({
  origin,
  ticket: "FAKE_TICKET",
  orgId: "FAKE_ORG",
  signInUsed: false,
  beginSignIn: () => ({}),
  recordSignInResponse: (_, { response }) => ({
    sessionId: response.created_session_id,
    complete: response.status === "complete",
  }),
  documentTouch: { available: () => true },
  closing: false,
  devCookieNames: names,
  browserMetadata: Object.freeze({
    bound: true,
    locale: "en-US",
    timezone: "Asia/Bangkok",
  }),
});
const env = () => ({
  url: `${origin}/v1/environment?${query}&_method=PATCH`,
  method: "POST",
  body: "",
  headers,
});
const sign = () => ({
  url: `${origin}/v1/client/sign_ins?${query}`,
  method: "POST",
  body: "strategy=ticket&ticket=FAKE_TICKET&locale=en-US&timezone=Asia%2FBangkok",
  headers,
});
const allowed = (request, auth = authState()) =>
  authHttpPermission(request, { auth });
async function fixture(cookieRead = async () => cookies) {
  const handlers = {};
  const events = [];
  const auth = authState();
  const accounting = createAccounting();
  const documents = createCompatibilityDocuments(base, accounting);
  let token = "11111111-1111-1111-1111-111111111111";
  let path = "/th/sign-in";
  const frame = { url: () => base + path, evaluate: async () => token };
  const page = { mainFrame: () => frame, isClosed: () => false };
  documents.own(page);
  let admit;
  await installContextFence(
    {
      exposeBinding: async (name, handler) => {
        if (name === "__s3AdmitDocument") admit = handler;
      },
      addInitScript: async () => {},
      route: async (_, h) => {
        handlers.http = h;
      },
      routeWebSocket: async () => {},
      cookies: cookieRead,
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
  await admit({ page, frame }, token, { origin: base, pathname: path });
  const requestRoute = (data, options) => {
    const r = route(data, options);
    const request = r.request();
    r.request = () => ({ ...request, frame: () => frame });
    return r;
  };
  return {
    handlers,
    auth,
    accounting,
    events,
    documents,
    route: requestRoute,
    nextDocument: async (nextPath = "/th/finished-goods") => {
      path = nextPath;
      token = "22222222-2222-2222-2222-222222222222";
      await admit({ page, frame }, token, { origin: base, pathname: path });
    },
  };
}
function route(data, { fetch, fulfill = async () => {} } = {}) {
  return {
    request: () => ({
      url: () => data.url,
      method: () => data.method,
      postData: () => data.body,
      headers: () => data.headers,
    }),
    fetch:
      fetch ??
      (async (options) => {
        assert.equal(options.maxRedirects, 0);
        assert.equal(options.maxRetries, 0);
        return {
          status: () => 200,
          body: async () => Buffer.from("{}"),
          json: async () => ({
            response: { status: "complete", created_session_id: "sess_owned" },
          }),
        };
      }),
    fulfill,
    abort: async () => {},
  };
}
test("exact environment touch is an auth write; unique PATCH override and empty serialized body only", () => {
  for (const body of [undefined, null, ""])
    assert.equal(allowed({ ...env(), body }), "environment-touch");
  for (const request of [
    { ...env(), body: " " },
    { ...env(), body: "key=value" },
    { ...env(), url: env().url + "&_method=PATCH" },
    { ...env(), url: env().url.replace("PATCH", "GET") },
    { ...env(), url: env().url.replace("PATCH", "DELETE") },
    { ...env(), method: "PATCH" },
    { ...env(), headers: { ...headers, "X-HTTP-Method-Override": "PATCH" } },
    { ...env(), body: "_method=PATCH" },
    { ...env(), url: env().url.replace("/v1/environment", "/v1/client") },
  ])
    assert.equal(allowed(request), "deny");
  assert.equal(
    allowed(env(), {
      ...authState(),
      documentTouch: { available: () => false },
    }),
    "deny",
  );
});
test("metadata versions, keys, MIME, path/origin and URL credentials/fragments are exact", () => {
  for (const request of [
    { ...env(), url: env().url.replace("2026-08-20", "2026-05-12") },
    { ...env(), url: env().url.replace("6.41.0", "6.41.1") },
    { ...env(), url: env().url + "&extra=1" },
    { ...env(), url: env().url + "&_clerk_js_version=6.41.0" },
    { ...env(), url: origin + "/v1/environment?_method=PATCH" },
    { ...env(), headers: { "content-type": "application/json" } },
    { ...env(), url: env().url.replace("fake.clerk", "other.clerk") },
    { ...env(), url: env().url + "#x" },
    { ...env(), url: env().url.replace("https://", "https://fake:fake@") },
  ])
    assert.equal(allowed(request), "deny");
});
test("sign-in remains exact current ticket/strategy with optional metadata bound to owned browser values", () => {
  assert.equal(allowed(sign()), "sign-in");
  assert.equal(
    allowed({ ...sign(), body: "strategy=ticket&ticket=FAKE_TICKET" }),
    "sign-in",
  );
  for (const body of [
    sign().body.replace("FAKE_TICKET", "FOREIGN"),
    sign().body.replace("strategy=ticket", "strategy=password"),
    sign().body.replace("en-US", "th-TH"),
    sign().body.replace("Asia%2FBangkok", "UTC"),
    sign().body + "&locale=en-US",
    sign().body + "&captcha_token=FAKE",
    sign().body + "&unsafe_metadata=FAKE",
    sign().body + "&_method=PATCH",
  ])
    assert.equal(allowed({ ...sign(), body }), "deny");
  assert.equal(
    allowed(sign(), { ...authState(), browserMetadata: undefined }),
    "deny",
  );
  assert.equal(allowed(sign(), { ...authState(), signInUsed: true }), "deny");
});
test("SDK development query token matches only the same context cookie with exact configured names/scope", () => {
  assert.equal(boundDevBrowserValue(cookies, names, base), "FAKE_DEV");
  assert.equal(
    boundDevBrowserValue(
      [{ ...cookies[0], domain: "foreign.example" }],
      names,
      base,
    ),
    undefined,
  );
  assert.equal(
    boundDevBrowserValue([cookies[0], cookies[0]], names, base),
    undefined,
  );
  assert.equal(
    boundDevBrowserValue([{ ...cookies[0], name: "other" }], names, base),
    undefined,
  );
  assert.equal(
    boundDevBrowserValue(
      [{ ...cookies[0], value: "x".repeat(4097) }],
      names,
      base,
    ),
    undefined,
  );
  const request = { ...env(), url: env().url + "&__clerk_db_jwt=FAKE_DEV" };
  assert.equal(allowed(request), "deny");
  assert.equal(
    allowed(request, { ...authState(), devBrowserValue: "FAKE_DEV" }),
    "environment-touch",
  );
  assert.equal(
    allowed(request, { ...authState(), devBrowserValue: "FOREIGN" }),
    "deny",
  );
  assert.equal(
    allowed(
      { ...request, url: request.url + "&__clerk_db_jwt=FAKE_DEV" },
      { ...authState(), devBrowserValue: "FAKE_DEV" },
    ),
    "deny",
  );
});
test("installed adapter accounts one environment touch and one bound sign-in, never a second delivery", async () => {
  const f = await fixture();
  let fetched = 0;
  const fetch = async (options) => {
    fetched++;
    return route(env()).fetch(options);
  };
  await f.handlers.http(
    f.route(
      { ...env(), url: env().url + "&__clerk_db_jwt=FAKE_DEV" },
      { fetch },
    ),
  );
  await f.handlers.http(f.route(sign(), { fetch }));
  assert.equal(fetched, 2);
  assert.equal(f.documents.summary().touches, 1);
  assert.equal(f.auth.signInUsed, true);
  assert.equal(f.auth.sessionId, "sess_owned");
  assert.equal(f.accounting.state.authDeliveries.length, 2);
  assert.equal(f.accounting.state.deliveries.length, 0);
  assert.ok(
    f.accounting.state.authDeliveries.every((x) => x.status === "responded"),
  );
  await f.handlers.http(f.route(env(), { fetch }));
  await f.handlers.http(f.route(sign(), { fetch }));
  assert.equal(fetched, 2);
  assert.ok(!JSON.stringify(f.events).includes("FAKE_"));
});
test("refusal, uncertainty or closure during cookie lookup prevents final auth send", async () => {
  for (const reason of ["refusal", "uncertainty", "closing", "closed"]) {
    let release;
    const f = await fixture(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    let fetched = 0;
    const pending = f.handlers.http(
      f.route(
        { ...env(), url: env().url + "&__clerk_db_jwt=FAKE_DEV" },
        {
          fetch: async () => {
            fetched++;
          },
        },
      ),
    );
    if (reason === "refusal") f.accounting.refuse("fake refusal");
    else if (reason === "uncertainty")
      f.accounting.uncertain("fake uncertainty");
    else if (reason === "closing") f.auth.closing = true;
    else f.accounting.closed();
    await new Promise((resolve) => setImmediate(resolve));
    release(cookies);
    await pending;
    assert.equal(fetched, 0);
    assert.equal(f.accounting.state.authDeliveries.length, 0);
    assert.equal(f.accounting.safe(), false);
  }
});
test("POST redirect is never followed and timeout cannot be retried after an uncertain delivered touch", async () => {
  for (const mode of ["redirect", "timeout"]) {
    const f = await fixture();
    let fetches = 0;
    const fetch = async () => {
      fetches++;
      if (mode === "timeout") throw Error("fake timeout");
      return {
        status: () => 307,
        headers: () => ({ location: "https://external.example" }),
      };
    };
    await f.handlers.http(f.route(env(), { fetch }));
    await f.handlers.http(f.route(env(), { fetch }));
    assert.equal(fetches, 1);
    assert.equal(f.documents.summary().touches, 1);
    assert.equal(f.accounting.state.authDeliveries.length, 1);
    assert.ok(f.accounting.state.uncertainties.length);
    assert.equal(f.accounting.safe(), false);
  }
});
test("installed adapter delivers one exact touch in each owned document, sign-in stays once per attempt", async () => {
  const f = await fixture();
  await f.handlers.http(f.route(env()));
  await f.handlers.http(f.route(sign()));
  await f.nextDocument();
  await f.handlers.http(f.route(env()));
  assert.equal(f.documents.summary().admitted, 2);
  assert.equal(f.documents.summary().touches, 2);
  assert.equal(f.accounting.state.authDeliveries.length, 3);
  assert.equal(f.accounting.state.refusals.length, 0);
  await f.handlers.http(f.route(sign()));
  await f.handlers.http(f.route(env()));
  assert.equal(f.accounting.state.authDeliveries.length, 3);
});
test("installed adapter refuses a touch whose document changed during cookie lookup", async () => {
  let release;
  const f = await fixture(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  let fetched = 0;
  const pending = f.handlers.http(
    f.route(
      { ...env(), url: env().url + "&__clerk_db_jwt=FAKE_DEV" },
      {
        fetch: async () => {
          fetched++;
        },
      },
    ),
  );
  await new Promise((resolve) => setImmediate(resolve));
  await f.nextDocument();
  release(cookies);
  await pending;
  assert.equal(fetched, 0);
  assert.equal(f.documents.summary().touches, 0);
  assert.equal(f.accounting.state.authDeliveries.length, 0);
});
test("concurrent touches in one document have one final-send winner and no duplicate delivery", async () => {
  const f = await fixture();
  let fetched = 0;
  const fetch = async (options) => {
    fetched++;
    return route(env()).fetch(options);
  };
  await Promise.all([
    f.handlers.http(f.route(env(), { fetch })),
    f.handlers.http(f.route(env(), { fetch })),
  ]);
  assert.equal(fetched, 1);
  assert.equal(f.documents.summary().touches, 1);
  assert.equal(f.accounting.state.authDeliveries.length, 1);
});
test("installed adapter refuses subframe environment touch before HTTP delivery", async () => {
  const f = await fixture();
  const r = f.route(env(), {
    fetch: async () => assert.fail("must not deliver"),
  });
  const request = r.request();
  r.request = () => ({
    ...request,
    frame: () => ({ url: () => base + "/th/sign-in" }),
  });
  await f.handlers.http(r);
  assert.equal(f.documents.summary().touches, 0);
  assert.equal(f.accounting.state.authDeliveries.length, 0);
  assert.equal(f.accounting.state.refusals.length, 1);
});
