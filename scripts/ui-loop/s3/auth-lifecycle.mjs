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
  const save = () =>
    writeFileSync(path, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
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
    async close(sessionId) {
      const failures = [];
      if (sessionId) {
        state.session = { id: sessionId, revoke: "started" };
        save();
        try {
          const revoked = await clerk.sessions.revokeSession(sessionId);
          if (revoked.id !== sessionId || revoked.status !== "revoked")
            throw Error("Owned session revocation unconfirmed");
          state.session.revoke = "responded";
          save();
          const verified = await clerk.sessions.getSession(sessionId);
          if (verified.id !== sessionId || verified.status !== "revoked")
            throw Error("Owned session readback unconfirmed");
          state.session.verified = true;
          save();
        } catch {
          failures.push({
            resource: "session",
            name: "OwnedRevocationUnconfirmed",
          });
        }
      } else
        failures.push({ resource: "session", name: "OwnershipUnconfirmed" });
      if (state.ticket?.id) {
        state.ticket.revoke = "started";
        save();
        try {
          const result = await clerk.signInTokens.revokeSignInToken(
            state.ticket.id,
          );
          if (result.id !== state.ticket.id || result.status !== "revoked")
            throw Error("Owned ticket revocation unconfirmed");
          state.ticket.revoke = "responded";
          state.ticket.status = result.status;
          save();
        } catch {
          // A consumed/expired token can reject revoke. Do not infer its state.
          failures.push({
            resource: "ticket",
            name: "OwnedRevocationUnconfirmed",
          });
        }
      } else
        failures.push({ resource: "ticket", name: "OwnershipUnconfirmed" });
      state.finishedAt = new Date().toISOString();
      state.failures = failures;
      save();
      return failures;
    },
  };
}
