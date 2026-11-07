import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyDocumentPath,
  observeDocumentIdentity,
} from "./document-diagnostics.mjs";
import vm from "node:vm";
test("document paths expose only exact static allowlisted classifications", () => {
  for (const path of [
    "/th/sign-in",
    "/th/finished-goods",
    "/th/master-data/storage-layouts",
  ])
    assert.equal(
      classifyDocumentPath(
        "http://localhost:3173" + path + "?ticket=SECRET#secret",
      ),
      path,
    );
  for (const path of [
    "/th/finished-goods/products/SECRET",
    "/th/sign-in/SECRET",
    "/SECRET",
    "/th/finished-goods/",
  ])
    assert.equal(
      classifyDocumentPath("http://localhost:3173" + path),
      "[redacted]",
    );
  assert.ok(
    !JSON.stringify(
      classifyDocumentPath("http://localhost:3173/SECRET?ticket=SECRET"),
    ).includes("SECRET"),
  );
});
test("immutable token identity and document readiness are separate booleans, never values", async () => {
  const context = vm.createContext({ setTimeout, clearTimeout });
  vm.runInContext(
    'Object.defineProperty(globalThis,"__s3DocumentToken",{value:"FAKE_TOKEN"});globalThis.__s3DocumentReady=Promise.resolve(true)',
    context,
  );
  const run = (expected) => {
    context.expected = expected;
    return vm.runInContext(
      "(" + observeDocumentIdentity.toString() + ")(expected)",
      context,
    );
  };
  const same = await run("FAKE_TOKEN"),
    stale = await run("OTHER");
  assert.equal(same.immutableDocumentTokenMatch, true);
  assert.equal(same.documentReady, true);
  assert.equal(stale.immutableDocumentTokenMatch, false);
  assert.equal(stale.documentReady, true);
  assert.ok(!JSON.stringify(same).includes("FAKE_TOKEN"));
  const mutable = vm.createContext({
    setTimeout,
    clearTimeout,
    __s3DocumentToken: "FAKE_TOKEN",
    __s3DocumentReady: Promise.resolve(true),
    expected: "FAKE_TOKEN",
  });
  assert.equal(
    (
      await vm.runInContext(
        "(" + observeDocumentIdentity.toString() + ")(expected)",
        mutable,
      )
    ).immutableDocumentTokenMatch,
    false,
  );
});

async function fixture() {
  const { createCompatibilityDocuments } =
    await import("./document-budget.mjs");
  const { createAccounting } = await import("./runtime-guards.mjs");
  const base = "http://localhost:3173";
  const accounting = createAccounting();
  const documents = createCompatibilityDocuments(base, accounting);
  const first = "11111111-1111-1111-1111-111111111111";
  const realm = (token, url) => {
    const c = vm.createContext({
      setTimeout,
      clearTimeout,
      location: { href: url },
      document: { hasFocus: () => true, visibilityState: "visible" },
      Clerk: {
        session: { id: "sess_owned" },
        client: {
          sessions: [
            {
              id: "sess_owned",
              lastActiveToken: { getRawString: () => "FAKE_JWT" },
            },
          ],
        },
        __internal_environment: { authConfig: { sessionMinter: true } },
      },
    });
    c.initialToken = token;
    vm.runInContext(
      'Object.defineProperty(globalThis,"__s3DocumentToken",{value:initialToken});globalThis.__s3DocumentReady=Promise.resolve(true)',
      c,
    );
    return c;
  };
  let context = realm(first, base + "/th/sign-in"),
    listener,
    admit;
  const frame = {
    url: () => context.location.href,
    evaluate: async (fn, args) => {
      context.args = args;
      return vm.runInContext("(" + fn.toString() + ")(args)", context);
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
  await documents.install({
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
    addInitScript: async () => {},
  });
  admit({ page, frame }, first, { origin: base, pathname: "/th/sign-in" });
  const request = {
    frame: () => frame,
    url: () =>
      "https://fake.clerk.accounts.dev/v1/client/sessions/sess_owned/tokens",
  };
  return {
    base,
    accounting,
    documents,
    request,
    navigate: (path, newToken) => {
      if (newToken) context = realm(newToken, base + path);
      else context.location.href = base + path;
      listener(frame);
    },
    diagnose: () =>
      documents.diagnose(request, {
        sessionId: "sess_owned",
        suppliedToken: "FAKE_JWT",
      }),
  };
}
test("planned same-document path is diagnosed exactly while live capture and held permission remain refused", async () => {
  const f = await fixture();
  const cap = await f.documents.capture(f.request, { purpose: "cache" });
  f.navigate("/th/finished-goods");
  const d = await f.diagnose();
  assert.equal(d.currentOriginMatches, true);
  assert.equal(d.currentPathClass, "/th/finished-goods");
  assert.equal(d.recordPathClass, "/th/sign-in");
  assert.equal(d.expectedDestinationMatches, true);
  assert.equal(d.immutableDocumentTokenMatch, true);
  assert.equal(d.documentReady, true);
  assert.equal(d.documentAdmitted, true);
  assert.equal(d.sdk.suppliedTokenMatches, true);
  assert.equal(d.stickyRefusal, false);
  assert.equal(await f.documents.capture(f.request), undefined);
  assert.equal(await f.documents.verify(cap), false);
  assert.equal(f.documents.summary().admitted, 1);
  assert.equal(
    d.navigationHistory.firstSameDocumentTransition.pathClass,
    "/th/finished-goods",
  );
  f.accounting.refuse("later");
  const later = await f.diagnose();
  assert.equal(later.stickyRefusal, true);
  assert.equal(d.stickyRefusal, false);
  assert.equal(later.sdk.suppliedTokenMatches, true);
});
test("unknown paths redact dynamic segments and do not obscure the first real transition under the trace cap", async () => {
  const f = await fixture();
  f.navigate("/th/finished-goods");
  await f.diagnose();
  for (let i = 0; i < 24; i++)
    f.navigate("/th/SECRET_ID_" + i + "?token=SECRET_VALUE#SECRET_HASH");
  const d = await f.diagnose();
  assert.equal(d.currentPathClass, "[redacted]");
  assert.equal(d.expectedDestinationMatches, false);
  assert.equal(d.navigationHistory.events.length, 12);
  assert.ok(d.navigationHistory.dropped > 0);
  assert.equal(
    d.navigationHistory.firstSameDocumentTransition.pathClass,
    "/th/finished-goods",
  );
  assert.doesNotMatch(JSON.stringify(d), /SECRET_|FAKE_JWT|sess_owned/);
  assert.equal(await f.documents.capture(f.request), undefined);
});
test("new or stale immutable document token cannot produce an owned SDK diagnostic", async () => {
  const f = await fixture();
  f.navigate("/th/finished-goods", "22222222-2222-2222-2222-222222222222");
  const d = await f.diagnose();
  assert.equal(d.immutableDocumentTokenMatch, false);
  assert.equal(d.documentReady, true);
  assert.equal(d.documentAdmitted, false);
  assert.equal(d.sdk, undefined);
  assert.equal(d.navigationHistory.events[0].sameDocument, false);
});
test("finite route policy functions and unchanged consumption remain pinned", async () => {
  const { default: ts } = await import("typescript");
  const { readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const expected = {
    live: "cea41f975562f3af1184fce3f23ba59361e93ae8b4f78a58fb04165563e20768",
    admit: "e35ceb6491769b436541118d8376cab9c910610356e23fa3f0690f101ad2ef49",
    capture: "7a26f094a9f722504558760d8e9096ac79a2b11f27480b365e2bf995d2e3afc5",
    verify: "5dff5897006df771bef99fdccc99e4dab90605c1e88cde5bc886124fdb798840",
    consume: "d3f4f5107804145878d8e8354488cb5d9db255f2c0106c870d5c2adb4207e21b",
    consumeSessionTouch:
      "eae44491ef0cd2f5e0b42bc86f30c221705cabdc973a70f9edd655b02b6bfe5e",
  };
  const source = readFileSync(
    new URL("./document-budget.mjs", import.meta.url),
    "utf8",
  );
  const sf = ts.createSourceFile(
    "budget.mjs",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const actual = {};
  function walk(node) {
    const name = node.name?.getText(sf);
    if (
      expected[name] &&
      (["live", "admit"].includes(name)
        ? ts.isVariableDeclaration(node)
        : ts.isMethodDeclaration(node))
    ) {
      const text = ts.isVariableDeclaration(node)
        ? node.initializer.getText(sf)
        : node.getText(sf);
      actual[name] = createHash("sha256").update(text).digest("hex");
      if (name === "capture") {
        const correction =
          "                setupRouteProof: record.setupRouteProof,\n" +
          "                setupForegroundProof: record.foregroundProof,\n";
        assert.equal(text.split(correction).length, 2);
        assert.equal(
          createHash("sha256")
            .update(text.replace(correction, ""))
            .digest("hex"),
          "48b4ccadd45c9853b684f69d9a336aa8063805c874ecd2042103cc6ac3f1eb8e",
          "historical capture function before exact root correction",
        );
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(sf);
  const focusChanges = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/focus-runtime-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedDocumentFunctions;
  assert.deepEqual(Object.keys(focusChanges).sort(), [
    "admit",
    "capture",
    "live",
  ]);
  assert.deepEqual(actual, {
    ...expected,
    ...focusChanges,
    capture: "b2a6918a16b10928d0049ce2fed1af203817851418482b9f724a4cb88d689fe8",
  });
});
