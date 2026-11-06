import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareDiagnosticUrls,
  observeOwnedSdk,
} from "./document-diagnostics.mjs";
import { describeRefusedHttp } from "./http-diagnostics.mjs";
const base = "http://localhost:3173/th/sign-in";
test("query diagnostics distinguish raw bytes, decoded order, duplicates and static changes without values", () => {
  const original = base + "?__clerk_ticket=FAKE+SECRET&redirect_url=%2Fth";
  const reordered = base + "?redirect_url=%2fth&__clerk_ticket=FAKE%20SECRET";
  const d = compareDiagnosticUrls(reordered, original);
  assert.equal(d.rawQueryEqual, false);
  assert.equal(d.decodedQueryEqual, true);
  assert.deepEqual(d.changedKeys, []);
  const changed = compareDiagnosticUrls(
    base + "?__clerk_ticket=DIFFERENT&private_secret_key=SECRET",
    original,
  );
  assert.deepEqual(changed.changedKeys, ["__clerk_ticket"]);
  assert.deepEqual(changed.missingKeys, ["redirect_url"]);
  assert.deepEqual(changed.addedKeys, ["[redacted]"]);
  assert.equal(changed.decodedQueryEqual, false);
  assert.equal(
    compareDiagnosticUrls(original + "&__clerk_ticket=FAKE+SECRET", original)
      .requestDuplicateKeys,
    true,
  );
  assert.equal(
    compareDiagnosticUrls(original + "&__clerk_ticket=FAKE+SECRET", original)
      .decodedQueryEqual,
    false,
  );
  for (const value of [
    "FAKE",
    "SECRET",
    "DIFFERENT",
    "private_secret_key",
    "localhost",
    "/th",
  ])
    assert.ok(!JSON.stringify([d, changed]).includes(value));
});
test("expanded static names never expose auth values or unknown field names", () => {
  const d = describeRefusedHttp(
    {
      url:
        base +
        "?__clerk_ticket=SECRET&__clerk_status=SECRET&redirect_url=SECRET",
      body: "token=SECRET&force_origin=SECRET&debug=SECRET&expired_token=SECRET&SECRET_FIELD=SECRET",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    },
    { auth: {} },
  );
  assert.deepEqual(d.bodyFieldKeys, [
    "[redacted]",
    "debug",
    "expired_token",
    "force_origin",
    "token",
  ]);
  assert.deepEqual(d.queryFieldKeys, [
    "__clerk_status",
    "__clerk_ticket",
    "redirect_url",
  ]);
  assert.ok(!JSON.stringify(d).includes("SECRET"));
});
test("SDK observation compares only the exact owned session token and independently reports configuration", () => {
  globalThis.__s3DocumentToken = "fake-document";
  globalThis.Clerk = {
    session: {
      id: "sess_fake",
      lastActiveToken: { getRawString: () => "FAKE_JWT" },
    },
    __internal_environment: { authConfig: { sessionMinter: true } },
  };
  try {
    const args = {
      sessionId: "sess_fake",
      documentToken: "fake-document",
      suppliedToken: "FAKE_JWT",
    };
    const d = observeOwnedSdk(args);
    assert.equal(d.ownedSessionMatches, true);
    assert.equal(d.suppliedTokenMatches, true);
    assert.equal(d.sessionMinter, true);
    assert.equal(
      observeOwnedSdk({ ...args, sessionId: "sess_foreign" })
        .suppliedTokenMatches,
      false,
    );
    assert.equal(
      observeOwnedSdk({ ...args, documentToken: "foreign" })
        .suppliedTokenMatches,
      false,
    );
    assert.equal(
      observeOwnedSdk({ ...args, suppliedToken: "OTHER" }).suppliedTokenMatches,
      false,
    );
    assert.equal(
      observeOwnedSdk({ ...args, suppliedToken: undefined })
        .suppliedTokenMatches,
      false,
    );
    assert.ok(!JSON.stringify(d).includes("FAKE_JWT"));
    globalThis.Clerk.__internal_environment.authConfig.sessionMinter = false;
    assert.equal(observeOwnedSdk(args).sessionMinter, false);
    delete globalThis.Clerk.__internal_environment;
    assert.equal(observeOwnedSdk(args).sessionMinter, null);
  } finally {
    delete globalThis.Clerk;
    delete globalThis.__s3DocumentToken;
  }
});

test("installed adapter snapshots both denied boundaries before its own refusal and never delivers", async () => {
  const { createAccounting, installContextFence } =
    await import("./runtime-guards.mjs");
  const { createCompatibilityDocuments } =
    await import("./document-budget.mjs");
  const accounting = createAccounting();
  const documents = createCompatibilityDocuments(
    "http://localhost:3173",
    accounting,
  );
  const initial = base + "?__clerk_ticket=FAKE_SECRET";
  let admit,
    handler,
    deliveries = 0;
  const frame = {
    url: () => initial,
    evaluate: async (fn) =>
      fn.name === "observeOwnedSdk"
        ? {
            documentTokenMatches: true,
            ownedSessionMatches: true,
            suppliedTokenPresent: true,
            suppliedTokenMatches: true,
            sessionMinter: true,
          }
        : fn.name === "observeDocumentIdentity"
          ? { immutableDocumentTokenMatch: true, documentReady: true }
          : "11111111-1111-1111-1111-111111111111",
  };
  const page = { mainFrame: () => frame, isClosed: () => false };
  documents.own(page);
  await documents.install({
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
    addInitScript: async () => {},
  });
  admit({ page, frame }, "11111111-1111-1111-1111-111111111111", {
    origin: "http://localhost:3173",
    pathname: "/th/sign-in",
  });
  const observations = [];
  await installContextFence(
    {
      exposeBinding: async () => {},
      addInitScript: async () => {},
      route: async (_, fn) => {
        handler = fn;
      },
      routeWebSocket: async () => {},
    },
    {
      base: "http://localhost:3173",
      auth: {
        origin: "https://fake.clerk.accounts.dev",
        sessionId: "sess_fake",
        orgId: "FAKE_ORG",
      },
      accounting,
      documents,
      diagnostic: (event) => {
        observations.push({
          event,
          refusalCount: accounting.state.refusals.length,
        });
      },
      nextSocketId: () => 1,
    },
  );
  for (const url of [
    initial,
    "https://fake.clerk.accounts.dev/v1/client/sessions/sess_fake/tokens",
  ]) {
    const request = {
      url: () => url,
      method: () => "POST",
      postData: () => "token=FAKE_SECRET",
      headers: () => ({ "content-type": "application/x-www-form-urlencoded" }),
      frame: () => frame,
    };
    await handler({
      request: () => request,
      abort: async () => {},
      fetch: async () => {
        deliveries++;
        throw Error("must not deliver");
      },
    });
  }
  const denied = observations.filter(
    (x) => x.event.phase === "permission-denied",
  );
  assert.equal(denied.length, 2);
  assert.equal(denied[0].refusalCount, 0);
  assert.equal(denied[0].event.documentDiagnostic.stickyRefusal, false);
  assert.equal(denied[1].refusalCount, 1);
  assert.equal(denied[1].event.documentDiagnostic.stickyRefusal, true);
  assert.equal(
    denied[1].event.documentDiagnostic.againstCurrent.sameOrigin,
    false,
  );
  assert.equal(
    denied[1].event.documentDiagnostic.sdk.suppliedTokenMatches,
    true,
  );
  assert.equal(accounting.state.refusals.length, 2);
  assert.equal(deliveries, 0);
  assert.ok(!JSON.stringify(denied).includes("FAKE_SECRET"));
});

test("exact refresh boundary changes only the auth HTTP permission function hash", async () => {
  const { createHash } = await import("node:crypto");
  const { httpPermission } = await import("./runtime-guards.mjs");
  const { authHttpPermission } = await import("./auth-http.mjs");
  const { cacheActionPermission } = await import("./clerk-cache-action.mjs");
  for (const [fn, expected] of [
    [
      httpPermission,
      "13f1eadd36d771cf1ebfdfc650f4e9dc30abd050f8c2d079729e3071470fc9ba",
    ],
    [
      authHttpPermission,
      "4a345a4ee0b8e39e811c48122dd6d2ea40854790ffb5d6f25e8ddf2bda9d5bc4",
    ],
    [
      cacheActionPermission,
      "f0ffc0da7946c978c94e7b528401b69b92db77e4810f383bf982fe7192406886",
    ],
  ])
    assert.equal(
      createHash("sha256").update(fn.toString()).digest("hex"),
      expected,
    );
});

test("pre-activation SDK diagnostics use a unique exact owned client session and reject ambiguous or foreign records", () => {
  globalThis.__s3DocumentToken = "fake-document";
  const owned = {
    id: "sess_owned",
    lastActiveToken: { getRawString: () => "FAKE_OWNED_JWT" },
  };
  const foreign = {
    id: "sess_foreign",
    lastActiveToken: { getRawString: () => "FAKE_FOREIGN_JWT" },
  };
  globalThis.Clerk = {
    session: foreign,
    client: { sessions: [foreign, owned] },
    __internal_environment: { authConfig: { sessionMinter: true } },
  };
  const args = {
    sessionId: "sess_owned",
    documentToken: "fake-document",
    suppliedToken: "FAKE_OWNED_JWT",
  };
  try {
    const d = observeOwnedSdk(args);
    assert.equal(d.activeSessionMatches, false);
    assert.equal(d.ownedClientSessionMatches, true);
    assert.equal(d.ownedSessionMatches, true);
    assert.equal(d.suppliedTokenMatches, true);
    assert.equal(d.duplicateOwnedClientSession, false);
    assert.equal(
      observeOwnedSdk({ ...args, suppliedToken: "FAKE_FOREIGN_JWT" })
        .suppliedTokenMatches,
      false,
    );
    globalThis.Clerk.client.sessions.push(owned);
    assert.equal(observeOwnedSdk(args).duplicateOwnedClientSession, true);
    assert.equal(observeOwnedSdk(args).suppliedTokenMatches, false);
    globalThis.Clerk.client.sessions = [foreign];
    assert.equal(observeOwnedSdk(args).ownedSessionMatches, false);
    assert.equal(observeOwnedSdk(args).suppliedTokenMatches, false);
    assert.ok(!JSON.stringify(d).includes("JWT"));
    assert.ok(!JSON.stringify(d).includes("sess_"));
  } finally {
    delete globalThis.Clerk;
    delete globalThis.__s3DocumentToken;
  }
});
