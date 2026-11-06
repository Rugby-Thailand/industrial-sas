import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registrationGuard,
  validateWindow,
  correlateTarget,
  CREATE,
  COMPLETE,
  VARIANTS,
} from "./registered-guards.mjs";
import {
  installBrowserFence,
  newFencedContext,
} from "./registered-browser-fence.mjs";
import { fencedNodeTransport } from "./registered-node-fence.mjs";
import { drainOwned } from "./registered-drain.mjs";
import { claimRegistrationAttempt } from "./registered-fixture.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateLockAdmission, ROOT_CWDS } from "./registered-admission.mjs";
const creation = {
  warehouseId: "wh",
  requestId: "ui-s4-registration-00000000-0000-0000-0000-000000000000",
  code: "UI-S4-REG-20261106-ABCDEF01",
  name: "fixture",
  buildingId: "building",
  floorId: "floor-id",
};
const payload = {
  warehouseId: "wh",
  locationId: "delivered",
  buildingId: "building",
  expectedVersion: 1,
  floorNumber: 1,
  xMm: 0,
  yMm: 3000,
  widthMm: 1000,
  depthMm: 1000,
  maxStackHeightMm: 1000,
};
const message = (args = payload, type = "Mutation", path = COMPLETE) =>
  JSON.stringify({
    type,
    udfPath: path,
    requestId: 1,
    args: [{ ...args, requestId: "held-command" }],
  });
const acknowledged = () => {
  const g = registrationGuard(creation);
  g.claimCreation(CREATE, creation);
  g.acknowledgeCreation({
    ok: true,
    value: { written: true, documentId: "delivered" },
  });
  return g;
};

test("the creation attempt latch survives a different loop or snapshot name", () => {
  const directory = mkdtempSync(join(tmpdir(), "s4-guard-test-"));
  try {
    claimRegistrationAttempt(directory, creation, {
      loop: "1",
      snapshot: "first",
    });
    assert.throws(
      () =>
        claimRegistrationAttempt(directory, creation, {
          loop: "2",
          snapshot: "second",
        }),
      { code: "EEXIST" },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("closed, expired or wrong-purpose snapshot windows cannot authorize a runner", () => {
  const window = {
    status: "OPEN",
    stage: 4,
    purpose: "registered-location-capture",
    snapshotId: "root-snapshot",
    expiresAt: "2026-11-07T00:00:00Z",
    creation,
    expectedBuildingCode: "PAGINATION-0001",
    expectedFloorNumber: 1,
  };
  const now = Date.parse("2026-11-06T00:00:00Z");
  assert.deepEqual(validateWindow(window, now), window);
  for (const patch of [
    { status: "CLOSED" },
    { purpose: "another-task" },
    { stage: 3 },
    { expiresAt: "2026-11-05T00:00:00Z" },
    { creation: { ...creation, extra: "write" } },
  ])
    assert.throws(() => validateWindow({ ...window, ...patch }, now));
});
test("the only creation transport must match every approved argument and cannot be retried", () => {
  for (const wrong of [
    { ...creation, floorId: "other" },
    { ...creation, code: "DEMO" },
    { ...creation, extra: true },
  ])
    assert.throws(() =>
      registrationGuard(creation).claimCreation(CREATE, wrong),
    );
  const g = registrationGuard(creation);
  g.claimCreation(CREATE, creation);
  assert.throws(() => g.claimCreation(CREATE, creation));
  assert.equal(g.state.creationAttempts, 1);
});
test("all browser creation, action, malformed and unexpected writes are blocked", () => {
  const g = acknowledged();
  for (const raw of [
    message(creation, "Mutation", CREATE),
    message(payload, "Action"),
    "{broken",
    message({ ...payload, locationId: "other" }),
    message({ ...payload, extra: true }),
  ])
    assert.equal(g.websocket(raw, "en-mobile", payload).forward, false);
  assert.equal(g.state.held.length, 0);
  assert.equal(g.state.forwardedBrowserWrites, 0);
});
test("even a mistaken caller cannot forward a mutation through the read-frame boundary", () => {
  const g = acknowledged(),
    sent = [];
  g.forwardReadFrame(JSON.stringify({ type: "Connect" }), (m) => sent.push(m));
  assert.throws(() => g.forwardReadFrame(message(), (m) => sent.push(m)));
  assert.throws(() =>
    g.forwardReadFrame(
      JSON.stringify({ type: "Authenticate", tokenType: "Admin" }),
      (m) => sent.push(m),
    ),
  );
  assert.equal(sent.length, 1);
  assert.equal(g.state.forwardedBrowserWrites, 0);
});
test("context-wide HTTP and websocket fences must be installed before any page exists", async () => {
  const calls = [],
    g = acknowledged();
  const context = {
    exposeBinding: async () => {},
    addInitScript: async () => {},
    pages: () => [],
    route: async (pattern, handler) => calls.push(["http", pattern, handler]),
    routeWebSocket: async (pattern, handler) =>
      calls.push(["ws", pattern, handler]),
  };
  await installBrowserFence(context, g, {
    backendOrigin: "http://127.0.0.1:3370",
    clerkOrigin: "https://test.clerk.accounts.dev",
  });
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["http", "ws"],
  );
  await assert.rejects(() =>
    installBrowserFence({ ...context, pages: () => [{}] }, g, {}),
  );
});
test("exactly four variant commands are held with no forwarding or duplicate allowance", () => {
  const g = acknowledged();
  for (const variant of VARIANTS)
    assert.deepEqual(g.websocket(message(), variant, payload), {
      forward: false,
      held: true,
    });
  assert.equal(g.state.held.length, 4);
  assert.equal(g.state.forwardedBrowserWrites, 0);
  assert.equal(g.websocket(message(), VARIANTS[0], payload).forward, false);
  assert.equal(g.state.held.length, 4);
  assert.ok(g.state.violations.length);
});
test("HTTP fallback mutations, app actions and unknown hosts cannot bypass the websocket fence", () => {
  const g = acknowledged(),
    backend = "http://127.0.0.1:3370",
    clerk = "https://test.clerk.accounts.dev";
  assert.equal(
    g.browserHttp("POST", backend + "/api/query", backend, clerk),
    true,
  );
  assert.equal(
    g.browserHttp("POST", clerk + "/v1/client", backend, clerk),
    true,
  );
  for (const url of [
    backend + "/api/mutation",
    backend + "/api/action",
    "http://127.0.0.1:3174/en/page",
    "https://other.clerk.accounts.dev/v1/client",
  ])
    assert.equal(g.browserHttp("POST", url, backend, clerk), false);
});
test("target floorNumber is correlated through the exact fresh floor rather than a nonexistent target floorId", () => {
  const building = {
      buildingId: "building",
      warehouseId: "wh",
      status: "ACTIVE",
    },
    floor = { floorId: "floor-id", floorNumber: 1 };
  const target = {
    found: true,
    layoutPending: true,
    locationId: "delivered",
    code: creation.code,
    buildingId: "building",
    floorNumber: 1,
    version: 1,
  };
  correlateTarget(target, creation, building, floor, "delivered");
  assert.throws(() =>
    correlateTarget(
      target,
      creation,
      building,
      { ...floor, floorId: "other" },
      "delivered",
    ),
  );
  assert.throws(() =>
    correlateTarget(
      { ...target, floorNumber: 2 },
      creation,
      building,
      floor,
      "delivered",
    ),
  );
});
test("a mismatched delivery ID or ambiguous creation never becomes safe through a later read", () => {
  const g = acknowledged();
  assert.throws(() => g.observeResolvedId("other"));
  g.observeResolvedId("delivered");
  assert.equal(g.state.uncertain, true);
  const ambiguous = registrationGuard(creation);
  ambiguous.claimCreation(CREATE, creation);
  ambiguous.creationFailed();
  assert.throws(() => ambiguous.observeResolvedId(undefined));
  assert.equal(ambiguous.state.uncertain, true);
});
test("drain requires all contexts, auth session, HTTP transport and four held variants; restore is always required", () => {
  const g = acknowledged();
  for (const variant of VARIANTS) g.websocket(message(), variant, payload);
  const closed = {
    contextsClosed: true,
    sessionRevoked: true,
    browserClosed: true,
    inFlightHttp: 0,
  };
  assert.deepEqual(g.assessDrain(closed), {
    transportDrained: true,
    requiresRootRestore: true,
    quarantine: false,
  });
  for (const patch of [
    { contextsClosed: false },
    { sessionRevoked: false },
    { browserClosed: false },
    { inFlightHttp: 1 },
  ])
    assert.equal(g.assessDrain({ ...closed, ...patch }).quarantine, true);
  g.creationFailed();
  assert.equal(g.assessDrain(closed).quarantine, true);
});

test("Node transport rejects repeated, changed, action and closed-window delivery before fetch", async () => {
  let calls = 0;
  const backendOrigin = "http://127.0.0.1:3370";
  const init = (args = creation, path = CREATE) => ({
    method: "POST",
    body: JSON.stringify({ path, format: "convex_encoded_json", args: [args] }),
  });
  const g = registrationGuard(creation);
  const transport = fencedNodeTransport({
    backendOrigin,
    guard: g,
    validateAdmission: () => {},
    fetchImpl: async () => {
      calls++;
      return new Response("{}");
    },
  });
  await assert.rejects(() =>
    transport.fetch(
      backendOrigin + "/api/mutation",
      init({ ...creation, floorId: "other" }),
    ),
  );
  await assert.rejects(() =>
    transport.fetch(backendOrigin + "/api/action", init()),
  );
  await assert.rejects(() =>
    transport.fetch(backendOrigin + "/api/mutation", init()),
  );
  assert.equal(calls, 0);
  const clean = fencedNodeTransport({
    backendOrigin,
    guard: registrationGuard(creation),
    validateAdmission: () => {},
    fetchImpl: async () => {
      calls++;
      return new Response("{}");
    },
  });
  await clean.fetch(backendOrigin + "/api/mutation", init());
  await assert.rejects(() =>
    clean.fetch(backendOrigin + "/api/mutation", init()),
  );
  await assert.rejects(() =>
    transport.fetch(backendOrigin + "/api/mutation", init()),
  );
  assert.equal(calls, 1);
  const closed = fencedNodeTransport({
    backendOrigin,
    guard: registrationGuard(creation),
    validateAdmission: () => {
      throw Error("Window closed");
    },
    fetchImpl: async () => {
      calls++;
      return new Response("{}");
    },
  });
  await assert.rejects(() =>
    closed.fetch(backendOrigin + "/api/mutation", init()),
  );
  assert.equal(calls, 1);
  await transport.drain();
  await assert.rejects(() =>
    transport.fetch(backendOrigin + "/api/query", init()),
  );
});

test("timeout with noncooperative transport remains in flight and quarantined until actual settlement", async () => {
  let release;
  const g = registrationGuard(creation);
  const transport = fencedNodeTransport({
    backendOrigin: "http://127.0.0.1:3370",
    guard: g,
    validateAdmission: () => {},
    timeoutMs: 5,
    fetchImpl: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  await assert.rejects(() =>
    transport.fetch("http://127.0.0.1:3370/api/mutation", {
      method: "POST",
      body: JSON.stringify({
        path: CREATE,
        format: "convex_encoded_json",
        args: [creation],
      }),
    }),
  );
  assert.equal(g.state.uncertain, true);
  assert.equal((await transport.drain(5)).inFlightHttp, 1);
  release(new Response("{}"));
  assert.equal((await transport.drain(100)).inFlightHttp, 0);
  assert.equal(g.state.uncertain, true);
});

test("every socket and context closure is attempted even if a socket close rejects", async () => {
  let handle,
    closes = 0;
  const g = acknowledged();
  const context = {
    exposeBinding: async () => {},
    addInitScript: async () => {},
    pages: () => [],
    route: async () => {},
    routeWebSocket: async (_, fn) => {
      handle = fn;
    },
    close: async () => {
      closes++;
    },
  };
  const fence = await installBrowserFence(context, g, {
    backendOrigin: "http://127.0.0.1:3370",
  });
  const endpoint = {
    onMessage: () => {},
    onClose: () => {},
    close: async () => {
      closes++;
      throw Error("close failed");
    },
  };
  handle({
    ...endpoint,
    url: () => "ws://127.0.0.1:3370/api/sync",
    connectToServer: () => endpoint,
  });
  await assert.rejects(() => fence.close());
  assert.equal(closes, 3);
  assert.ok(
    g.state.violations.includes("Owned context or socket closure failed"),
  );
});

test("real adapter callbacks hold all four commands, block HTTP redirects, and never call server.send with a write", async () => {
  const g = acknowledged();
  const sent = [],
    closed = [];
  for (const variant of VARIANTS) {
    let http, socket, outgoing;
    const server = {
      send: (raw) => sent.push(JSON.parse(raw)),
      onMessage: () => {},
      onClose: () => {},
      close: async () => {},
    };
    const context = {
      exposeBinding: async () => {},
      addInitScript: async () => {},
      pages: () => [],
      route: async (_, fn) => {
        http = fn;
      },
      routeWebSocket: async (_, fn) => {
        socket = fn;
      },
      close: async () => {
        closed.push(variant);
      },
    };
    const browser = {
      newContext: async (options) => {
        assert.equal(options.serviceWorkers, "block");
        return context;
      },
    };
    const owned = await newFencedContext(
      browser,
      g,
      { serviceWorkers: "allow" },
      {
        backendOrigin: "http://127.0.0.1:3370",
        clerkOrigin: "https://test.clerk.accounts.dev",
        variant,
        expectedCompletion: payload,
      },
    );
    socket({
      url: () => "ws://127.0.0.1:3370/api/sync",
      connectToServer: () => server,
      onMessage: (fn) => {
        outgoing = fn;
      },
      onClose: () => {},
      close: async () => {},
    });
    outgoing(message());
    assert.equal(sent.length, 0);
    let continued = false,
      aborted = false;
    await http({
      request: () => ({
        method: () => "POST",
        headers: () => ({}),
        resourceType: () => "fetch",
        url: () => "https://test.clerk.accounts.dev/v1/client",
      }),
      fetch: async (options) => {
        assert.equal(options.maxRedirects, 0);
        return { status: () => 307 };
      },
      continue: async () => {
        continued = true;
      },
      abort: async () => {
        aborted = true;
      },
    });
    assert.equal(continued, false);
    assert.equal(aborted, true);
    await owned.close();
    // Late frames after context draining cannot reach the network either.
    outgoing(JSON.stringify({ type: "Connect" }));
  }
  assert.equal(sent.length, 0);
  assert.equal(g.state.held.length, 4);
  assert.deepEqual(closed, VARIANTS);
});

test("drain attempts every owner after a hung context, failed session revoke and unsettled HTTP", async () => {
  const calls = [];
  const g = acknowledged();
  for (const variant of VARIANTS) g.websocket(message(), variant, payload);
  const result = await drainOwned({
    contexts: [
      { close: () => new Promise(() => {}) },
      {
        close: async () => {
          calls.push("second-context");
        },
      },
    ],
    revokeSession: async () => {
      calls.push("session");
      throw Error("revocation failed");
    },
    closeBrowser: async () => {
      calls.push("browser");
    },
    transport: {
      drain: async () => {
        calls.push("http");
        return { inFlightHttp: 1 };
      },
    },
    guard: g,
    timeoutMs: 5,
  });
  assert.deepEqual(calls, ["second-context", "session", "browser", "http"]);
  assert.equal(result.contextsClosed, false);
  assert.equal(result.sessionRevoked, false);
  assert.equal(result.browserClosed, true);
  assert.equal(result.inFlightHttp, 1);
  assert.equal(result.quarantine, true);
  assert.equal(result.transportDrained, false);
});

test("any prior guard refusal or uncertainty permanently disarms the exact authorized creation", () => {
  for (const refuse of [
    (g) => g.deny("prior browser refusal"),
    (g) => g.websocket("null", "auth"),
    (g) => {
      assert.throws(() => g.forwardReadFrame("{", () => {}));
    },
    (g) => g.browserHttp("POST", "invalid-url", "http://127.0.0.1:3370"),
    (g) => {
      g.state.uncertain = true;
    },
    (g) => {
      assert.throws(() =>
        g.claimCreation(CREATE, { ...creation, floorId: "other" }),
      );
    },
    (g) => g.creationFailed(),
  ]) {
    const g = registrationGuard(creation);
    refuse(g);
    assert.throws(() => g.claimCreation(CREATE, creation));
    assert.equal(g.state.creationAttempts, 0);
  }
});

test("a refusal between claim and the final fetch boundary prevents delivery", async () => {
  const g = registrationGuard(creation);
  const original = g.claimCreation;
  g.claimCreation = (...args) => {
    original(...args);
    queueMicrotask(() => g.deny("intervening refusal"));
  };
  let deliveries = 0;
  const transport = fencedNodeTransport({
    backendOrigin: "http://127.0.0.1:3370",
    guard: g,
    validateAdmission: () => {},
    fetchImpl: async () => {
      deliveries++;
      return new Response("{}");
    },
  });
  await assert.rejects(() =>
    transport.fetch("http://127.0.0.1:3370/api/mutation", {
      method: "POST",
      body: JSON.stringify({
        path: CREATE,
        format: "convex_encoded_json",
        args: [creation],
      }),
    }),
  );
  assert.equal(deliveries, 0);
  assert.equal(g.state.creationDisarmed, true);
  await transport.drain();
});

test(
  "normal per-view closure times out and reaches finally even when a socket never closes",
  { timeout: 1000 },
  async () => {
    let handle,
      contextAttempted = false,
      finallyReached = false;
    const g = acknowledged();
    const context = {
      pages: () => [],
      exposeBinding: async () => {},
      addInitScript: async () => {},
      route: async () => {},
      routeWebSocket: async (_, fn) => {
        handle = fn;
      },
      close: async () => {
        contextAttempted = true;
      },
    };
    const fence = await installBrowserFence(context, g, {
      backendOrigin: "http://127.0.0.1:3370",
      closeTimeoutMs: 5,
    });
    const endpoint = {
      onMessage: () => {},
      onClose: () => {},
      close: () => new Promise(() => {}),
    };
    handle({
      ...endpoint,
      url: () => "ws://127.0.0.1:3370/api/sync",
      connectToServer: () => endpoint,
    });
    try {
      await assert.rejects(() => fence.close());
    } finally {
      finallyReached = true;
    }
    assert.equal(contextAttempted, true);
    assert.equal(finallyReached, true);
    assert.ok(
      g.state.violations.includes("Owned context or socket closure failed"),
    );
  },
);

test("root-held admission requires the exact owner, direct controller parent and live process start identities", () => {
  const admission = {
    mode: "root-coordinator",
    ownerPid: 10,
    ownerCwd: ROOT_CWDS[0],
    ownerStartedAt: "owner-start",
    controllerPid: 11,
    controllerStartedAt: "controller-start",
  };
  const processes = {
    10: { pid: 10, parentPid: 1, startedAt: "owner-start" },
    11: { pid: 11, parentPid: 10, startedAt: "controller-start" },
  };
  const context = {
    ownerText: `10 ${ROOT_CWDS[0]}\n`,
    parentPid: 11,
    readProcess: (pid) => processes[pid],
  };
  assert.equal(
    validateLockAdmission(admission, context).mode,
    "root-coordinator",
  );
  for (const patch of [
    { mode: "stage4-direct" },
    { ownerPid: 12 },
    { ownerCwd: "/other" },
    { controllerPid: 12 },
    { ownerStartedAt: "reused-pid" },
    { controllerStartedAt: "reused-pid" },
  ])
    assert.throws(() =>
      validateLockAdmission({ ...admission, ...patch }, context),
    );
  assert.throws(() =>
    validateLockAdmission(admission, { ...context, parentPid: 20 }),
  );
  assert.throws(() =>
    validateLockAdmission(admission, {
      ...context,
      ownerText: `10 ${ROOT_CWDS[1]}`,
    }),
  );
  assert.throws(() =>
    validateLockAdmission(admission, {
      ...context,
      readProcess: (pid) =>
        pid === 11 ? { ...processes[pid], parentPid: 99 } : processes[pid],
    }),
  );
});
