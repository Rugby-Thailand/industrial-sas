// Offline response doubles only. No browser, auth, network or backend writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeAuthRedirect,
  permitsAuthRedirect,
  resolveAuthRedirects,
} from "./auth-redirects.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const base = "http://127.0.0.1:3173";
const auth = { origin: "https://owned.clerk.accounts.dev" };
const original =
  base +
  "/th/sign-in?__clerk_ticket=private%20ticket&__clerk_status=sign_in&redirect_url=%2Fth%2Ffinished-goods";
const handshake = (returnTo = original) =>
  auth.origin +
  "/v1/client/handshake?format=nonce&redirect_url=" +
  encodeURIComponent(returnTo);
const returned = original + "&__clerk_handshake_nonce=private-nonce";
const response = (status, location) => ({
  status: () => status,
  headers: () => ({ location }),
  body: async () => Buffer.from("body"),
});

test("per-hop diagnostics redact query values, unknown keys, identity segments and URL credentials", () => {
  const trace = describeAuthRedirect(
    handshake(),
    auth.origin +
      "/v1/client/sessions/sess_private?__clerk_ticket=ticket_private&secret_key_value=secret_value",
    original,
    { base, auth },
    { hop: 2, status: 307 },
  );
  assert.equal(trace.reason, "target-auth-endpoint-not-handshake");
  assert.deepEqual(trace.target, {
    origin: "auth",
    pathname: "/v1/client/sessions/[redacted]",
    queryKeys: ["[redacted]", "__clerk_ticket"],
  });
  assert.equal(trace.sourceReturnMatchesOriginal, true);
  const credentialTrace = describeAuthRedirect(
    original,
    "https://private_user:private_password@foreign.example/private_path?redirect_url=private_return",
    original,
    { base, auth },
    { hop: 1, status: 302 },
  );
  assert.equal(credentialTrace.reason, "credential-or-fragment");
  assert.doesNotMatch(
    JSON.stringify([trace, credentialTrace]),
    /private|secret|https?:|owned\.clerk|foreign\.example|cookie|authorization/i,
  );
});

test("stable rejection reasons distinguish origin, endpoint, return and persistent-value mismatches", () => {
  const cases = [
    [
      original,
      "http://127.0.0.1:3370/api/mutation",
      "target-origin-not-permitted",
    ],
    [
      original,
      auth.origin + "/v1/dev_browser",
      "target-auth-endpoint-not-handshake",
    ],
    [
      original,
      handshake() + "&__clerk_db_jwt=redacted",
      "target-handshake-query-key-not-permitted",
    ],
    [
      original,
      handshake() + "&format=nonce",
      "target-handshake-query-duplicate",
    ],
    [
      original,
      handshake().replace("format=nonce", "format=other"),
      "target-handshake-format-not-nonce",
    ],
    [
      original,
      handshake(base + "/en/sign-in"),
      "target-handshake-return-mismatch",
    ],
    [
      handshake(),
      original.replace("/th/sign-in", "/en/sign-in"),
      "original-path-mismatch",
    ],
    [
      handshake(),
      returned.replace("private%20ticket", "changed"),
      "original-query-mismatch",
    ],
    [handshake(), original + "&_method=POST", "method-override"],
  ];
  for (const [source, target, reason] of cases) {
    assert.equal(
      permitsAuthRedirect(source, target, original, { base, auth }),
      false,
    );
    assert.equal(
      describeAuthRedirect(
        source,
        target,
        original,
        { base, auth },
        { hop: 2, status: 307 },
      ).reason,
      reason,
    );
  }
  const encoding = describeAuthRedirect(
    handshake(),
    returned.replace("%20", "+"),
    original,
    { base, auth },
    { hop: 2, status: 307 },
  );
  assert.equal(encoding.sameOriginalPath, true);
  assert.equal(encoding.sameOriginalQueryBytes, false);
  assert.equal(encoding.sameOriginalQueryValues, true);
});

test("redirect diagnostic identifies second rejected hop without fetching it", async () => {
  const traces = [];
  let fetched = 0;
  await assert.rejects(
    resolveAuthRedirects(
      response(307, handshake()),
      { url: original, method: "GET" },
      {
        base,
        auth,
        accounting: createAccounting(),
        diagnostic: (trace) => traces.push(trace),
        fetch: async () => {
          fetched++;
          return response(
            307,
            auth.origin + "/v1/dev_browser?redirect_url=secret",
          );
        },
      },
    ),
  );
  assert.equal(fetched, 1);
  assert.equal(traces.length, 2);
  assert.equal(traces[0].kind, "auth-redirect-allowed");
  assert.equal(traces[0].reason, "exact-test-handshake");
  assert.equal(traces[1].hop, 2);
  assert.equal(traces[1].status, 307);
  assert.equal(traces[1].reason, "target-auth-endpoint-not-handshake");
  assert.deepEqual(traces[1].target.queryKeys, ["redirect_url"]);
  assert.doesNotMatch(JSON.stringify(traces), /secret|private|https?:/);
});

test("missing malformed and disallowed-method redirects report stable reasons without delivery", async () => {
  for (const [method, location, reason] of [
    ["GET", undefined, "missing-location"],
    ["GET", "http://[", "malformed-location"],
    ["POST", handshake(), "method-not-get"],
  ]) {
    const traces = [];
    await assert.rejects(
      resolveAuthRedirects(
        response(307, location),
        { url: original, method },
        {
          base,
          auth,
          accounting: createAccounting(),
          diagnostic: (trace) => traces.push(trace),
          fetch: async () => assert.fail("must not fetch"),
        },
      ),
    );
    assert.equal(traces[0].reason, reason);
    assert.equal(traces[0].hop, 1);
  }
});
test("exact TEST handshake preserves original path and unique decoded query values", () => {
  assert.equal(
    permitsAuthRedirect(original, handshake(), original, { base, auth }),
    true,
  );
  assert.equal(
    permitsAuthRedirect(handshake(), returned, original, { base, auth }),
    true,
  );
  assert.equal(
    permitsAuthRedirect(returned, original, original, { base, auth }),
    true,
  );
  assert.equal(
    permitsAuthRedirect(handshake(), returned.replace("%20", "+"), original, {
      base,
      auth,
    }),
    true,
  );
});

test("reordering and equivalent percent encoding preserve unique decoded queries", () => {
  const reordered = new URL(returned);
  reordered.searchParams.sort();
  assert.equal(
    permitsAuthRedirect(handshake(), reordered.href, original, { base, auth }),
    true,
  );
  assert.equal(
    permitsAuthRedirect(reordered.href, new URL(original).href, original, {
      base,
      auth,
    }),
    true,
  );
  const trace = describeAuthRedirect(
    handshake(),
    reordered.href,
    original,
    { base, auth },
    { hop: 2, status: 307, allowed: true, reason: "preserved-app-query" },
  );
  assert.equal(trace.sameOriginalQueryBytes, false);
  assert.equal(trace.sameOriginalQueryValues, true);
  assert.equal(trace.queryValueMismatch, false);
  assert.equal(trace.queryMissingKey, false);
  assert.equal(trace.queryAddedKey, false);
  // The first app→Clerk return URL remains exact, even for equivalent queries.
  assert.equal(
    permitsAuthRedirect(original, handshake(reordered.href), original, {
      base,
      auth,
    }),
    false,
  );
});

test("semantic comparison rejects changed missing added duplicate and double-encoded persistent values", () => {
  const targets = [
    returned.replace("private%20ticket", "changed"),
    returned.replace("__clerk_status=sign_in", "__clerk_status=sign_up"),
    returned.replace(
      "redirect_url=%2Fth%2Ffinished-goods",
      "redirect_url=%2Fen%2Ffinished-goods",
    ),
    returned.replace(
      "redirect_url=%2Fth%2Ffinished-goods",
      "redirect_url=%252Fth%252Ffinished-goods",
    ),
    returned.replace("__clerk_status=sign_in&", ""),
    returned + "&extra=one",
    returned + "&__clerk_status=sign_in",
    returned + "&%5F%5Fclerk_status=sign_in",
    returned + "&__clerk_handshake_nonce=duplicate",
  ];
  for (const target of targets)
    assert.equal(
      permitsAuthRedirect(handshake(), target, original, { base, auth }),
      false,
    );
  const duplicatedOriginal = original + "&__clerk_status=sign_in";
  assert.equal(
    permitsAuthRedirect(
      duplicatedOriginal,
      handshake(duplicatedOriginal),
      duplicatedOriginal,
      { base, auth },
    ),
    false,
  );
  const describe = (target) =>
    describeAuthRedirect(
      handshake(),
      target,
      original,
      { base, auth },
      { hop: 2, status: 307 },
    );
  assert.equal(describe(targets[0]).queryValueMismatch, true);
  assert.equal(describe(targets[4]).queryMissingKey, true);
  assert.equal(describe(targets[5]).queryAddedKey, true);
  assert.equal(describe(targets[6]).queryReturnedDuplicate, true);
  assert.equal(describe(targets[8]).queryTransientDuplicate, true);
  assert.equal(describe(targets[6]).reason, "original-query-duplicate");
});
test("backend, API, external, method override and changed origin/query redirects are denied", () => {
  const targets = [
    "http://127.0.0.1:3370/api/mutation",
    base + "/api/action",
    base + "/%61pi/action",
    "https://foreign.clerk.accounts.dev/v1/client/handshake?format=nonce&redirect_url=" +
      encodeURIComponent(original),
    auth.origin + "/v1/client/sign_ins",
    handshake().replace("https:", "http:"),
    handshake(base + "/en/sign-in"),
    handshake() + "&redirect_url=other",
    handshake() + "&unknown=1",
    original + "&_method=POST",
    original + "&other=1",
    original.replace("127.0.0.1", "localhost"),
    original.replace("/th/sign-in", "/en/sign-in"),
    returned + "&__clerk_handshake_nonce=second",
    "https://owned.clerk.accounts.dev@foreign.example/v1/client/handshake",
    original + "#changed",
    "http://[",
    base + "/%ZZ",
  ];
  for (const target of targets)
    assert.equal(
      permitsAuthRedirect(handshake(), target, original, { base, auth }),
      false,
      target,
    );
  for (const path of [
    "/api/write",
    "/%61pi/write",
    "//api/write",
    "/%5Capi/write",
  ])
    assert.equal(
      permitsAuthRedirect(base + path, handshake(base + path), base + path, {
        base,
        auth,
      }),
      false,
    );
});
test("bounded handshake reader never forwards original credentials or enables automatic redirects", async () => {
  const fetched = [];
  const accounting = createAccounting();
  const outputs = [
    response(302, returned),
    response(307, original),
    response(200),
  ];
  const final = await resolveAuthRedirects(
    response(307, handshake()),
    { url: original, method: "GET" },
    {
      base,
      auth,
      accounting,
      fetch: async (url, options) => {
        fetched.push(url);
        assert.deepEqual(options, {
          method: "GET",
          headers: {
            accept: "text/html",
            "sec-fetch-dest": "document",
            "sec-fetch-mode": "navigate",
          },
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 30000,
        });
        return outputs.shift();
      },
    },
  );
  assert.equal(final.status(), 200);
  assert.deepEqual(fetched, [handshake(), returned, original]);
  assert.equal(accounting.state.authDeliveries.length, 3);
  assert.equal(
    accounting.state.authDeliveries.every((d) => d.status === "responded"),
    true,
  );
  assert.equal(accounting.safe(), false); // Browser/session closure is still required.
});
test("redirected writes and unapproved second hops deliver zero unapproved requests", async () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
    await assert.rejects(
      resolveAuthRedirects(
        response(307, handshake()),
        { url: original, method },
        {
          base,
          auth,
          accounting: createAccounting(),
          fetch: async () => assert.fail("must not fetch"),
        },
      ),
    );
  }
  let fetched = 0;
  await assert.rejects(
    resolveAuthRedirects(
      response(307, handshake()),
      { url: original, method: "GET" },
      {
        base,
        auth,
        accounting: createAccounting(),
        fetch: async () => {
          fetched++;
          return response(307, "http://127.0.0.1:3370/api/mutation");
        },
      },
    ),
  );
  assert.equal(fetched, 1); // Only the exact auth handshake was fetched.
});
test("redirect cycles are bounded and timeout accounting remains unsafe", async () => {
  let count = 0;
  await assert.rejects(
    resolveAuthRedirects(
      response(307, handshake()),
      { url: original, method: "GET" },
      {
        base,
        auth,
        accounting: createAccounting(),
        fetch: async () => response(307, ++count % 2 ? original : handshake()),
      },
    ),
  );
  assert.equal(count, 6);
  const accounting = createAccounting();
  await assert.rejects(
    resolveAuthRedirects(
      response(307, handshake()),
      { url: original, method: "GET" },
      {
        base,
        auth,
        accounting,
        fetch: async () => {
          throw Error("private transport error");
        },
      },
    ),
  );
  accounting.closed();
  assert.equal(accounting.state.authDeliveries[0].status, "forwarded");
  assert.equal(accounting.safe(), false);
});
test("installed adapter follows only validated handshake reads and records refused later hops", async () => {
  let handler;
  let fetched = 0;
  let aborted = 0;
  const accounting = createAccounting();
  const context = {
    exposeBinding: async () => {},
    addInitScript: async () => {},
    routeWebSocket: async () => {},
    route: async (_, fn) => {
      handler = fn;
    },
    request: {
      fetch: async () => {
        fetched++;
        return response(307, base + "/api/write");
      },
    },
  };
  await installContextFence(context, {
    base,
    auth,
    accounting,
    nextSocketId: () => 1,
  });
  await handler({
    request: () => ({
      url: () => original,
      method: () => "GET",
      postData: () => null,
      headers: () => ({}),
    }),
    fetch: async (options) => {
      assert.equal(options.maxRedirects, 0);
      return response(307, handshake());
    },
    abort: async () => {
      aborted++;
    },
    fulfill: async () => assert.fail("must not fulfill refused chain"),
  });
  assert.equal(fetched, 1);
  assert.equal(aborted, 1);
  assert.equal(accounting.state.refusals.length, 1);
  assert.equal(accounting.safe(), false);
});

test("installed adapter fulfills the approved handshake chain and refuses redirected sign-in POST", async () => {
  for (const method of ["GET", "POST"]) {
    let handler;
    let fetched = 0;
    let fulfilled = 0;
    let aborted = 0;
    const accounting = createAccounting();
    const context = {
      exposeBinding: async () => {},
      addInitScript: async () => {},
      routeWebSocket: async () => {},
      route: async (_, fn) => {
        handler = fn;
      },
      request: {
        fetch: async (_url, options) => {
          assert.equal(options.maxRedirects, 0);
          fetched++;
          return fetched === 1 ? response(302, returned) : response(200);
        },
      },
    };
    await installContextFence(context, {
      base,
      auth: { ...auth, ticket: "owned-ticket", signInUsed: false },
      accounting,
      nextSocketId: () => 1,
    });
    await handler({
      request: () => ({
        url: () =>
          method === "GET"
            ? original
            : auth.origin +
              "/v1/client/sign_ins?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0",
        method: () => method,
        postData: () => "strategy=ticket&ticket=owned-ticket",
        headers: () => ({
          "content-type": "application/x-www-form-urlencoded",
        }),
      }),
      fetch: async () => response(307, handshake()),
      abort: async () => {
        aborted++;
      },
      fulfill: async ({ response: final }) => {
        assert.equal(final.status(), 200);
        fulfilled++;
      },
    });
    assert.equal(fetched, method === "GET" ? 2 : 0);
    assert.equal(fulfilled, method === "GET" ? 1 : 0);
    assert.equal(aborted, method === "GET" ? 0 : 1);
    assert.equal(accounting.state.refusals.length, method === "GET" ? 0 : 1);
    if (method === "POST")
      assert.equal(accounting.state.uncertainties.length, 1);
  }
});
