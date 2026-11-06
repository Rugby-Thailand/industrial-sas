// Offline SDK doubles; no network, browser, auth or backend writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createAccounting } from "./runtime-guards.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
import { dirname, join } from "node:path";
import {
  ownedAuthLifecycle,
  confirmedConsumedCleanup,
} from "./auth-lifecycle.mjs";

function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "s3-auth-offline-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const clerk = {
    signInTokens: {
      createSignInToken: async () => ({
        id: "ticket_owned",
        createdAt: 1,
        status: "pending",
        token: "secret-token",
        url: "secret-url",
      }),
      revokeSignInToken: async (id) => {
        calls.push(["ticket", id]);
        return { id, status: "revoked" };
      },
    },
    sessions: {
      revokeSession: async (id) => {
        calls.push(["session", id]);
        return { id, status: "revoked" };
      },
      getSession: async (id) => {
        calls.push(["read", id]);
        return { id, status: "revoked" };
      },
      ...overrides,
    },
  };
  return { lifecycle: ownedAuthLifecycle(clerk, dir), calls, clerk };
}
function bind(lifecycle, status = "needs_second_factor") {
  const handle = lifecycle.beginSignIn({
    ticket: "secret-token",
    strategy: "ticket",
  });
  return lifecycle.recordSignInResponse(handle, {
    ticket: "secret-token",
    httpStatus: 200,
    response: { status, created_session_id: "sess_owned" },
  });
}
test("ticket identity is private and durable before navigation can receive its token", async (t) => {
  const { lifecycle } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  const text = readFileSync(lifecycle.path, "utf8");
  assert.equal(JSON.parse(text).ticket.id, "ticket_owned");
  assert.doesNotMatch(text, /secret-token|secret-url/);
  assert.equal(statSync(lifecycle.path).mode & 0o777, 0o600);
  await assert.rejects(lifecycle.createTicket({ expiresInSeconds: 300 }));
});
test("cleanup revokes and reads back only the proven owned session and ticket", async (t) => {
  const { lifecycle, calls } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  bind(lifecycle);
  assert.deepEqual(await lifecycle.close("sess_owned"), []);
  assert.deepEqual(calls, [
    ["session", "sess_owned"],
    ["read", "sess_owned"],
    ["ticket", "ticket_owned"],
  ]);
});
test("unknown session remains unconfirmed while exact unused ticket is revoked", async (t) => {
  const { lifecycle, calls } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  assert.deepEqual(await lifecycle.close(), [
    { resource: "session", name: "OwnershipUnconfirmed" },
  ]);
  assert.deepEqual(calls, [["ticket", "ticket_owned"]]);
});
test("wrong identity and stale session readback fail closed without touching another session", async (t) => {
  for (const getSession of [
    async () => ({ id: "sess_foreign", status: "revoked" }),
    async () => ({ id: "sess_owned", status: "active" }),
  ]) {
    const { lifecycle, calls } = setup(t, { getSession });
    await lifecycle.createTicket({ expiresInSeconds: 300 });
    bind(lifecycle);
    assert.deepEqual(await lifecycle.close("sess_owned"), [
      { resource: "session", name: "OwnedRevocationUnconfirmed" },
    ]);
    assert.deepEqual(calls, [
      ["session", "sess_owned"],
      ["ticket", "ticket_owned"],
    ]);
  }
});

test("ticket revoke timeout remains unconfirmed and never infers expiration or consumption", async (t) => {
  const { lifecycle, clerk } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  bind(lifecycle);
  clerk.signInTokens.revokeSignInToken = async () => {
    throw Error("private service detail");
  };
  assert.deepEqual(await lifecycle.close("sess_owned"), [
    { resource: "ticket", name: "OwnedRevocationUnconfirmed" },
  ]);
  const receipt = JSON.parse(readFileSync(lifecycle.path, "utf8"));
  assert.equal(receipt.ticket.revoke, "started");
  assert.equal(receipt.ticket.status, "pending");
  assert.doesNotMatch(JSON.stringify(receipt), /private service detail/);
});

test("ticket creation timeout records uncertain delivery without inventing an identity", async (t) => {
  const { lifecycle, clerk, calls } = setup(t);
  clerk.signInTokens.createSignInToken = async () => {
    throw Error("private service detail");
  };
  await assert.rejects(lifecycle.createTicket({ expiresInSeconds: 300 }));
  assert.deepEqual(await lifecycle.close(), [
    { resource: "session", name: "OwnershipUnconfirmed" },
    { resource: "ticket", name: "OwnershipUnconfirmed" },
  ]);
  assert.deepEqual(calls, []);
  const receipt = JSON.parse(readFileSync(lifecycle.path, "utf8"));
  assert.equal(receipt.ticket.delivery, "started");
  assert.equal(receipt.ticket.id, undefined);
});
test("complete exact-ticket response persists consumption binding before fulfillment and closes via matching revoked session", async (t) => {
  const { lifecycle, calls } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  assert.deepEqual(bind(lifecycle, "complete"), {
    sessionId: "sess_owned",
    complete: true,
  });
  const before = JSON.parse(readFileSync(lifecycle.path, "utf8"));
  assert.equal(before.ticket.consumption.status, "confirmed");
  assert.equal(
    before.ticket.consumption.requestNonce,
    before.ticket.signInRequest.nonce,
  );
  assert.equal(
    before.ticket.consumption.sessionId,
    before.signInResponse.createdSessionId,
  );
  assert.equal(before.ticket.revoke, undefined);
  assert.doesNotMatch(JSON.stringify(before), /secret-token|secret-url/);
  assert.deepEqual(await lifecycle.close("sess_owned"), []);
  assert.deepEqual(calls, [
    ["session", "sess_owned"],
    ["read", "sess_owned"],
  ]);
  const after = JSON.parse(readFileSync(lifecycle.path, "utf8"));
  assert.equal(
    after.ticket.cleanupBasis,
    "consumed-confirmed-and-session-revoked",
  );
  assert.equal(after.ticket.status, "pending"); // initial response remains distinct from consumption
  assert.equal(after.session.verified, true);
  assert.equal(confirmedConsumedCleanup(after), true);
  for (const changed of [
    { ...after, signInResponse: { ...after.signInResponse, httpStatus: 400 } },
    { ...after, session: { ...after.session, id: "sess_foreign" } },
    {
      ...after,
      ticket: {
        ...after.ticket,
        signInRequest: { ...after.ticket.signInRequest, nonce: "foreign" },
      },
    },
  ])
    assert.equal(confirmedConsumedCleanup(changed), false);
});
test("foreign ticket, wrong strategy, duplicate request and foreign response handle cannot confirm consumption", async (t) => {
  const { lifecycle } = setup(t);
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  assert.throws(() =>
    lifecycle.beginSignIn({ ticket: "foreign", strategy: "ticket" }),
  );
  assert.throws(() =>
    lifecycle.beginSignIn({ ticket: "secret-token", strategy: "password" }),
  );
  const h = lifecycle.beginSignIn({
    ticket: "secret-token",
    strategy: "ticket",
  });
  assert.throws(() =>
    lifecycle.beginSignIn({ ticket: "secret-token", strategy: "ticket" }),
  );
  const response = {
    ticket: "secret-token",
    httpStatus: 200,
    response: { status: "complete", created_session_id: "sess_owned" },
  };
  assert.throws(() => lifecycle.recordSignInResponse({ ...h }, response));
  assert.throws(() =>
    lifecycle.recordSignInResponse(h, { ...response, ticket: "foreign" }),
  );
  lifecycle.recordSignInResponse(h, response);
  assert.throws(() => lifecycle.recordSignInResponse(h, response));
});
test("ambiguous responses never infer consumption; foreign close target is not revoked", async (t) => {
  for (const response of [
    undefined,
    {},
    { status: "complete" },
    { status: "pending", created_session_id: "sess_owned" },
  ]) {
    const { lifecycle, calls } = setup(t);
    await lifecycle.createTicket({ expiresInSeconds: 300 });
    const h = lifecycle.beginSignIn({
      ticket: "secret-token",
      strategy: "ticket",
    });
    const result = lifecycle.recordSignInResponse(h, {
      ticket: "secret-token",
      httpStatus: 200,
      response,
    });
    assert.equal(result.complete, false);
    assert.equal(
      JSON.parse(readFileSync(lifecycle.path, "utf8")).ticket.consumption,
      undefined,
    );
    await lifecycle.close("sess_foreign");
    assert.deepEqual(calls, [["ticket", "ticket_owned"]]);
  }
});
test("confirmed consumption cannot claim clean closure without exact session revoke readback", async (t) => {
  const { lifecycle, clerk } = setup(t, {
    getSession: async () => ({ id: "sess_owned", status: "active" }),
  });
  await lifecycle.createTicket({ expiresInSeconds: 300 });
  bind(lifecycle, "complete");
  clerk.signInTokens.revokeSignInToken = async () => {
    throw Error("private failure");
  };
  const failures = await lifecycle.close("sess_owned");
  assert.deepEqual(failures, [
    { resource: "session", name: "OwnedRevocationUnconfirmed" },
    { resource: "ticket", name: "OwnedRevocationUnconfirmed" },
  ]);
  assert.equal(
    JSON.parse(readFileSync(lifecycle.path, "utf8")).ticket.cleanupBasis,
    undefined,
  );
});
test("persistent receipt-write failure never skips exact in-memory session revoke/readback or ticket cleanup and stays unsafe", async (t) => {
  for (const failAt of ["response", "cleanup"]) {
    const { lifecycle, calls } = setup(t);
    await lifecycle.createTicket({ expiresInSeconds: 300 });
    const handle = lifecycle.beginSignIn({
      ticket: "secret-token",
      strategy: "ticket",
    });
    const response = {
      ticket: "secret-token",
      httpStatus: 200,
      response: { status: "complete", created_session_id: "sess_owned" },
    };
    if (failAt === "cleanup") lifecycle.recordSignInResponse(handle, response);
    const directory = dirname(lifecycle.path);
    rmSync(directory, { recursive: true });
    writeFileSync(
      directory,
      "Persistent ENOTDIR for every later receipt write",
    );
    if (failAt === "response")
      assert.throws(() => lifecycle.recordSignInResponse(handle, response));
    const accounting = createAccounting();
    const failures = await closeOwnedRuntime({
      contexts: [{ close: async () => {} }],
      browser: { close: async () => {} },
      ownedAuth: lifecycle,
      sessionId: "sess_owned",
      accounting,
    });
    assert.deepEqual(calls, [
      ["session", "sess_owned"],
      ["read", "sess_owned"],
      ["ticket", "ticket_owned"],
    ]);
    assert.deepEqual(failures, [
      { resource: "receipt", name: "PersistenceUnconfirmed" },
    ]);
    assert.equal(accounting.safe(), false);
    assert.equal(accounting.state.sessionsClosed, false);
    assert.doesNotMatch(
      JSON.stringify(failures),
      /secret-token|sess_owned|ENOTDIR/,
    );
  }
});
