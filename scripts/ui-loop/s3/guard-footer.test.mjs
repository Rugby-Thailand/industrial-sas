import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadGuardCase,
  createGuardRouteWitness,
} from "./guard-footer-plan.mjs";
import { createUnsentProductSave } from "./guard-pending.mjs";
import { createAccounting } from "./runtime-guards.mjs";
const base = "http://localhost:3173";
test("guard six cases pin exact callers, four variants, paths and isolated owned local-state keys", () => {
  for (let i = 1; i <= 6; i++)
    for (let v = 0; v < 4; v++) {
      const p = loadGuardCase(i, v);
      assert.equal(p.routes.length, p.maximumRoutePhases);
      assert.equal(p.contextsMaximum, 5);
      assert.equal(p.shots, 4);
      assert.equal(p.storageFailure, i === 3);
      assert.equal(p.unsentPending, i === 4);
      assert.ok(p.localState.every((s) => s.key && s.intent === "draft"));
      assert.ok(p.labels.sku);
      assert.throws(() => {
        p.routes[0] = "/foreign";
      });
    }
  for (const n of [0, 7, "1"]) assert.throws(() => loadGuardCase(n, 0));
  assert.throws(() => loadGuardCase(1, 4));
});
test("guard ordered routes accept exact final phases, not a wildcard query, reload or skip allowance", () => {
  const p = loadGuardCase(6, 2);
  const w = createGuardRouteWitness(p, base);
  for (const route of p.routes) {
    assert.equal(w.arm(), base + route);
    w.observe({
      url: base + route,
      mainFrame: true,
      documentToken: "same-doc",
      sdkMatches: true,
      ready: true,
    });
  }
  assert.equal(w.summary().complete, true);
  assert.equal(w.summary().documents, 1);
  assert.throws(() => w.arm());
  for (const change of [
    (url) => url + "?extra=1",
    (url) => url.replace("search=before", "search=before&search=before"),
    (url) => url.replace("before", "%62efore"),
    (url) => url + "#other",
    () => base + p.routes[1],
  ]) {
    const a = createGuardRouteWitness(p, base);
    const url = a.arm();
    assert.throws(() =>
      a.observe({
        url: change(url),
        mainFrame: true,
        documentToken: "one",
        sdkMatches: true,
        ready: true,
      }),
    );
    assert.equal(a.summary().stopped, true);
  }
});
test("guard stale/foreign/unknown proof, wrong frame, premature/duplicate observation and unsafe accounting stop witness", () => {
  const p = loadGuardCase(1, 0);
  for (const delta of [
    { mainFrame: false },
    { sdkMatches: false },
    { ready: false },
    { documentToken: "" },
    { unsafe: true },
  ]) {
    const w = createGuardRouteWitness(p, base);
    const url = w.arm();
    assert.throws(() =>
      w.observe({
        url,
        mainFrame: true,
        sdkMatches: true,
        ready: true,
        documentToken: "one",
        ...delta,
      }),
    );
  }
  const w = createGuardRouteWitness(p, base);
  assert.throws(() =>
    w.observe({
      url: base + p.routes[0],
      mainFrame: true,
      sdkMatches: true,
      ready: true,
      documentToken: "one",
    }),
  );
});
function pending(overrides = {}) {
  const plan = loadGuardCase(4, 2),
    accounting = createAccounting();
  let owner = true,
    identity = true,
    hook,
    live = true,
    replies = [];
  const gate = createUnsentProductSave(plan, {
    accounting,
    verifyOwner: async () => {
      await hook?.();
      return owner;
    },
    verifyRequestIdentity: async () => identity,
  });
  const message = {
    type: "Mutation",
    requestId: 1,
    udfPath: "finishedGoods/workflow:saveProduct",
    args: [
      {
        warehouseId: plan.warehouseId,
        sku: "S3-UNSAVED-DRAFT",
        name: "",
        unit: plan.localeUnit,
        storageCondition: "ANY",
        notes: "",
        customerReference: "",
        productReference: "",
        draft: true,
        requestId: "11111111-1111-1111-1111-111111111111",
        ...overrides,
      },
    ],
  };
  const attempt = (m = message) =>
    gate.intercept({
      message: m,
      isLive: () => live,
      replyFailure: async (r) => {
        replies.push(r);
      },
    });
  return {
    gate,
    accounting,
    message,
    attempt,
    replies,
    setOwner(v) {
      owner = v;
    },
    setIdentity(v) {
      identity = v;
    },
    setLive(v) {
      live = v;
    },
    setHook(v) {
      hook = v;
    },
  };
}
test("pending exact save draft is held without send and settles with explicit local failure, never forged success", async () => {
  const f = pending();
  f.gate.arm();
  await f.attempt();
  assert.equal(f.gate.summary().state, "held-not-sent");
  assert.equal(f.replies.length, 0);
  assert.equal(f.accounting.state.deliveries.length, 0);
  await f.gate.rejectLocally();
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].success, false);
  assert.equal(f.gate.summary().settled, true);
  assert.equal(f.accounting.state.refusals.length, 0);
  assert.equal(f.accounting.state.uncertainties.length, 0);
});
test("pending rejects foreign/extra/changed payload, endpoint, Action, duplicate/cap and identity races without delivery", async () => {
  for (const delta of [
    { warehouseId: "foreign" },
    { draft: false },
    { productId: "foreign" },
    { sku: "other" },
    { requestId: "bad" },
    { unit: "other" },
    { extra: true },
  ]) {
    const f = pending(delta);
    f.gate.arm();
    await assert.rejects(() => f.attempt());
    assert.equal(f.replies.length, 0);
    assert.equal(f.accounting.state.deliveries.length, 0);
  }
  for (const change of [
    (m) => ({ ...m, type: "Action" }),
    (m) => ({ ...m, udfPath: "foreign:save" }),
    (m) => ({ ...m, args: [...m.args, {}] }),
  ]) {
    const f = pending();
    f.gate.arm();
    await assert.rejects(() => f.attempt(change(f.message)));
  }
  const d = pending();
  d.gate.arm();
  await d.attempt();
  await assert.rejects(() => d.attempt());
  assert.equal(d.replies.length, 0);
  for (const change of [
    (f) => f.setOwner(false),
    (f) => f.setIdentity(false),
    (f) => f.setLive(false),
    (f) => f.accounting.refuse("fake"),
    (f) => f.accounting.uncertain("fake"),
    (f) => f.setHook(() => f.accounting.freezeAuth()),
  ]) {
    const f = pending();
    f.gate.arm();
    change(f);
    await assert.rejects(() => f.attempt());
    assert.equal(f.replies.length, 0);
  }
});
test("held refusal/uncertainty/closure after await cannot send local response; close remains unsafe", async () => {
  for (const change of [
    (f) => f.accounting.refuse("fake"),
    (f) => f.accounting.uncertain("fake"),
    (f) => f.setLive(false),
    (f) => f.setHook(() => f.accounting.freezeAuth()),
  ]) {
    const f = pending();
    f.gate.arm();
    await f.attempt();
    change(f);
    await assert.rejects(() => f.gate.rejectLocally());
    assert.equal(f.replies.length, 0);
  }
  const f = pending();
  f.gate.arm();
  await f.attempt();
  f.gate.close();
  assert.equal(f.accounting.state.uncertainties.length, 1);
  assert.equal(f.gate.summary().settled, false);
});
test("concurrent duplicate pending request cannot race the once-only claim", async () => {
  const f = pending();
  let release;
  f.setHook(
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  f.gate.arm();
  const one = f.attempt();
  await assert.rejects(() => f.attempt());
  release();
  await assert.rejects(() => one);
  assert.equal(f.replies.length, 0);
  assert.equal(f.accounting.state.deliveries.length, 0);
});
