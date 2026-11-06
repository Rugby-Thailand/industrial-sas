// Exercise the installed context fence. No browser, auth, network or backend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
const query = (id, path = "finishedGoods/workflow:getProduct") => ({
  type: "ModifyQuerySet",
  baseVersion: 0,
  newVersion: 1,
  modifications: [{ type: "Add", queryId: id, udfPath: path, args: [] }],
});
async function fixture(readFault, onMutation) {
  const handlers = {};
  const diagnostics = [];
  const accounting = createAccounting();
  await installContextFence(
    {
      cookies: async () => [],
      exposeBinding: async () => {},
      addInitScript: async () => {},
      route: async (_, h) => {
        handlers.http = h;
      },
      routeWebSocket: async (_, h) => {
        handlers.socket = h;
      },
    },
    {
      base: "http://localhost:3173",
      auth: { origin: "https://fake.clerk.accounts.dev" },
      accounting,
      readFault,
      onMutation,
      nextSocketId: () => 1,
      diagnostic: (event) => diagnostics.push(event),
    },
  );
  return { handlers, accounting, diagnostics };
}
function socket() {
  const server = {
    sent: [],
    closed: 0,
    send(raw) {
      this.sent.push(JSON.parse(raw));
    },
    close: async () => {
      server.closed++;
    },
    onClose(h) {
      this.onclose = h;
    },
    onMessage(h) {
      this.receive = h;
    },
  };
  const client = {
    sent: [],
    closed: 0,
    url: () => "ws://127.0.0.1:3370/api/1.38.0/sync",
    connectToServer: () => server,
    send(raw) {
      this.sent.push(JSON.parse(raw));
    },
    close: async () => {
      client.closed++;
    },
    onClose(h) {
      this.onclose = h;
    },
    onMessage(h) {
      this.receive = h;
    },
  };
  return { client, server };
}
test("both simulated states refuse unknown/actions/mutations/admin frames before they can reach server", async () => {
  for (const readFault of ["unreachable", "product-query-error"])
    for (const message of [
      { type: "Unknown" },
      { type: "Action", requestId: 1, udfPath: "fake:write", args: [{}] },
      { type: "Mutation", requestId: 1, udfPath: "fake:write", args: [{}] },
      {
        type: "Authenticate",
        tokenType: "Admin",
        value: "FAKE",
        baseVersion: 0,
      },
      { ...query(1), componentPath: "fake" },
    ]) {
      const f = await fixture(readFault);
      const { client, server } = socket();
      f.handlers.socket(client);
      client.receive(JSON.stringify(message));
      assert.equal(server.sent.length, 0);
      assert.equal(f.accounting.state.refusals.length, 1);
      assert.equal(f.accounting.state.deliveries.length, 0);
      assert.ok(client.closed);
    }
});
test("product fault alters only the matching query response after classification; other responses remain intact", async () => {
  const f = await fixture("product-query-error");
  const { client, server } = socket();
  f.handlers.socket(client);
  client.receive(JSON.stringify(query(1)));
  client.receive(JSON.stringify(query(2, "finishedGoods/workflow:getPallet")));
  assert.equal(server.sent.length, 2);
  server.receive(
    JSON.stringify({
      type: "Transition",
      modifications: [
        { type: "QueryUpdated", queryId: 1, value: "FAKE", journal: "fake" },
        { type: "QueryUpdated", queryId: 2, value: "OTHER" },
      ],
    }),
  );
  assert.equal(client.sent[0].modifications[0].type, "QueryFailed");
  assert.equal(client.sent[0].modifications[1].type, "QueryUpdated");
  server.receive(
    JSON.stringify({ type: "MutationResponse", requestId: 99, success: true }),
  );
  assert.equal(f.accounting.state.uncertainties.length, 1);
  assert.equal(client.sent[1].type, "MutationResponse");
  server.receive(
    JSON.stringify({ type: "ActionResponse", requestId: 100, success: true }),
  );
  assert.equal(f.accounting.state.uncertainties.length, 2);
});
test("unreachable state forwards protocol connection but closes classified query subscriptions without delivering them", async () => {
  const f = await fixture("unreachable");
  const { client, server } = socket();
  f.handlers.socket(client);
  client.receive(
    JSON.stringify({ type: "Connect", sessionId: "FAKE", connectionCount: 0 }),
  );
  assert.equal(server.sent.length, 1);
  client.receive(JSON.stringify(query(1)));
  assert.equal(server.sent.length, 1);
  assert.ok(server.closed);
  assert.ok(client.closed);
  assert.equal(f.accounting.state.deliveries.length, 0);
  assert.equal(f.accounting.state.refusals.length, 0);
});
test("simulated read contexts keep HTTP write denial and reject a mutation capability before installing routes", async () => {
  for (const mode of ["unreachable", "product-query-error"]) {
    const f = await fixture(mode);
    let fetched = 0,
      aborted = 0;
    await f.handlers.http({
      request: () => ({
        url: () => "http://localhost:3173/api/write",
        method: () => "POST",
        postData: () => "FAKE",
        headers: () => ({}),
      }),
      fetch: async () => {
        fetched++;
      },
      abort: async () => {
        aborted++;
      },
    });
    assert.equal(fetched, 0);
    assert.equal(aborted, 1);
    assert.equal(f.accounting.state.refusals.length, 1);
    await assert.rejects(
      fixture(mode, () => assert.fail("must not expose mutations")),
    );
  }
});

test("installed denied-HTTP adapter emits only safe field/override metadata and sends no request", async () => {
  const f = await fixture();
  let fetched = 0;
  await f.handlers.http({
    request: () => ({
      url: () =>
        "https://fake.clerk.accounts.dev/v1/environment?_method=PATCH&__clerk_db_jwt=FAKE_SECRET",
      method: () => "POST",
      postData: () => "locale=FAKE_LOCALE&ticket=FAKE_TICKET",
      headers: () => ({
        "content-type": "application/x-www-form-urlencoded",
        cookie: "FAKE_COOKIE",
        authorization: "FAKE_AUTH",
      }),
    }),
    fetch: async () => {
      fetched++;
    },
    abort: async () => {},
  });
  assert.equal(fetched, 0);
  assert.equal(f.accounting.state.refusals.length, 1);
  assert.deepEqual(f.diagnostics[0].requestShape.methodOverrides, [
    { location: "query", key: "_method", method: "PATCH" },
  ]);
  assert.deepEqual(f.diagnostics[0].requestShape.bodyFieldKeys, [
    "locale",
    "ticket",
  ]);
  assert.ok(!JSON.stringify(f.diagnostics).includes("FAKE_"));
});
