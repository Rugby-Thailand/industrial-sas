import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadFocusPlan,
  assertFocusPlan,
  createFocusAllocation,
  assertFocusBootstrap,
} from "./focus-plan.mjs";
import { createFocusDocuments } from "./document-budget.mjs";
import { createAccounting } from "./runtime-guards.mjs";
const base = "http://localhost:3173";
const plan = loadFocusPlan();
test("focus plan is exact fixture-bound and immutable, with three contexts/four documents/four phases", () => {
  assert.deepEqual([plan.contexts, plan.documents, plan.phases], [3, 4, 4]);
  assert.deepEqual(plan.widths, [390, 1440, 320]);
  assert.throws(() => {
    plan.paths.th = "/wrong";
  });
  assert.throws(() => assertFocusPlan({ ...plan }));
  assert.throws(() =>
    createFocusDocuments(base, createAccounting(), {}, plan, "fr"),
  );
});
test("context allocation is finite, sequential and cannot recycle pages or reset counters", () => {
  const a = createFocusAllocation(plan, createAccounting());
  assert.throws(() => a.allocate("th"));
  const page = {};
  for (const role of ["bootstrap", "th", "en"]) {
    a.allocate(role);
    if (role === "bootstrap") a.own(role, page);
    else {
      assert.throws(() => a.own(role, page));
      a.own(role, {});
    }
    assert.throws(() => a.own(role, {}));
  }
  assert.throws(() => a.allocate("th"));
  assert.throws(() => a.allocate("extra"));
  assert.deepEqual(a.summary(), { contexts: 3, pages: 3 });
});
test("refusal uncertainty global freeze and closure forbid next focus context", () => {
  for (const fail of [
    (a) => a.refuse("fake"),
    (a) => a.uncertain("fake"),
    (a) => a.freezeAuth(),
    (a) => a.closed(),
  ]) {
    const accounting = createAccounting(),
      a = createFocusAllocation(plan, accounting);
    a.allocate("bootstrap");
    fail(accounting);
    assert.throws(() => a.allocate("th"));
  }
});
async function fixture(locale = "th") {
  const accounting = createAccounting();
  const documents = createFocusDocuments(base, accounting, {}, plan, locale);
  let url = base + plan.paths[locale],
    token = "11111111-1111-1111-1111-111111111111",
    admit,
    navigate;
  const frame = { url: () => url, evaluate: async () => token };
  const page = {
    mainFrame: () => frame,
    isClosed: () => false,
    on: (_, fn) => {
      navigate = fn;
    },
  };
  await documents.install({
    addInitScript: async () => {},
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
  });
  documents.own(page);
  return {
    documents,
    accounting,
    frame,
    page,
    request: { frame: () => frame },
    admit: (next = url, nextToken = token, source = { page, frame }) => {
      url = next;
      token = nextToken;
      return admit(source, token, {
        origin: new URL(url).origin,
        pathname: new URL(url).pathname,
      });
    },
    setUrl: (v) => {
      url = v;
    },
    navigate: () => navigate(frame),
    setToken: (v) => {
      token = v;
    },
  };
}
test("each exact focus locale admits one document; resizes cannot consume or reset touch allowance", async () => {
  for (const locale of ["th", "en"]) {
    const f = await fixture(locale);
    assert.equal(f.admit(), true);
    const cap = await f.documents.capture(f.request);
    assert.equal(await f.documents.verify(cap), true);
    f.documents.consume(cap);
    for (const width of plan.widths) {
      assert.ok(width > 0);
      assert.equal(await f.documents.capture(f.request), undefined);
    }
    assert.equal(f.documents.summary().touches, 1);
    assert.equal(f.documents.summary().routePhasesConsumed, 1);
    assert.equal(
      f.admit(undefined, "22222222-2222-2222-2222-222222222222"),
      false,
    );
    assert.equal(f.documents.summary().admitted, 1);
    assert.equal(f.accounting.state.refusals.length, 1);
  }
});
test("extra query/hash, changed product/locale/origin and foreign frame/page never admit", async () => {
  for (const suffix of ["?x=1", "#x", "/more"]) {
    const f = await fixture();
    assert.equal(f.admit(base + plan.paths.th + suffix), false);
  }
  for (const url of [
    base + plan.paths.en,
    base + "/th/finished-goods/products/foreign/packing",
    "http://127.0.0.1:3173" + plan.paths.th,
  ]) {
    const f = await fixture();
    assert.equal(f.admit(url), false);
  }
  const f = await fixture();
  assert.equal(
    f.admit(undefined, undefined, { page: {}, frame: f.frame }),
    false,
  );
  assert.equal(
    f.admit(undefined, undefined, { page: f.page, frame: {} }),
    false,
  );
  assert.equal(f.documents.summary().admitted, 0);
});
test("same-document reverse/third path, stale token and pending capability invalidation cannot send", async () => {
  for (const mode of ["path", "token", "refusal", "uncertainty"]) {
    const f = await fixture();
    f.admit();
    const cap = await f.documents.capture(f.request);
    if (mode === "path") {
      f.setUrl(base + "/th/finished-goods");
      f.navigate();
    }
    if (mode === "token") f.setToken("different");
    if (mode === "refusal") f.accounting.refuse("fake");
    if (mode === "uncertainty") f.accounting.uncertain("fake");
    assert.equal(await f.documents.verify(cap), false);
  }
});

test("focus does not create extra contexts before exact URL/token/durable session and both bootstrap phases", () => {
  const valid = {
    base,
    url: base + "/th/finished-goods",
    token: "FAKE_TOKEN",
    auth: { durableSessionId: "sess_fake", sessionId: "sess_fake" },
    documents: { summary: () => ({ admitted: 1, routePhasesConsumed: 2 }) },
  };
  assert.doesNotThrow(() => assertFocusBootstrap(valid));
  for (const change of [
    { token: null },
    { token: "" },
    { url: base + "/th/finished-goods?extra=1" },
    { auth: { durableSessionId: "sess_fake", sessionId: "foreign" } },
    { documents: { summary: () => ({ admitted: 3, routePhasesConsumed: 2 }) } },
    { documents: { summary: () => ({ admitted: 1, routePhasesConsumed: 1 }) } },
  ])
    assert.throws(() => assertFocusBootstrap({ ...valid, ...change }));
});
