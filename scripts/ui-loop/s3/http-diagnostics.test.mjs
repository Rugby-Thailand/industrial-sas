import { test } from "node:test";
import assert from "node:assert/strict";
import { describeRefusedHttp } from "./http-diagnostics.mjs";
import { httpPermission } from "./runtime-guards.mjs";
const auth = {
  origin: "https://fake.clerk.accounts.dev",
  ticket: "FAKE_TICKET_VALUE",
  orgId: "FAKE_ORG_VALUE",
  signInUsed: false,
  expectedLocale: "en-US",
  expectedTimezone: "Asia/Bangkok",
};
const options = { base: "http://localhost:3173", auth };
test("refused shape reports sorted static keys and exact booleans without any values, identifiers, URLs or headers", () => {
  const request = {
    url:
      auth.origin +
      "/v1/client/sign_ins?__clerk_api_version=FAKE_API&_clerk_js_version=FAKE_VERSION&unknown_secret_key=FAKE_QUERY",
    body: "timezone=Asia%2FBangkok&ticket=FAKE_TICKET_VALUE&strategy=ticket&locale=en-US&organization_id=FAKE_ORG_VALUE&secret_key=FAKE_BODY",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      cookie: "FAKE_COOKIE",
      authorization: "Bearer FAKE_AUTH",
    },
  };
  const d = describeRefusedHttp(request, options);
  const text = JSON.stringify(d);
  for (const value of [
    auth.origin,
    "FAKE_",
    "Asia/Bangkok",
    "en-US",
    "secret_key",
    "unknown_secret_key",
  ])
    assert.ok(!text.includes(value));
  assert.equal(d.exactTicketMatches, true);
  assert.equal(d.expectedStrategy, true);
  assert.equal(d.knownOrgMatches, true);
  assert.deepEqual(d.bodyFieldKeys, [
    "[redacted]",
    "locale",
    "organization_id",
    "strategy",
    "ticket",
    "timezone",
  ]);
  assert.equal(d.contentType, "application/x-www-form-urlencoded");
});
test("duplicates and method override locations are explicit; only enumerated method values appear", () => {
  const d = describeRefusedHttp(
    {
      url: auth.origin + "/v1/environment?_method=PATCH&_method=SECRET",
      body: "_method=GET&ticket=FAKE_TICKET_VALUE&ticket=FAKE_TICKET_VALUE",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-HTTP-Method-Override": "DELETE",
        "x-http-method-override": "FAKE_SECRET",
      },
    },
    options,
  );
  assert.equal(d.queryDuplicateKeys, true);
  assert.equal(d.bodyDuplicateKeys, true);
  assert.equal(d.exactTicketMatches, false);
  assert.equal(d.headerOverrideDuplicate, true);
  assert.deepEqual(
    d.methodOverrides.map((x) => [x.location, x.method]),
    [
      ["header", "DELETE"],
      ["header", "OTHER"],
      ["query", "PATCH"],
      ["query", "OTHER"],
      ["body", "GET"],
    ],
  );
  assert.ok(!JSON.stringify(d).includes("SECRET"));
});
test("non-form content types and multipart boundaries never expose body values or arbitrary content-type parameters", () => {
  for (const contentType of [
    "application/json",
    "multipart/form-data; boundary=FAKE_SECRET",
    "application/FAKE_SECRET",
  ]) {
    const d = describeRefusedHttp(
      {
        url: auth.origin + "/v1/client/sign_ins",
        body: '{"ticket":"FAKE_SECRET"}',
        headers: { "content-type": contentType },
      },
      options,
    );
    assert.deepEqual(d.bodyFieldKeys, []);
    assert.equal(d.bodyParsedAsForm, false);
    assert.ok(!JSON.stringify(d).includes("FAKE_SECRET"));
  }
});

test("unbound metadata and incomplete override queries remain denied by the exact live schema", () => {
  for (const method of ["PATCH", "GET"]) {
    assert.equal(
      httpPermission(
        {
          url: auth.origin + "/v1/environment?_method=" + method,
          method: "POST",
          body: "",
        },
        options,
      ),
      "deny",
    );
  }
  assert.equal(
    httpPermission(
      {
        url: auth.origin + "/v1/client/sign_ins",
        method: "POST",
        body: "strategy=ticket&ticket=FAKE_TICKET_VALUE&locale=en-US&timezone=Asia%2FBangkok",
      },
      options,
    ),
    "deny",
  );
  assert.equal(
    httpPermission(
      {
        url:
          auth.origin +
          "/v1/client/sign_ins?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0",
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "strategy=ticket&ticket=FAKE_TICKET_VALUE",
      },
      options,
    ),
    "sign-in",
  );
});

test("touch diagnostics expose only the static intent enum and redact unknown or duplicate values", () => {
  for (const intent of [
    "select_org",
    "select_session",
    "focus",
    "SECRET_VALUE",
    "",
    "focus&intent=focus",
  ]) {
    const d = describeRefusedHttp(
      {
        url: auth.origin + "/v1/client/sessions/FAKE_SESSION/touch",
        body: "active_organization_id=FAKE_ORG&intent=" + intent,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      },
      options,
    );
    assert.equal(
      d.intent,
      ["select_org", "select_session", "focus"].includes(intent)
        ? intent
        : "[unapproved]",
    );
    assert.ok(!JSON.stringify(d).includes("SECRET_VALUE"));
    assert.deepEqual(d.bodyFieldKeys, ["active_organization_id", "intent"]);
  }
});
