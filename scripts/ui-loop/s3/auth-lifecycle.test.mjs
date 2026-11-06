// Offline SDK doubles; no network, browser, auth or backend writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownedAuthLifecycle } from "./auth-lifecycle.mjs";

function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "s3-auth-offline-"));
  t.after(() => rmSync(dir, { recursive: true }));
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
