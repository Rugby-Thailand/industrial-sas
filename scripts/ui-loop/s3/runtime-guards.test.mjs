// Pure guard contracts: no browser launch, auth, network, or backend writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REVIEWED,
  assertDestination,
  assertMutation,
  assertUnit,
  assertPlacement,
  createAccounting,
  frameKind,
  httpPermission,
  installContextFence,
  createFencedContext,
} from "./runtime-guards.mjs";
const run = "UIL3-20261106-0-en-phone";
const owner = {
  run,
  products: ["owned-product"],
  units: [{ id: "owned-unit", updatedAt: 42 }],
  reservationReady: true,
};
const common = {
  warehouseId: REVIEWED.warehouseId,
  requestId: "owned-request",
};
const pack = {
  quantity: 1,
  lengthMm: 1000,
  widthMm: 1000,
  heightMm: 1000,
  dimensionsChecked: true,
};
const batch = {
  ...common,
  productId: "owned-product",
  lot: run + "-B01",
  totalQuantity: 1,
  storageFormat: "PALLET",
  splitMode: "CAPACITY",
  capacity: 1,
  simplePacking: false,
  sameSize: true,
  packages: [pack],
};
const reserve = {
  ...common,
  palletId: "owned-unit",
  zoneId: REVIEWED.zoneId,
  xMm: 0,
  yMm: 0,
  rotation: 0,
  expectedMeasurementUpdatedAt: 42,
};
const surface = {
  xMm: 0,
  yMm: 0,
  zMm: 0,
  widthMm: 2000,
  depthMm: 2000,
  heightMm: 3000,
};
const rectangle = {
  xMm: 0,
  yMm: 0,
  zMm: 0,
  rotation: 0,
  widthMm: 1000,
  depthMm: 1000,
  heightMm: 1000,
};
const candidate = {
  ...rectangle,
  zoneId: REVIEWED.zoneId,
  support: surface,
  measuredAreaPartial: false,
  checks: {
    boundary: true,
    height: true,
    collision: true,
    storageCondition: "UNKNOWN",
  },
};
const zone = {
  zoneId: REVIEWED.zoneId,
  locationId: REVIEWED.locationId,
  zone: {
    xMm: 0,
    yMm: 0,
    baseElevationMm: 0,
    widthMm: 2000,
    depthMm: 2000,
    maxStackHeightMm: 3000,
  },
  occupied: [],
  unavailable: [],
  unmeasuredPalletCount: 0,
};
const unit = {
  warehouseId: REVIEWED.warehouseId,
  productId: "owned-product",
  preparationBatchId: "owned-batch",
  quantity: 1,
  storageFormat: "PALLET",
  lengthMm: 1000,
  widthMm: 1000,
  heightMm: 1000,
};
const detail = {
  pallet: { ...unit, _id: "owned-unit", status: "RESERVED" },
  placement: {
    ...rectangle,
    palletId: "owned-unit",
    zoneId: REVIEWED.zoneId,
    locationId: REVIEWED.locationId,
    status: "RESERVED",
  },
  destination: {
    zoneId: REVIEWED.zoneId,
    locationId: REVIEWED.locationId,
    support: surface,
  },
};
const message = {
  type: "Mutation",
  requestId: 1,
  udfPath: "finishedGoods/batches:commitBatch",
  args: [batch],
};
const base = "http://127.0.0.1:3173";
const auth = {
  origin: "https://guard-fixture.clerk.accounts.dev",
  orgId: "org_owned",
  ticket: "fake-owned-ticket",
  sessionId: "sess_owned",
  signInUsed: false,
  documentView: { available: () => true },
};
const sdkQuery = "__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0";
const permission = (url, method = "GET", body, headers) =>
  httpPermission(
    {
      url:
        url.startsWith(auth.origin) && !url.includes("?")
          ? `${url}?${sdkQuery}`
          : url,
      method,
      body,
      headers: headers ?? {
        "content-type": "application/x-www-form-urlencoded",
      },
    },
    { base, auth },
  );

test("commitBatch permits exactly one checked 1000mm cube for the returned owned product", () => {
  assert.doesNotThrow(() => assertMutation(message.udfPath, batch, owner));
  for (const key of [
    "lengthMm",
    "widthMm",
    "heightMm",
    "quantity",
    "dimensionsChecked",
  ]) {
    assert.throws(
      () =>
        assertMutation(
          message.udfPath,
          {
            ...batch,
            packages: [
              { ...pack, [key]: key === "dimensionsChecked" ? false : 999 },
            ],
          },
          owner,
        ),
      key,
    );
  }
  for (const patch of [
    { packages: [pack, pack] },
    { packages: [{ ...pack, fillPercent: 100 }] },
    { productId: "DEMO" },
    { lot: "DEMO" },
    { totalQuantity: 2 },
    { warehouseId: "foreign" },
    { requestId: "" },
    { simplePacking: true },
    { sameSize: false },
    { storageFormat: "BOX" },
    { capacity: 2 },
    { batchId: "existing" },
  ])
    assert.throws(() =>
      assertMutation(message.udfPath, { ...batch, ...patch }, owner),
    );
});
test("product and reservation writes reject existing IDs, extra keys, supports and stale measurements", () => {
  const product = {
    ...common,
    sku: run + "-P01",
    name: run + " product",
    unit: "pieces",
    storageCondition: "ANY",
    draft: false,
    notes: "",
    customerReference: "",
    productReference: "",
  };
  assert.doesNotThrow(() =>
    assertMutation("finishedGoods/workflow:saveProduct", product, {
      ...owner,
      products: [],
    }),
  );
  assert.throws(() =>
    assertMutation("finishedGoods/workflow:saveProduct", product, owner),
  );
  assert.throws(() =>
    assertMutation(
      "finishedGoods/workflow:saveProduct",
      { ...product, productId: "DEMO" },
      { ...owner, products: [] },
    ),
  );
  assert.doesNotThrow(() =>
    assertMutation("finishedGoods/workflow:reserve", reserve, owner),
  );
  for (const patch of [
    { palletId: "DEMO" },
    { zoneId: "another-zone" },
    { xMm: 1 },
    { yMm: 1 },
    { zMm: 0 },
    { rotation: 90 },
    { expectedMeasurementUpdatedAt: 41 },
    { supportPositionId: undefined },
    { supportPositionId: null },
    { supportPalletId: "existing" },
    { locationId: REVIEWED.locationId },
  ])
    assert.throws(() =>
      assertMutation(
        "finishedGoods/workflow:reserve",
        { ...reserve, ...patch },
        owner,
      ),
    );
  assert.throws(() =>
    assertMutation("finishedGoods/workflow:reserve", reserve, {
      ...owner,
      reservationReady: false,
    }),
  );
  for (const path of [
    "finishedGoods/workflow:confirm",
    "finishedGoods/workflow:move",
    "users:delete",
  ])
    assert.throws(() => assertMutation(path, reserve, owner));
});
test("destination pins the separately returned zone/location, empty footprint, support and elevation", () => {
  assert.doesNotThrow(() => assertDestination(candidate, zone));
  for (const patch of [
    { zoneId: "another-zone" },
    { xMm: 1 },
    { yMm: 1 },
    { zMm: 1 },
    { rotation: 90 },
    { widthMm: 999 },
    { depthMm: 999 },
    { heightMm: 999 },
    { supportPositionId: undefined },
    { supportPalletId: null },
    { measuredAreaPartial: true },
  ])
    assert.throws(() => assertDestination({ ...candidate, ...patch }, zone));
  for (const key of Object.keys(surface))
    assert.throws(() =>
      assertDestination(
        { ...candidate, support: { ...surface, [key]: 1 } },
        zone,
      ),
    );
  for (const patch of [
    { zoneId: "another-zone" },
    { locationId: "another-location" },
    { occupied: [{ status: "RESERVED" }] },
    { unavailable: [{}] },
    { unmeasuredPalletCount: 1 },
    { occupied: undefined },
  ])
    assert.throws(() => assertDestination(candidate, { ...zone, ...patch }));
  for (const key of Object.keys(zone.zone))
    assert.throws(() =>
      assertDestination(candidate, {
        ...zone,
        zone: { ...zone.zone, [key]: 1 },
      }),
    );
  for (const key of ["boundary", "collision", "height"])
    assert.throws(() =>
      assertDestination(
        { ...candidate, checks: { ...candidate.checks, [key]: false } },
        zone,
      ),
    );
});
test("persisted unit and placement must retain the reviewed ownership and geometry", () => {
  assert.doesNotThrow(() => assertUnit(unit, "owned-product", "owned-batch"));
  for (const key of ["lengthMm", "widthMm", "heightMm", "quantity"])
    assert.throws(() =>
      assertUnit({ ...unit, [key]: 999 }, "owned-product", "owned-batch"),
    );
  assert.throws(() => assertUnit(unit, "DEMO", "owned-batch"));
  assert.doesNotThrow(() => assertPlacement(detail, "owned-unit"));
  for (const key of Object.keys(rectangle))
    assert.throws(() =>
      assertPlacement(
        { ...detail, placement: { ...detail.placement, [key]: 999 } },
        "owned-unit",
      ),
    );
  for (const patch of [
    { supportPositionId: undefined },
    { supportPalletId: null },
    { locationId: "foreign" },
    { zoneId: "foreign" },
    { palletId: "DEMO" },
  ])
    assert.throws(() =>
      assertPlacement(
        { ...detail, placement: { ...detail.placement, ...patch } },
        "owned-unit",
      ),
    );
  assert.throws(() =>
    assertPlacement(
      {
        ...detail,
        destination: { ...detail.destination, support: { ...surface, zMm: 1 } },
      },
      "owned-unit",
    ),
  );
});
test("socket Actions, Events, admin auth, component paths and malformed writes are refused", () => {
  assert.equal(frameKind(message), "mutation");
  for (const bad of [
    null,
    {},
    { type: "Action" },
    { type: "Event", eventType: "ClientConnect" },
    { type: "Authenticate", tokenType: "Admin" },
    { ...message, args: [] },
    { ...message, requestId: "1" },
    { ...message, componentPath: "foreign" },
    { ...message, extra: true },
    {
      type: "ModifyQuerySet",
      modifications: [{ type: "Add", componentPath: "foreign" }],
    },
  ])
    assert.equal(frameKind(bad), "deny");
  assert.equal(frameKind({ type: "Authenticate", tokenType: "User" }), "read");
  assert.equal(
    frameKind({
      type: "ModifyQuerySet",
      modifications: [{ type: "Add", udfPath: "finishedGoods/workflow:list" }],
    }),
    "read",
  );
});
test("all HTTP write methods and backend transports are denied; only exact owned auth lifecycle is allowed", () => {
  for (const method of [
    "GET",
    "HEAD",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ]) {
    for (const url of [
      "http://127.0.0.1:3370/api/mutation",
      "http://localhost:3371/action",
      base + "/api/write",
      base + "/api%2fmutation",
      "http://[::1]:3370/api/action",
    ])
      assert.equal(permission(url, method), "deny", method + url);
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    for (const url of [
      base + "/en/finished-goods",
      "https://foreign.example/beacon",
      auth.origin + "/v1/users",
      auth.origin + "/v1/client/sessions/sess_foreign/touch",
    ])
      assert.equal(permission(url, method), "deny");
  assert.equal(permission(base + "/en/finished-goods"), "read");
  assert.equal(permission(base + "/en/finished-goods?_method=POST"), "deny");
  assert.equal(
    permission(base, "GET", undefined, { "X-HTTP-Method-Override": "POST" }),
    "deny",
  );
  assert.equal(
    permission(
      auth.origin + "/v1/client/sign_ins",
      "POST",
      "strategy=ticket&ticket=fake-owned-ticket",
    ),
    "sign-in",
  );
  for (const body of [
    "strategy=ticket&ticket=foreign",
    "strategy=password&ticket=fake-owned-ticket",
    "strategy=ticket&ticket=fake-owned-ticket&ticket=foreign",
    "strategy=ticket&ticket=fake-owned-ticket&user_id=foreign",
  ])
    assert.equal(
      permission(auth.origin + "/v1/client/sign_ins", "POST", body),
      "deny",
    );
  assert.equal(
    permission(
      auth.origin + "/v1/client/sessions/sess_owned/tokens/convex",
      "POST",
      "",
    ),
    "auth",
  );
  assert.equal(
    permission(
      auth.origin + "/v1/client/sessions/sess_owned/touch",
      "POST",
      "active_organization_id=foreign",
    ),
    "deny",
  );
});
test("restore safety requires all responses plus confirmed browser/context/session closure", () => {
  const a = createAccounting();
  const entry = a.hold(1, message);
  let sends = 0;
  a.forward(
    entry,
    () => sends++,
    () => true,
  );
  assert.equal(sends, 1);
  assert.equal(a.safe(), false);
  a.respond(1, { requestId: 1, success: true });
  assert.equal(a.safe(), false);
  const authEntry = a.authStart("/v1/client/sessions/sess_owned/touch");
  a.closed();
  assert.equal(a.safe(), false);
  a.authRespond(authEntry, 200);
  assert.equal(a.safe(), true);
  assert.throws(() =>
    a.forward(
      entry,
      () => sends++,
      () => true,
    ),
  );
  assert.equal(sends, 1);
});
test("disconnect, timeout, missing/unknown/duplicate responses and send failure remain unsafe", () => {
  for (const fail of [
    (a) => a.disconnect(1),
    (a) => a.uncertain("Timed out awaiting delivered response"),
    (a) => a.respond(2, { requestId: 1, success: true }),
    (a) => a.respond(1, { requestId: 1 }),
    (a) => a.refuse("Unexpected write"),
  ]) {
    const a = createAccounting();
    const entry = a.hold(1, message);
    a.forward(
      entry,
      () => {},
      () => true,
    );
    fail(a);
    a.respond(1, { requestId: 1, success: true });
    a.closed();
    assert.equal(a.safe(), false);
  }
  const a = createAccounting();
  const entry = a.hold(1, message);
  assert.throws(() =>
    a.forward(
      entry,
      () => {
        throw Error("send failure");
      },
      () => true,
    ),
  );
  a.respond(1, { requestId: 1, success: true });
  a.closed();
  assert.equal(a.safe(), false);
  const b = createAccounting();
  const other = b.hold(1, message);
  b.forward(
    other,
    () => {},
    () => true,
  );
  b.closed();
  assert.equal(b.safe(), false);
  b.respond(1, { requestId: 1, success: true });
  b.respond(1, { requestId: 1, success: true });
  assert.equal(b.safe(), false);
});
test("never-delivered held operations are abandoned; retries and duplicate requests cannot be sent", () => {
  const a = createAccounting();
  const held = a.hold(1, message);
  assert.throws(() => a.hold(2, { ...message, requestId: 2 }));
  a.disconnect(1);
  a.closed();
  assert.equal(a.safe(), true);
  assert.throws(() =>
    a.forward(
      held,
      () => assert.fail("must not send"),
      () => true,
    ),
  );
});

// Context-level doubles exercise the installed handlers for several independent
// sockets/HTTP callers without creating any browser, session or connection.
async function fixture(onMutation, diagnostic, extras = {}) {
  const handlers = {};
  const accounting = createAccounting();
  let id = 0;
  await installContextFence(
    {
      exposeBinding: async () => {},
      addInitScript: async () => {},
      route: async (_, handler) => {
        handlers.http = handler;
      },
      routeWebSocket: async (_, handler) => {
        handlers.socket = handler;
      },
    },
    {
      base,
      auth: { ...auth, ...extras.auth },
      documents: extras.documents,
      accounting,
      onMutation,
      nextSocketId: () => ++id,
      diagnostic,
    },
  );
  return { handlers, accounting };
}
function socket(url = "ws://127.0.0.1:3370/api/1.38.0/sync") {
  const server = {
    sent: [],
    send(raw) {
      this.sent.push(raw);
    },
    onMessage(fn) {
      this.message = fn;
    },
    onClose(fn) {
      this.closed = fn;
    },
    async close() {},
  };
  return {
    server,
    connected: false,
    sent: [],
    url: () => url,
    connectToServer() {
      this.connected = true;
      return server;
    },
    send(raw) {
      this.sent.push(raw);
    },
    onMessage(fn) {
      this.message = fn;
    },
    onClose(fn) {
      this.closed = fn;
    },
    async close() {},
  };
}
test("context fence blocks Actions from both main and popup sockets and all unknown endpoints", async () => {
  const { handlers, accounting } = await fixture();
  for (const pageName of ["main", "popup", "second context caller"]) {
    const ws = socket();
    handlers.socket(ws);
    ws.message(
      JSON.stringify({
        type: "Action",
        udfPath: "any:write",
        args: [{ pageName }],
      }),
    );
    assert.equal(ws.server.sent.length, 0);
  }
  const other = socket("ws://127.0.0.1:3371/action");
  handlers.socket(other);
  assert.equal(other.connected, false);
  assert.equal(accounting.state.refusals.length, 4);
  accounting.closed();
  assert.equal(accounting.safe(), false);
});
test("read-only context rejects Mutation while owned context holds approved delivery before release", async () => {
  const read = await fixture();
  const ws = socket();
  read.handlers.socket(ws);
  ws.message(JSON.stringify(message));
  assert.equal(ws.server.sent.length, 0);
  assert.equal(read.accounting.state.refusals.length, 1);
  let release;
  const owned = await fixture(({ socket: id, message: msg, send }) => {
    assertMutation(msg.udfPath, msg.args[0], owner);
    const entry = owned.accounting.hold(id, msg);
    release = () => owned.accounting.forward(entry, send, () => true);
  });
  const rw = socket();
  owned.handlers.socket(rw);
  rw.message(JSON.stringify(message));
  assert.equal(rw.server.sent.length, 0);
  release();
  assert.equal(rw.server.sent.length, 1);
  rw.server.message(
    JSON.stringify({ type: "MutationResponse", requestId: 1, success: true }),
  );
  assert.equal(owned.accounting.safe(), false);
  owned.accounting.closed();
  assert.equal(owned.accounting.safe(), true);
});
test("HTTP fence aborts forbidden writes before fetch and refuses redirects without following them", async () => {
  const { handlers, accounting } = await fixture();
  let fetched = 0;
  let aborted = 0;
  const route = (url, method, status) => ({
    request: () => ({
      url: () => url,
      method: () => method,
      postData: () => "",
      headers: () => ({}),
    }),
    async fetch(options) {
      fetched++;
      assert.equal(options.maxRedirects, 0);
      assert.equal(options.maxRetries, 0);
      return { status: () => status, body: async () => Buffer.from("") };
    },
    async abort() {
      aborted++;
    },
    async fulfill() {
      assert.fail("must not fulfill denied/redirected request");
    },
  });
  await handlers.http(route(base + "/en/finished-goods", "POST", 200));
  assert.equal(fetched, 0);
  assert.equal(aborted, 1);
  await handlers.http(route(base + "/en/finished-goods", "GET", 307));
  assert.equal(fetched, 1);
  assert.equal(aborted, 2);
  assert.equal(accounting.state.refusals.length, 2);
});

test("failed HTTP diagnostics omit tickets, session IDs, headers, bodies and error messages", async () => {
  const events = [];
  const { handlers } = await fixture(undefined, (event) => events.push(event));
  await handlers.http({
    request: () => ({
      url: () => base + "/th/sign-in?__clerk_ticket=private-ticket",
      method: () => "GET",
      postData: () => "private-body",
      headers: () => ({ authorization: "private-header" }),
    }),
    fetch: async () => ({ status: () => 307 }),
    abort: async () => {},
  });
  await handlers.http({
    request: () => ({
      url: () => auth.origin + "/v1/client/sessions/sess_private/unapproved",
      method: () => "POST",
      postData: () => "private-body",
      headers: () => ({ authorization: "private-header" }),
    }),
    fetch: async () => assert.fail("denied transport must not fetch"),
    abort: async () => {},
  });
  assert.deepEqual(
    events.map(({ requestShape, ...event }) => event),
    [
      {
        kind: "owned-http-handler-error",
        origin: "app",
        method: "GET",
        path: "/th/sign-in",
        phase: "auth-redirect",
        status: 307,
        errorType: "TypeError",
        deliverySequence: null,
        responseComplete: false,
        fulfilled: false,
      },
      {
        origin: "auth",
        method: "POST",
        path: "/v1/client/sessions/[redacted]/[redacted]",
        phase: "permission-denied",
      },
    ],
  );
  assert.deepEqual(events[1].requestShape.bodyFieldKeys, []);
  assert.equal(events[1].requestShape.contentType, "[absent]");
  assert.doesNotMatch(JSON.stringify(events), /private|clerk_ticket/);
});

test("every context blocks service workers and installs HTTP/socket fences before its first page", async () => {
  const contexts = [];
  const order = [];
  const browser = {
    async newContext(options) {
      assert.equal(options.serviceWorkers, "block");
      return {
        async exposeBinding() {
          order.push("worker-report");
        },
        async addInitScript() {
          order.push("worker-block");
        },
        async route() {
          order.push("HTTP");
        },
        async routeWebSocket() {
          order.push("WebSocket");
        },
        async newPage() {
          order.push("page");
        },
      };
    },
  };
  for (let i = 0; i < 2; i++) {
    const context = await createFencedContext(
      browser,
      { serviceWorkers: "allow" },
      contexts,
      { base, auth, accounting: createAccounting(), nextSocketId: () => 1 },
    );
    await context.newPage();
  }
  assert.deepEqual(order, [
    "worker-block",
    "HTTP",
    "WebSocket",
    "page",
    "worker-block",
    "HTTP",
    "WebSocket",
    "page",
  ]);
  assert.equal(contexts.length, 2);
});
test("auth timeout remains unsafe and a known own-session response is fully accounted", async () => {
  for (const timeout of [false, true]) {
    const capability = { available: () => true, matchesOwnedTouch: () => true };
    const { handlers, accounting } = await fixture(undefined, undefined, {
      auth: { durableSessionId: "sess_owned" },
      documents: {
        install: async () => {},
        capture: async () => capability,
        verify: async () => true,
        consumeSessionTouch: () => {},
      },
    });
    let fulfilled = false;
    await handlers.http({
      request: () => ({
        url: () =>
          auth.origin + "/v1/client/sessions/sess_owned/touch?" + sdkQuery,
        method: () => "POST",
        postData: () => "active_organization_id=org_owned",
        headers: () => ({
          "content-type": "application/x-www-form-urlencoded",
        }),
      }),
      async fetch() {
        if (timeout) throw Error("simulated timeout");
        return { status: () => 200, body: async () => Buffer.from("{}") };
      },
      async fulfill() {
        fulfilled = true;
      },
      async abort() {},
    });
    accounting.closed();
    assert.equal(fulfilled, !timeout);
    assert.equal(accounting.safe(), !timeout);
    assert.equal(accounting.state.authDeliveries.length, 1);
  }
});

test("hold then refusal, uncertainty, disarm or closure cannot deliver at final release", () => {
  for (const reason of [
    "refusal",
    "uncertainty",
    "disarmed",
    "socket-closed",
    "sessions-closed",
  ]) {
    const a = createAccounting();
    const entry = a.hold(1, message);
    let armed = true;
    let live = true;
    let sent = 0;
    if (reason === "refusal") a.refuse("intervening Action");
    if (reason === "uncertainty") a.uncertain("intervening timeout");
    if (reason === "disarmed") armed = false;
    if (reason === "socket-closed") live = false;
    if (reason === "sessions-closed") a.closed();
    assert.throws(
      () =>
        a.forward(
          entry,
          () => sent++,
          () => armed && live,
        ),
      reason,
    );
    assert.equal(sent, 0, reason);
  }
});

test("installed socket adapter cannot release a held mutation after another frame is refused", async () => {
  let release;
  const owned = await fixture(({ socket: id, message: msg, send, isLive }) => {
    assertMutation(msg.udfPath, msg.args[0], owner);
    const entry = owned.accounting.hold(id, msg);
    release = () => owned.accounting.forward(entry, send, isLive);
  });
  const ws = socket();
  owned.handlers.socket(ws);
  ws.message(JSON.stringify(message));
  assert.equal(ws.server.sent.length, 0);
  ws.message(
    JSON.stringify({
      type: "Action",
      requestId: 2,
      udfPath: "guard:unapproved",
      args: [],
    }),
  );
  assert.throws(release);
  assert.equal(ws.server.sent.length, 0);
  assert.ok(owned.accounting.state.refusals.length > 0);
});
