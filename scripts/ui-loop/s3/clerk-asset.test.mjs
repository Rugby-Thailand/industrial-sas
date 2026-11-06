// Auth-free: fake responses and installed adapter only; no browser/network.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLERK_SCRIPT,
  CLERK_UI_SCRIPT,
  clerkAssetDiagnosticPath,
  resolveClerkAsset,
} from "./clerk-asset.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const auth = { origin: "https://fake.clerk.accounts.dev" };
const original = auth.origin + CLERK_SCRIPT.requested;
const target = auth.origin + CLERK_SCRIPT.resolved;
const request = { url: original, method: "GET", resourceType: "script" };
const response = (location = target, status = 307) => ({
  status: () => status,
  headers: () => ({ location }),
  body: async () => Buffer.from(""),
});
const script = (
  status = 200,
  type = "application/javascript; charset=utf-8",
  extra = {},
) =>
  new Response("/* fake public script */", {
    status,
    headers: {
      "content-type": type,
      "set-cookie": "fake=never-forward",
      ...extra,
    },
  });
function fixture(fetch = async () => script()) {
  return { auth, accounting: createAccounting(), fetch, diagnostic: () => {} };
}

test("exact pinned public script uses one anonymous GET with manual redirects and no inherited headers", async () => {
  let calls = 0;
  const opts = fixture(async (url, init) => {
    calls++;
    assert.equal(url, target);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(init.headers, { accept: "application/javascript" });
    assert.ok(init.signal instanceof AbortSignal);
    return script();
  });
  const result = await resolveClerkAsset(response(), request, opts);
  assert.equal(calls, 1);
  assert.equal(result.status, 200);
  assert.equal(result.headers, undefined);
  assert.equal(opts.accounting.state.authDeliveries[0].status, "responded");
  assert.equal(opts.accounting.state.deliveries.length, 0);
});

test("no arbitrary version, package, file, API, external, query, fragment or credentials redirect is allowed", async () => {
  const badTargets = [
    target.replace("6.41.0", "6.41.1"),
    target.replace("6.41.0", "latest"),
    target.replace("clerk-js", "ui"),
    target.replace("clerk.browser.js", "other.js"),
    auth.origin + "/v1/client/sessions/fake/tokens",
    auth.origin + "/api/action",
    target.replace("fake.clerk", "other.clerk"),
    "http://127.0.0.1:3370/api/action",
    target + "?token=FAKE",
    target + "#fragment",
    target.replace("https://", "https://name:FAKE@"),
    target.replace("6.41.0", "6.41.0-beta.1"),
    target + "/extra",
    target.replace("clerk.browser", "clerk%2ebrowser"),
  ];
  for (const location of badTargets)
    await assert.rejects(
      resolveClerkAsset(
        response(location),
        request,
        fixture(() => assert.fail("must not fetch")),
      ),
    );
});

test("write/HEAD/document/other-source inputs never use public script allowance", async () => {
  for (const method of ["HEAD", "POST", "PUT", "PATCH", "DELETE"])
    await assert.rejects(
      resolveClerkAsset(
        response(),
        { ...request, method },
        fixture(() => assert.fail("must not fetch")),
      ),
    );
  for (const resourceType of ["document", "fetch", "xhr"])
    await assert.rejects(
      resolveClerkAsset(
        response(),
        { ...request, resourceType },
        fixture(() => assert.fail("must not fetch")),
      ),
    );
  for (const url of [
    original + "?ticket=FAKE",
    original + "#x",
    target,
    auth.origin + "/v1/client/handshake",
    original.replace("https:", "http:"),
  ])
    await assert.rejects(
      resolveClerkAsset(
        response(),
        { ...request, url },
        fixture(() => assert.fail("must not fetch")),
      ),
    );
});

test("only observed307 then final200 JavaScript is accepted; second hop is never followed", async () => {
  for (const status of [200, 301, 302, 303, 308, 404])
    await assert.rejects(
      resolveClerkAsset(
        response(target, status),
        request,
        fixture(() => assert.fail("must not fetch")),
      ),
    );
  for (const result of [
    script(307, "application/javascript", { location: target }),
    script(200, "text/html"),
    script(404),
    script(200, "application/json"),
    script(200, "application/javascript", { location: target }),
  ]) {
    let calls = 0;
    await assert.rejects(
      resolveClerkAsset(
        response(),
        request,
        fixture(async () => {
          calls++;
          return result;
        }),
      ),
    );
    assert.equal(calls, 1);
  }
});

test("failed delivery or incomplete body remains uncertain and unsafe", async () => {
  for (const fetch of [
    async () => {
      throw Error("FAKE timeout");
    },
    async () => ({
      status: 200,
      arrayBuffer: async () => {
        throw Error("FAKE disconnect");
      },
    }),
  ]) {
    const opts = fixture(fetch);
    await assert.rejects(resolveClerkAsset(response(), request, opts));
    opts.accounting.closed();
    assert.equal(opts.accounting.safe(), false);
    assert.equal(opts.accounting.state.uncertainties.length, 1);
  }
});

test("diagnostics expose only exact proven paths and never unknown identifiers or query values", () => {
  assert.equal(
    clerkAssetDiagnosticPath(original, auth),
    CLERK_SCRIPT.requested,
  );
  assert.equal(clerkAssetDiagnosticPath(target, auth), CLERK_SCRIPT.resolved);
  for (const url of [
    original + "?ticket=FAKE",
    target.replace("6.41.0", "session_FAKE"),
    auth.origin + "/v1/client/sessions/FAKE",
    target.replace("fake.clerk", "other.clerk"),
  ])
    assert.equal(clerkAssetDiagnosticPath(url, auth), null);
});

test("installed context adapter fulfills only script body/type and preserves mutation refusal", async () => {
  let handler;
  const accounting = createAccounting();
  const diagnostics = [];
  await installContextFence(
    {
      exposeBinding: async () => {},
      addInitScript: async () => {},
      route: async (_, h) => {
        handler = h;
      },
      routeWebSocket: async () => {},
    },
    {
      base: "http://localhost:3173",
      auth,
      accounting,
      nextSocketId: () => 1,
      diagnostic: (event) => diagnostics.push(event),
    },
  );
  const savedFetch = globalThis.fetch;
  let fetched = 0;
  let fulfilled;
  globalThis.fetch = async () => {
    fetched++;
    return script();
  };
  try {
    const route = (method, url = original) => ({
      request: () => ({
        url: () => url,
        method: () => method,
        resourceType: () => "script",
        postData: () => null,
        headers: () => ({ cookie: "FAKE", authorization: "FAKE" }),
      }),
      fetch: async (options) => {
        assert.equal(options.maxRedirects, 0);
        assert.equal(options.maxRetries, 0);
        return response(
          url === original ? target : auth.origin + CLERK_UI_SCRIPT.resolved,
        );
      },
      fulfill: async (result) => {
        fulfilled = result;
      },
      abort: async () => {},
    });
    await handler(route("GET"));
    assert.equal(fetched, 1);
    assert.equal(fulfilled.status, 200);
    assert.equal(fulfilled.headers, undefined);
    assert.equal(fulfilled.response, undefined);
    await handler(route("GET", auth.origin + CLERK_UI_SCRIPT.requested));
    assert.equal(fetched, 2);
    assert.equal(fulfilled.status, 200);
    assert.equal(fulfilled.headers, undefined);
    await handler(route("POST"));
    assert.equal(fetched, 2);
    assert.equal(accounting.state.refusals.length, 1);
    assert.equal(accounting.state.deliveries.length, 0);
    assert.ok(!JSON.stringify(diagnostics).includes("FAKE"));
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test("second SDK entry point resolves only the exact UI1.42.0 script with no inherited auth", async () => {
  const uiRequest = {
    ...request,
    url: auth.origin + CLERK_UI_SCRIPT.requested,
  };
  const uiTarget = auth.origin + CLERK_UI_SCRIPT.resolved;
  let calls = 0;
  const opts = fixture(async (url, init) => {
    calls++;
    assert.equal(url, uiTarget);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(init.headers, { accept: "application/javascript" });
    return script();
  });
  const result = await resolveClerkAsset(response(uiTarget), uiRequest, opts);
  assert.equal(calls, 1);
  assert.equal(result.status, 200);
  assert.equal(result.headers, undefined);
  assert.equal(
    clerkAssetDiagnosticPath(uiRequest.url, auth),
    CLERK_UI_SCRIPT.requested,
  );
  assert.equal(
    clerkAssetDiagnosticPath(uiTarget, auth),
    CLERK_UI_SCRIPT.resolved,
  );
});

test("UI allowance rejects changed version, cross-package/file, API, external, write and second-hop bypasses", async () => {
  const uiRequest = {
    ...request,
    url: auth.origin + CLERK_UI_SCRIPT.requested,
  };
  const uiTarget = auth.origin + CLERK_UI_SCRIPT.resolved;
  for (const location of [
    uiTarget.replace("1.42.0", "1.42.1"),
    uiTarget.replace("ui@", "other@"),
    uiTarget.replace("ui.browser", "chunk"),
    target,
    auth.origin + "/v1/client/sessions/fake/tokens",
    auth.origin + "/api/action",
    uiTarget.replace("fake.clerk", "external.clerk"),
    uiTarget + "?token=FAKE",
    uiTarget + "#x",
    uiTarget.replace("https://", "https://name:FAKE@"),
  ]) {
    await assert.rejects(
      resolveClerkAsset(
        response(location),
        uiRequest,
        fixture(() => assert.fail("must not fetch")),
      ),
    );
  }
  await assert.rejects(
    resolveClerkAsset(
      response(uiTarget),
      request,
      fixture(() => assert.fail("must not cross package")),
    ),
  );
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"])
    await assert.rejects(
      resolveClerkAsset(
        response(uiTarget),
        { ...uiRequest, method },
        fixture(() => assert.fail("must not fetch")),
      ),
    );
  for (const result of [
    script(307, "application/javascript", { location: uiTarget }),
    script(200, "text/html"),
  ]) {
    let calls = 0;
    await assert.rejects(
      resolveClerkAsset(
        response(uiTarget),
        uiRequest,
        fixture(async () => {
          calls++;
          return result;
        }),
      ),
    );
    assert.equal(calls, 1);
  }
});
