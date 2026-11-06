// Auth-free teardown doubles. No browser, network or backend writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeOwnedContext, closeOwnedRuntime } from "./session-teardown.mjs";
import { ownedAuthLifecycle } from "./auth-lifecycle.mjs";
import { createAccounting } from "./runtime-guards.mjs";
const never = () => new Promise(() => {});

test("per-capture hung close rejects into session finally with sticky uncertainty", async () => {
  const accounting = createAccounting();
  let cleanupReached = false;
  try {
    await closeOwnedContext({ close: never }, accounting, 5);
    assert.fail("hung close cannot continue the capture batch");
  } catch (error) {
    assert.equal(error.message, "CloseDeadlineExceeded");
  } finally {
    await closeOwnedRuntime({
      contexts: [],
      browser: { close: async () => {} },
      ownedAuth: {
        close: async () => {
          cleanupReached = true;
          return [];
        },
      },
      accounting,
    });
  }
  assert.equal(cleanupReached, true);
  assert.equal(accounting.state.uncertainties.length, 1);
  assert.equal(accounting.safe(), false);
});

test("hung context and browser reach real owned cleanup adapter for exact session and ticket IDs", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "s3-hung-close-offline-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const calls = [];
  const ownedAuth = ownedAuthLifecycle(
    {
      signInTokens: {
        createSignInToken: async () => ({
          id: "ticket_owned",
          token: "private",
          createdAt: 1,
          status: "pending",
        }),
        revokeSignInToken: async (id) => {
          calls.push(["ticket-revoke", id]);
          return { id, status: "revoked" };
        },
      },
      sessions: {
        revokeSession: async (id) => {
          calls.push(["session-revoke", id]);
          return { id, status: "revoked" };
        },
        getSession: async (id) => {
          calls.push(["session-readback", id]);
          return { id, status: "revoked" };
        },
      },
    },
    directory,
  );
  await ownedAuth.createTicket({ expiresInSeconds: 300 });
  const handle = ownedAuth.beginSignIn({
    ticket: "private",
    strategy: "ticket",
  });
  ownedAuth.recordSignInResponse(handle, {
    ticket: "private",
    httpStatus: 200,
    response: {
      status: "needs_second_factor",
      created_session_id: "sess_owned",
    },
  });
  const accounting = createAccounting();
  const failures = await closeOwnedRuntime({
    contexts: [{ close: never }],
    browser: { close: never },
    ownedAuth,
    sessionId: "sess_owned",
    accounting,
    closeDeadlineMs: 5,
  });
  assert.deepEqual(calls, [
    ["session-revoke", "sess_owned"],
    ["session-readback", "sess_owned"],
    ["ticket-revoke", "ticket_owned"],
  ]);
  assert.deepEqual(failures, [
    { resource: "context", name: "CloseDeadlineExceeded" },
    { resource: "browser", name: "CloseDeadlineExceeded" },
  ]);
  const receipt = JSON.parse(readFileSync(ownedAuth.path, "utf8"));
  assert.equal(receipt.session.verified, true);
  assert.equal(receipt.ticket.status, "revoked");
  assert.equal(accounting.state.uncertainties.length, 2);
  assert.equal(accounting.state.transportsClosed, false);
  assert.equal(accounting.safe(), false);
});

test("hung context reaches browser and exact owned auth cleanup with sticky uncertainty", async () => {
  const accounting = createAccounting();
  const calls = [];
  const failures = await closeOwnedRuntime({
    contexts: [
      { close: never },
      { close: async () => calls.push("second-context") },
    ],
    browser: { close: async () => calls.push("browser") },
    ownedAuth: {
      close: async (id) => {
        assert.equal(accounting.state.uncertainties.length, 1);
        calls.push(id);
        return [];
      },
    },
    sessionId: "sess_owned",
    accounting,
    closeDeadlineMs: 5,
  });
  assert.deepEqual(calls, ["second-context", "browser", "sess_owned"]);
  assert.deepEqual(failures, [
    { resource: "context", name: "CloseDeadlineExceeded" },
  ]);
  assert.equal(accounting.state.transportsClosed, false);
  assert.equal(accounting.state.sessionsClosed, false);
  accounting.closed(); // Even a later caller closure cannot clear uncertainty.
  assert.equal(accounting.safe(), false);
});

test("hung browser and rejected context still attempt exact owned ticket/session cleanup", async () => {
  const accounting = createAccounting();
  let authCalled = false;
  const failures = await closeOwnedRuntime({
    contexts: [
      {
        close: async () => {
          throw Error("private detail");
        },
      },
    ],
    browser: { close: never },
    ownedAuth: {
      close: async (id) => {
        assert.equal(id, "sess_owned");
        authCalled = true;
        return [{ resource: "ticket", name: "OwnedRevocationUnconfirmed" }];
      },
    },
    sessionId: "sess_owned",
    accounting,
    closeDeadlineMs: 5,
  });
  assert.equal(authCalled, true);
  assert.deepEqual(failures, [
    { resource: "context", name: "CloseRejected" },
    { resource: "browser", name: "CloseDeadlineExceeded" },
    { resource: "ticket", name: "OwnedRevocationUnconfirmed" },
  ]);
  assert.doesNotMatch(JSON.stringify(failures), /private detail/);
  assert.equal(accounting.safe(), false);
});

test("late close completion cannot convert timed-out teardown into safe restoration", async () => {
  const accounting = createAccounting();
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const failures = await closeOwnedRuntime({
    contexts: [{ close: () => pending }],
    browser: { close: async () => {} },
    ownedAuth: { close: async () => [] },
    accounting,
    closeDeadlineMs: 5,
  });
  finish();
  await pending;
  await Promise.resolve();
  assert.equal(failures.length, 1);
  assert.equal(accounting.state.uncertainties.length, 1);
  assert.equal(accounting.state.transportsClosed, false);
  assert.equal(accounting.safe(), false);
});

test("normal closure returns no failure and retains caller ownership of completion", async () => {
  const accounting = createAccounting();
  const calls = [];
  const failures = await closeOwnedRuntime({
    contexts: [{ close: async () => calls.push("context") }],
    browser: { close: async () => calls.push("browser") },
    ownedAuth: {
      close: async (id) => {
        calls.push(id);
        return [];
      },
    },
    sessionId: "sess_owned",
    accounting,
    closeDeadlineMs: 50,
  });
  assert.deepEqual(calls, ["context", "browser", "sess_owned"]);
  assert.deepEqual(failures, []);
  assert.equal(accounting.safe(), false);
  accounting.closed();
  assert.equal(accounting.safe(), true);
});
