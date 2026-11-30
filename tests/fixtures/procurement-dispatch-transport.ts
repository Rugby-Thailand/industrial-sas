import type {
  SupplierDispatchTransport,
  SupplierOrderMessage,
} from "../../convex/procurement/dispatchTransport";

/**
 * A scripted supplier delivery provider for tests. Each send takes the next
 * scripted step (default: accept). Like a real provider honouring an
 * idempotency key, a key it already accepted is answered with the original
 * message and never delivered twice. `delivered` is what suppliers actually
 * received; `attempts` is every call the worker made.
 */
export type FakeSendStep =
  /** Delivered and acknowledged. */
  | "ACCEPT"
  /** A definite rejection: nothing was delivered. */
  | "REJECT"
  /** The call timed out before the provider took it. */
  | "TIMEOUT"
  /** The provider delivered it, but the answer was lost. */
  | "TIMEOUT_AFTER_ACCEPT"
  /** The client threw before any answer. */
  | "THROW";

export function createFakeSupplierTransport() {
  const delivered = new Map<
    string,
    { readonly messageId: string; readonly message: SupplierOrderMessage }
  >();
  const attempts: SupplierOrderMessage[] = [];
  const rejected = new Set<string>();
  const script: FakeSendStep[] = [];
  const statusScript: ("ANSWER" | "UNKNOWN")[] = [];
  let sequence = 0;
  const deliver = (message: SupplierOrderMessage) => {
    sequence += 1;
    const messageId = `fake-message-${sequence}`;
    delivered.set(message.idempotencyKey, { messageId, message });
    return messageId;
  };
  const transport: SupplierDispatchTransport = {
    async send(message) {
      attempts.push(message);
      const existing = delivered.get(message.idempotencyKey);
      if (existing !== undefined)
        return { kind: "ACCEPTED", providerMessageId: existing.messageId };
      switch (script.shift() ?? "ACCEPT") {
        case "ACCEPT":
          return { kind: "ACCEPTED", providerMessageId: deliver(message) };
        case "REJECT":
          return { kind: "FAILED", code: "RECIPIENT_REJECTED" };
        case "TIMEOUT":
          return { kind: "UNKNOWN", code: "TIMEOUT" };
        case "TIMEOUT_AFTER_ACCEPT":
          deliver(message);
          return { kind: "UNKNOWN", code: "TIMEOUT" };
        case "THROW":
          throw new Error("socket hang up");
      }
    },
    async status({ idempotencyKey, attemptId }) {
      if (statusScript.shift() === "UNKNOWN")
        return { kind: "UNKNOWN", code: "PROVIDER_ERROR" };
      const existing = delivered.get(idempotencyKey);
      if (existing !== undefined)
        return { kind: "ACCEPTED", providerMessageId: existing.messageId };
      return rejected.has(attemptId)
        ? { kind: "NOT_ACCEPTED" }
        : { kind: "NOT_FOUND" };
    },
  };
  return {
    transport,
    delivered,
    attempts,
    script,
    statusScript,
    /** The provider accepted a message the worker never heard back about. */
    acceptLate: (message: SupplierOrderMessage) => deliver(message),
    /** Definitive negative evidence for an exact completed attempt. */
    rejectLate: (message: SupplierOrderMessage) =>
      rejected.add(message.attemptId),
  };
}
