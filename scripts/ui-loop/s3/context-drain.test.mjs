import { test } from "node:test";
import assert from "node:assert/strict";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const origin = "https://fake.clerk.accounts.dev";
async function fixture() {
  const accounting = createAccounting(),
    drains = createScopedAuthDrains(accounting),
    calls = [];
  const auth = {
    origin,
    sessionId: "sess_fake",
    durableSessionId: "sess_fake",
    orgId: "org_fake",
    signInUsed: true,
    cacheUsed: true,
  };
  async function scope() {
    const s = drains.createScope();
    let handler;
    const context = {
      addInitScript: async () => {},
      route: async (_, fn) => {
        handler = fn;
      },
      routeWebSocket: async () => {},
      close: async () => {
        calls.push("close" + s.number);
      },
    };
    drains.bind(s, context);
    await installContextFence(context, {
      base: "http://localhost:3173",
      auth,
      accounting: s.accounting,
      authDrain: s.drain,
      nextSocketId: () => 1,
      documents: {
        install: async () => {},
        capture: async () => ({ available: () => true }),
        verify: async () => true,
      },
    });
    return {
      ...s,
      context,
      run: ({ hold, verifyUrl, fulfill } = {}) =>
        handler({
          request: () => ({
            url: () =>
              verifyUrl ??
              origin +
                "/v1/client/sessions/sess_fake/tokens?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0",
            method: () => "POST",
            postData: () => "organization_id=org_fake",
            headers: () => ({
              "content-type": "application/x-www-form-urlencoded",
            }),
          }),
          fetch: async () => {
            calls.push("send" + s.number);
            return {
              status: () => 200,
              headers: () => ({}),
              body: async () => {
                await hold?.promise;
                calls.push("body" + s.number);
              },
            };
          },
          fulfill: async () => {
            await fulfill?.();
            calls.push("fulfill" + s.number);
          },
          abort: async () => {
            calls.push("abort" + s.number);
          },
        }),
    };
  }
  return { accounting, drains, calls, scope, auth };
}
test("installed scoped drain waits delivered sibling-independent body/fulfill and leaves shared auth caps unchanged", async () => {
  const f = await fixture(),
    a = await f.scope(),
    b = await f.scope(),
    hold = deferred();
  const sent = a.run({ hold });
  while (!f.calls.includes("send1")) await Promise.resolve();
  const closing = f.drains.close(a.context);
  assert.equal(f.accounting.state.authFrozen, false);
  await b.run();
  assert.ok(f.calls.includes("fulfill2"));
  assert.ok(!f.calls.includes("close1"));
  await a.run();
  assert.ok(f.calls.includes("abort1"));
  assert.equal(f.calls.filter((v) => v === "send1").length, 1);
  hold.resolve();
  await sent;
  await closing;
  assert.ok(f.calls.indexOf("fulfill1") < f.calls.indexOf("close1"));
  await b.run();
  assert.equal(f.auth.signInUsed, true);
  assert.equal(f.auth.cacheUsed, true);
  assert.equal(f.accounting.state.authDeliveries.length, 3);
  assert.equal(f.accounting.state.refusals.length, 0);
  assert.equal(f.drains.summary().cancellations[0].abortConfirmed, true);
});
test("unknown endpoint during scoped shutdown remains refusal and prevents safe sibling continuation", async () => {
  const f = await fixture(),
    a = await f.scope(),
    b = await f.scope();
  await f.drains.close(a.context);
  await a.run({ verifyUrl: origin + "/v1/unknown" });
  await b.run();
  assert.ok(f.accounting.state.refusals.length > 0);
  assert.equal(
    f.calls.some((v) => v.startsWith("send")),
    false,
  );
});
test("scoped timeout still closes context; outer final teardown attempts exact auth cleanup and stays unsafe", async () => {
  const f = await fixture(),
    a = await f.scope(),
    hold = deferred();
  const sent = a.run({ hold });
  while (!f.calls.includes("send1")) await Promise.resolve();
  await assert.rejects(f.drains.close(a.context, 5));
  assert.ok(f.calls.includes("close1"));
  hold.resolve();
  await sent;
  let cleaned = false;
  await closeOwnedRuntime({
    contexts: [a.context],
    browser: { close: async () => {} },
    ownedAuth: {
      close: async () => {
        cleaned = true;
        return [];
      },
    },
    accounting: f.accounting,
    authDrain: f.drains,
    drainDeadlineMs: 5,
  });
  f.accounting.closed();
  assert.equal(cleaned, true);
  assert.equal(f.accounting.safe(), false);
});
test("global freeze freezes all contexts, never releases held business writes and cannot create a fourth scope", async () => {
  const f = await fixture();
  const a = await f.scope(),
    b = await f.scope();
  await f.scope();
  assert.throws(() => f.drains.createScope());
  const entry = f.accounting.hold(1, {
    udfPath: "fake",
    requestId: 1,
    args: [{ requestId: "fake" }],
  });
  a.drain.freeze();
  assert.throws(() =>
    a.accounting.forward(
      entry,
      () => assert.fail(),
      () => true,
    ),
  );
  f.drains.freeze();
  assert.throws(() => b.accounting.authStart("fake"));
  assert.equal(f.accounting.state.authFrozen, true);
  assert.throws(() => f.drains.close({}));
  assert.throws(() => f.drains.bind(a, {}));
});
test("concurrent duplicate close shares one drain/close and fulfillment rejection remains unsafe", async () => {
  const f = await fixture(),
    a = await f.scope();
  await a.run({
    fulfill: async () => {
      throw Error("fake");
    },
  });
  const one = f.drains.close(a.context),
    two = f.drains.close(a.context);
  assert.equal(one, two);
  await assert.rejects(one);
  assert.equal(f.calls.filter((v) => v === "close1").length, 1);
  assert.equal(f.drains.summary().deliveries[0].responseComplete, true);
  assert.equal(f.drains.summary().deliveries[0].fulfilled, false);
});
