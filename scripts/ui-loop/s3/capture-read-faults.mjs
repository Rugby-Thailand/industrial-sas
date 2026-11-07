// Stage3's two manifest read-fault states. Called only inside the existing fence.
// This module never connects, sends, closes a socket or handles mutations.
import { createExactReadFault } from "./setup-read-fault.mjs";
export function createCaptureReadFault(spec, diagnostic) {
  if (spec === undefined) return undefined;
  if (spec !== null && typeof spec === "object")
    return createExactReadFault(spec, diagnostic);
  if (!["unreachable", "product-query-error"].includes(spec))
    throw Error("Unknown Stage3 read fault");
  const failing = new Set();
  return {
    client(message, classification) {
      if (classification !== "read")
        throw Error("Read simulation requires a classified read frame");
      if (message.type !== "ModifyQuerySet") return "forward";
      if (spec === "unreachable") return "close-read";
      for (const q of message.modifications) {
        if (!Number.isInteger(q.queryId)) continue;
        failing.delete(q.queryId);
        if (
          q.type === "Add" &&
          typeof q.udfPath === "string" &&
          q.udfPath.replace(".js:", ":") === "finishedGoods/workflow:getProduct"
        )
          failing.add(q.queryId);
      }
      return "forward";
    },
    server(message) {
      if (
        spec !== "product-query-error" ||
        message.type !== "Transition" ||
        !Array.isArray(message.modifications)
      )
        return message;
      return {
        ...message,
        modifications: message.modifications.map((q) =>
          q.type === "QueryUpdated" && failing.has(q.queryId)
            ? {
                type: "QueryFailed",
                queryId: q.queryId,
                errorMessage: "capture: simulated temporary read failure",
                logLines: [],
                journal: q.journal,
              }
            : q,
        ),
      };
    },
  };
}
