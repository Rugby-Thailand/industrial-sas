import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuthDrain } from "./auth-drain.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
const origin = "https://fake.clerk.accounts.dev";
const normal = {
  url:
    origin +
    "/v1/client/sessions/sess_owned/tokens?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0",
  method: "POST",
  body: "organization_id=FAKE_ORG",
  headers: { "content-type": "application/x-www-form-urlencoded" },
};
async function fixture({ fetch, body, fulfill, abort, verify } = {}) {
  const accounting = createAccounting(),
    events = [],
    started = deferred(),
    order = [];
  const drain = createAuthDrain(accounting, (e) => events.push(e));
  let handler,
    sends = 0,
    aborts = 0;
  const auth = {
    origin,
    sessionId: "sess_owned",
    durableSessionId: "sess_owned",
    orgId: "FAKE_ORG",
  };
  await installContextFence(
    {
      addInitScript: async () => {},
      route: async (_, fn) => {
        handler = fn;
      },
      routeWebSocket: async () => {},
    },
    {
      base: "http://localhost:3173",
      auth,
      accounting,
      authDrain: drain,
      nextSocketId: () => 1,
      documents: {
        install: async () => {},
        capture: async () => ({ available: () => true }),
        verify: verify ?? (async () => true),
      },
    },
  );
  const run = (data = normal) =>
    handler({
      request: () => ({
        url: () => data.url,
        method: () => data.method,
        postData: () => data.body,
        headers: () => data.headers,
      }),
      fetch: async () => {
        sends++;
        order.push("fetch");
        started.resolve();
        if (fetch) return fetch();
        return {
          status: () => 200,
          headers: () => ({}),
          body: async () => {
            order.push("body");
            await body?.();
          },
        };
      },
      fulfill: async () => {
        order.push("fulfill");
        await fulfill?.();
      },
      abort: async () => {
        aborts++;
        order.push("abort");
        await abort?.();
      },
    });
  return {
    accounting,
    drain,
    events,
    started,
    order,
    run,
    auth,
    counts: () => ({ sends, aborts }),
    close: async (options = {}) =>
      closeOwnedRuntime({
        contexts: [
          {
            close: async () => {
              order.push("context-close");
              await options.contextClose?.();
            },
          },
        ],
        browser: {
          close: async () => {
            order.push("browser-close");
          },
        },
        ownedAuth: {
          close: async () => {
            order.push("exact-owned-cleanup");
            return [];
          },
        },
        accounting,
        authDrain: drain,
        drainDeadlineMs: options.deadline ?? 100,
        closeDeadlineMs: 100,
      }),
  };
}
test("installed delayed body and fulfillment drain completely before context/browser close and owned cleanup", async () => {
  const body = deferred(),
    fulfill = deferred(),
    bodyStarted = deferred(),
    fulfillStarted = deferred();
  const f = await fixture({
    body: () => {
      bodyStarted.resolve();
      return body.promise;
    },
    fulfill: () => {
      fulfillStarted.resolve();
      return fulfill.promise;
    },
  });
  const pending = f.run();
  await bodyStarted.promise;
  const closing = f.close();
  await Promise.resolve();
  assert.ok(!f.order.includes("context-close"));
  body.resolve();
  await fulfillStarted.promise;
  assert.ok(!f.order.includes("context-close"));
  assert.equal(f.accounting.state.authDeliveries[0].status, "responded");
  fulfill.resolve();
  await pending;
  assert.deepEqual(await closing, []);
  assert.deepEqual(f.order, [
    "fetch",
    "body",
    "fulfill",
    "context-close",
    "browser-close",
    "exact-owned-cleanup",
  ]);
  f.accounting.closed();
  assert.equal(f.accounting.safe(), true);
  assert.equal(f.drain.summary().pendingHandlers, 0);
  assert.doesNotMatch(
    JSON.stringify(f.events),
    /sess_owned|FAKE_ORG|https|token=/,
  );
});
test("shutdown race revalidates exact admitted auth then confirms not-sent abort without a delivery", async () => {
  const verified = deferred(),
    release = deferred();
  const f = await fixture({
    verify: async () => {
      verified.resolve();
      await release.promise;
      return true;
    },
  });
  const pending = f.run();
  await verified.promise;
  const closing = f.close();
  release.resolve();
  await pending;
  assert.deepEqual(await closing, []);
  assert.deepEqual(f.counts(), { sends: 0, aborts: 1 });
  assert.equal(f.accounting.state.authDeliveries.length, 0);
  assert.equal(f.accounting.state.refusals.length, 0);
  assert.equal(f.accounting.state.uncertainties.length, 0);
  assert.equal(f.drain.summary().cancellations[0].abortConfirmed, true);
  f.accounting.closed();
  assert.equal(f.accounting.safe(), true);
});
test("only otherwise-admitted owned auth can cancel; unknown endpoint/stale proof/prior failure remains refused", async () => {
  for (const reason of [
    "endpoint",
    "proof",
    "prior-refusal",
    "prior-uncertainty",
  ]) {
    const f = await fixture({ verify: async () => reason !== "proof" });
    f.drain.freeze();
    if (reason === "prior-refusal") f.accounting.refuse("prior");
    if (reason === "prior-uncertainty") f.accounting.uncertain("prior");
    await f.run(
      reason === "endpoint"
        ? { ...normal, url: normal.url.replace("sess_owned", "sess_foreign") }
        : normal,
    );
    assert.equal(f.counts().sends, 0);
    assert.equal(f.drain.summary().cancellations.length, 0);
    assert.ok(f.accounting.state.refusals.length);
    assert.equal(f.accounting.safe(), false);
  }
});
test("not-sent abort rejection stays unsafe and cleanup still runs", async () => {
  const f = await fixture({
    abort: async () => {
      throw Error("PRIVATE_ERROR");
    },
  });
  f.drain.freeze();
  await f.run();
  await f.close();
  assert.equal(f.counts().sends, 0);
  assert.equal(f.drain.summary().cancellations[0].abortConfirmed, false);
  assert.ok(f.accounting.state.uncertainties.length);
  assert.equal(f.order.at(-1), "exact-owned-cleanup");
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_ERROR/);
});
test("delivered timeout stays unaccounted and cleanup proceeds even when drain deadline expires", async () => {
  const response = deferred();
  const f = await fixture({ fetch: () => response.promise });
  const pending = f.run();
  await f.started.promise;
  const failures = await f.close({
    deadline: 5,
    contextClose: async () => response.reject(Error("PRIVATE_DISCONNECT")),
  });
  await pending;
  assert.ok(failures.some((x) => x.name === "AuthDrainDeadlineExceeded"));
  assert.equal(f.accounting.state.authDeliveries[0].status, "forwarded");
  assert.equal(f.order.at(-1), "exact-owned-cleanup");
  assert.ok(f.accounting.state.uncertainties.length);
  assert.equal(f.accounting.safe(), false);
  assert.equal(f.drain.summary().deliveries[0].phase, "fetch");
  assert.equal(f.drain.summary().deliveries[0].errorType, "Error");
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_DISCONNECT/);
});
test("completed response but failed fulfillment remains distinct and unsafe", async () => {
  const f = await fixture({
    fulfill: async () => {
      throw Error("PRIVATE_CLOSE");
    },
  });
  await f.run();
  await f.close();
  const d = f.drain.summary().deliveries[0];
  assert.equal(d.responseComplete, true);
  assert.equal(d.fulfilled, false);
  assert.equal(d.phase, "fulfill");
  assert.equal(f.accounting.state.authDeliveries[0].status, "responded");
  assert.equal(f.order.at(-1), "exact-owned-cleanup");
  assert.equal(f.accounting.safe(), false);
});
test("freeze forbids every new accounted auth delivery and never releases a held business write", () => {
  const a = createAccounting(),
    d = createAuthDrain(a);
  const held = a.hold(1, {
    udfPath: "fake",
    requestId: 1,
    args: [{ requestId: "owned-fake" }],
  });
  d.freeze();
  assert.throws(() => a.authStart("/auth-handshake-read"));
  assert.throws(() =>
    a.forward(
      held,
      () => assert.fail("write delivered"),
      () => true,
    ),
  );
  assert.equal(held.status, "held");
  a.closed();
  assert.equal(held.status, "abandoned-before-send");
});
test("rejected tracked handler marks sticky uncertainty and drain still allows exact cleanup", async () => {
  const f = await fixture();
  await assert.rejects(
    f.drain.track(async () => {
      throw Error("PRIVATE");
    }),
  );
  await f.close();
  assert.ok(f.accounting.state.uncertainties.length);
  assert.equal(f.order.at(-1), "exact-owned-cleanup");
  assert.equal(f.accounting.safe(), false);
});

test("late response after drain deadline cannot clear uncertainty even when second drain completes", async () => {
  const response = deferred();
  const f = await fixture({ fetch: () => response.promise });
  const pending = f.run();
  await f.started.promise;
  const failures = await f.close({
    deadline: 5,
    contextClose: async () =>
      response.resolve({
        status: () => 200,
        headers: () => ({}),
        body: async () => {},
      }),
  });
  await pending;
  assert.ok(failures.some((x) => x.name === "AuthDrainDeadlineExceeded"));
  assert.equal(f.accounting.state.authDeliveries[0].status, "responded");
  assert.equal(f.drain.summary().deliveries[0].fulfilled, true);
  f.accounting.closed();
  assert.equal(f.accounting.safe(), false);
});
test("drain rejection or freeze exception still closes resources and attempts exact auth cleanup", async () => {
  for (const operation of ["freeze", "drain"]) {
    const calls = [],
      accounting = createAccounting();
    const fake = { freeze: () => {}, drain: async () => null };
    fake[operation] = () => {
      throw Error("PRIVATE");
    };
    const failures = await closeOwnedRuntime({
      contexts: [{ close: async () => calls.push("context") }],
      browser: { close: async () => calls.push("browser") },
      ownedAuth: {
        close: async () => {
          calls.push("auth");
          return [];
        },
      },
      accounting,
      authDrain: fake,
    });
    assert.deepEqual(calls, ["context", "browser", "auth"]);
    assert.ok(failures.every((x) => x.name === "AuthDrainRejected"));
    assert.ok(accounting.state.uncertainties.length);
    assert.equal(accounting.safe(), false);
  }
});
