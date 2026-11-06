import { test } from "node:test";
import assert from "node:assert/strict";
import { createCompatibilityDocuments } from "./document-budget.mjs";
import { createAccounting } from "./runtime-guards.mjs";
const base = "http://localhost:3173";
async function fixture() {
  const accounting = createAccounting();
  const policy = createCompatibilityDocuments(base, accounting);
  let url = base + "/th/sign-in";
  let token = "11111111-1111-1111-1111-111111111111";
  const frame = { url: () => url, evaluate: async () => token };
  const page = { mainFrame: () => frame, isClosed: () => false };
  let admit;
  await policy.install({
    exposeBinding: async (_, handler) => {
      admit = handler;
    },
    addInitScript: async () => {},
  });
  policy.own(page);
  const request = { frame: () => frame };
  return {
    policy,
    accounting,
    frame,
    page,
    request,
    admit: (nextUrl = url, nextToken = token, source = { page, frame }) => {
      url = nextUrl;
      token = nextToken;
      return admit(source, token, {
        origin: new URL(url).origin,
        pathname: new URL(url).pathname,
      });
    },
    setUrl: (next) => {
      url = next;
    },
    setToken: (next) => {
      token = next;
    },
  };
}
test("exact committed sign-in then catalogue documents each receive one touch within a fixed two-document budget", async () => {
  const f = await fixture();
  assert.equal(f.admit(), true);
  const first = await f.policy.capture(f.request);
  assert.equal(await f.policy.verify(first), true);
  f.policy.consume(first);
  assert.equal(first.available(), false);
  assert.throws(() => f.policy.consume(first));
  assert.equal(
    f.admit(
      base + "/th/finished-goods",
      "22222222-2222-2222-2222-222222222222",
    ),
    true,
  );
  const second = await f.policy.capture(f.request);
  assert.equal(await f.policy.verify(first), false);
  assert.equal(await f.policy.verify(second), true);
  f.policy.consume(second);
  assert.deepEqual(f.policy.summary(), {
    operation: "compatibility",
    documentBudget: 2,
    plannedPaths: ["/th/sign-in", "/th/finished-goods"],
    admitted: 2,
    touches: 2,
    routePhaseBudget: 2,
    routePhasesConsumed: 2,
    transitionKind: "new-document",
  });
  assert.equal(
    f.admit(
      base + "/th/finished-goods",
      "33333333-3333-3333-3333-333333333333",
    ),
    false,
  );
  assert.equal(await f.policy.capture(f.request), undefined);
});
test("wrong origin/path/order and repeated sign-in reload cannot admit or reset a document", async () => {
  for (const url of [
    "http://127.0.0.1:3173/th/sign-in",
    base + "/en/sign-in",
    base + "/th/finished-goods",
    base + "/api/write",
  ]) {
    const f = await fixture();
    assert.equal(f.admit(url), false);
    assert.equal(f.policy.summary().admitted, 0);
    assert.equal(await f.policy.capture(f.request), undefined);
    assert.equal(f.accounting.state.refusals.length, 1);
  }
  const f = await fixture();
  f.admit();
  assert.equal(
    f.admit(base + "/th/sign-in", "22222222-2222-2222-2222-222222222222"),
    false,
  );
  assert.equal(f.policy.summary().admitted, 1);
});
test("unowned contexts, popups, frames and blank documents cannot acquire an allowance", async () => {
  const f = await fixture();
  const child = { url: () => base + "/th/sign-in", evaluate: f.frame.evaluate };
  const popup = { mainFrame: () => child, isClosed: () => false };
  assert.equal(
    f.admit(undefined, undefined, { page: f.page, frame: child }),
    false,
  );
  assert.equal(
    f.admit(undefined, undefined, { page: popup, frame: child }),
    false,
  );
  assert.equal(f.admit("about:blank"), false);
  assert.equal(f.policy.summary().admitted, 0);
  f.admit(base + "/th/sign-in");
  assert.equal(await f.policy.capture({ frame: () => child }), undefined);
  assert.equal(
    await f.policy.capture({
      frame: () => {
        throw Error("service worker");
      },
    }),
    undefined,
  );
  assert.throws(() => f.policy.own(popup));
});
test("navigation, identity replacement, refusal, uncertainty and closure invalidate held capabilities before consume", async () => {
  for (const change of [
    "url",
    "token",
    "document",
    "refusal",
    "uncertainty",
    "closed",
  ]) {
    const f = await fixture();
    f.admit();
    const cap = await f.policy.capture(f.request);
    if (change === "url") f.setUrl(base + "/th/other");
    if (change === "token") f.setToken("different");
    if (change === "document")
      f.admit(
        base + "/th/finished-goods",
        "22222222-2222-2222-2222-222222222222",
      );
    if (change === "refusal") f.accounting.refuse("fake");
    if (change === "uncertainty") f.accounting.uncertain("fake");
    if (change === "closed") f.accounting.closed();
    assert.equal(await f.policy.verify(cap), false, change);
    assert.equal(f.policy.summary().touches, 0);
  }
});

test("diagnostics preserve initial/current comparisons independently of earlier refusal and uncertainty", async () => {
  const f = await fixture();
  const initial =
    base + "/th/sign-in?__clerk_ticket=FAKE_SECRET&redirect_url=%2Fth";
  f.admit(initial);
  f.frame.evaluate = async () => ({
    documentTokenMatches: true,
    ownedSessionMatches: true,
    suppliedTokenPresent: false,
    suppliedTokenMatches: false,
    sessionMinter: true,
  });
  f.setUrl(base + "/th/sign-in?redirect_url=%2Fth");
  const request = { ...f.request, url: () => initial };
  const before = await f.policy.diagnose(request);
  assert.equal(before.stickyRefusal, false);
  assert.equal(before.preexistingUncertainty, false);
  assert.equal(before.ownedPageMatches, true);
  assert.equal(before.mainFrameMatches, true);
  assert.equal(before.currentRecordMatches, true);
  assert.equal(before.againstAdmittedInitial.rawUrlEqual, true);
  assert.equal(before.againstCurrent.rawQueryEqual, false);
  assert.deepEqual(before.againstCurrent.addedKeys, ["__clerk_ticket"]);
  f.accounting.refuse("earlier");
  f.accounting.uncertain("earlier");
  const after = await f.policy.diagnose(request);
  assert.equal(after.stickyRefusal, true);
  assert.equal(after.preexistingUncertainty, true);
  assert.equal(before.stickyRefusal, false);
  assert.deepEqual(after.againstAdmittedInitial, before.againstAdmittedInitial);
  assert.deepEqual(after.againstCurrent, before.againstCurrent);
  assert.equal(await f.policy.capture(f.request), undefined);
  assert.ok(!JSON.stringify([before, after]).includes("FAKE_SECRET"));
});
test("diagnostics distinguish foreign page and owned subframe without evaluating either", async () => {
  const f = await fixture();
  f.admit();
  let evaluations = 0;
  for (const owned of [true, false]) {
    const frame = {
      url: () => base + "/th/sign-in",
      page: () => (owned ? f.page : {}),
      evaluate: async () => {
        evaluations++;
      },
    };
    const d = await f.policy.diagnose({
      frame: () => frame,
      url: () => base + "/th/sign-in",
    });
    assert.equal(d.ownedPageMatches, owned);
    assert.equal(d.mainFrameMatches, false);
    assert.equal(d.currentRecordMatches, false);
    assert.equal(d.againstAdmittedInitial.available, false);
    assert.equal(d.againstCurrent.available, false);
  }
  assert.equal(evaluations, 0);
});
