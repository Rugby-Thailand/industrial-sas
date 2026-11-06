// Private ownership evidence only. Never persist a token, URL, cookie or key.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function ownedAuthLifecycle(clerk, directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${randomUUID()}.json`);
  const state = {
    startedAt: new Date().toISOString(),
    ticket: null,
    session: null,
  };
  let currentToken;
  let requestHandle;
  let consumptionDurable = false;
  let persistenceFailed = false;
  const save = () => {
    try {
      writeFileSync(path, JSON.stringify(state, null, 2) + "\n", {
        mode: 0o600,
      });
    } catch (error) {
      persistenceFailed = true;
      state.persistenceFailed = true;
      throw error;
    }
  };
  save();
  return {
    path,
    async createTicket(params) {
      if (state.ticket) throw Error("Owned ticket already requested");
      state.ticket = {
        delivery: "started",
        expiresInSeconds: params.expiresInSeconds,
      };
      save();
      const result = await clerk.signInTokens.createSignInToken(params);
      currentToken = result.token;
      // Record the returned identity before exposing credentials to navigation.
      state.ticket = {
        ...state.ticket,
        id: result.id,
        createdAt: result.createdAt,
        delivery: "responded",
        status: result.status,
      };
      save();
      if (typeof result.id !== "string" || !result.id)
        throw Error("Owned ticket identity unavailable");
      return result;
    },
    beginSignIn({ ticket, strategy }) {
      if (
        !state.ticket?.id ||
        state.ticket.delivery !== "responded" ||
        !currentToken ||
        ticket !== currentToken ||
        strategy !== "ticket" ||
        requestHandle
      )
        throw Error("Exact owned ticket request unavailable");
      requestHandle = Object.freeze({ nonce: randomUUID() });
      state.ticket.signInRequest = {
        nonce: requestHandle.nonce,
        status: "started",
      };
      save();
      return requestHandle;
    },
    recordSignInResponse(handle, { ticket, httpStatus, response }) {
      if (
        !handle ||
        handle !== requestHandle ||
        ticket !== currentToken ||
        state.ticket.signInRequest.status !== "started"
      )
        throw Error("Owned sign-in response binding unavailable");
      const sessionId =
        httpStatus === 200 &&
        typeof response?.created_session_id === "string" &&
        /^sess_[A-Za-z0-9]+$/.test(response.created_session_id)
          ? response.created_session_id
          : undefined;
      const complete = Boolean(sessionId && response?.status === "complete");
      state.ticket.signInRequest.status = "responded";
      state.signInResponse = {
        requestNonce: handle.nonce,
        httpStatus,
        statusComplete: response?.status === "complete",
        createdSessionId: sessionId,
      };
      if (complete)
        state.ticket.consumption = {
          status: "confirmed",
          requestNonce: handle.nonce,
          sessionId,
          signInStatus: "complete",
          confirmedAt: new Date().toISOString(),
        };
      // Durable before the guarded response can be fulfilled to the browser.
      save();
      consumptionDurable = complete;
      return { sessionId, complete };
    },
    async close(sessionId) {
      const failures = [];
      const receiptFailure = () => {
        if (!failures.some((failure) => failure.resource === "receipt"))
          failures.push({
            resource: "receipt",
            name: "PersistenceUnconfirmed",
          });
      };
      if (persistenceFailed) receiptFailure();
      // Receipt failure is sticky evidence, never a reason to skip exact
      // in-memory-owned cleanup. Every SDK attempt below remains reachable.
      const persist = () => {
        try {
          save();
        } catch {
          receiptFailure();
        }
      };
      if (sessionId && sessionId === state.signInResponse?.createdSessionId) {
        state.session = { id: sessionId, revoke: "started" };
        persist();
        try {
          const revoked = await clerk.sessions.revokeSession(sessionId);
          if (revoked.id !== sessionId || revoked.status !== "revoked")
            throw Error("Owned session revocation unconfirmed");
          state.session.revoke = "responded";
          persist();
          const verified = await clerk.sessions.getSession(sessionId);
          if (verified.id !== sessionId || verified.status !== "revoked")
            throw Error("Owned session readback unconfirmed");
          state.session.verified = true;
          persist();
        } catch {
          failures.push({
            resource: "session",
            name: "OwnedRevocationUnconfirmed",
          });
        }
      } else
        failures.push({ resource: "session", name: "OwnershipUnconfirmed" });
      if (
        consumptionDurable &&
        !persistenceFailed &&
        state.ticket?.consumption?.status === "confirmed" &&
        state.ticket.consumption.sessionId === sessionId &&
        state.session?.verified === true
      ) {
        state.ticket.cleanupBasis = "consumed-confirmed-and-session-revoked";
        persist();
      } else if (state.ticket?.id) {
        state.ticket.revoke = "started";
        persist();
        try {
          const result = await clerk.signInTokens.revokeSignInToken(
            state.ticket.id,
          );
          if (result.id !== state.ticket.id || result.status !== "revoked")
            throw Error("Owned ticket revocation unconfirmed");
          state.ticket.revoke = "responded";
          state.ticket.status = result.status;
          state.ticket.cleanupBasis = "revoked";
          persist();
        } catch {
          // A consumed/expired token can reject revoke. Do not infer its state.
          failures.push({
            resource: "ticket",
            name: "OwnedRevocationUnconfirmed",
          });
        }
      } else
        failures.push({ resource: "ticket", name: "OwnershipUnconfirmed" });
      currentToken = undefined;
      state.finishedAt = new Date().toISOString();
      state.failures = failures;
      persist();
      return failures;
    },
  };
}

// Public reporting uses booleans only; private identity/nonce values never escape.
export function confirmedConsumedCleanup(receipt) {
  const ticket = receipt.ticket;
  const consumed = ticket?.consumption;
  const response = receipt.signInResponse;
  return Boolean(
    receipt.persistenceFailed !== true &&
    ticket?.id &&
    ticket.delivery === "responded" &&
    ticket.cleanupBasis === "consumed-confirmed-and-session-revoked" &&
    consumed?.status === "confirmed" &&
    consumed.signInStatus === "complete" &&
    ticket.signInRequest?.status === "responded" &&
    consumed.requestNonce &&
    consumed.requestNonce === ticket.signInRequest.nonce &&
    consumed.requestNonce === response?.requestNonce &&
    response?.httpStatus === 200 &&
    response.statusComplete === true &&
    consumed.sessionId &&
    consumed.sessionId === response.createdSessionId &&
    consumed.sessionId === receipt.session?.id &&
    receipt.session.revoke === "responded" &&
    receipt.session.verified === true,
  );
}
