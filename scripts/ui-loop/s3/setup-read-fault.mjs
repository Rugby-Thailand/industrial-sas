import { assertSetupShot } from "./setup-series-plan.mjs";
const approved = new WeakMap();
// Only a hashed, authenticated setup definition can manufacture this capability.
export function setupReadFault(shot) {
  assertSetupShot(shot);
  if (!shot.fault) return undefined;
  const capability = Object.freeze({ kind: shot.fault.kind });
  approved.set(capability, shot.fault);
  return capability;
}
export function createExactReadFault(capability, diagnostic = () => {}) {
  const spec = approved.get(capability);
  if (!spec) throw Error("Unreviewed exact read fault");
  const matches = new Set();
  const sameArgs = (args) =>
    Array.isArray(args) &&
    args.length === 1 &&
    args[0] &&
    typeof args[0] === "object" &&
    !Array.isArray(args[0]) &&
    Object.keys(args[0]).length === Object.keys(spec.args).length &&
    Object.entries(spec.args).every(([k, v]) => args[0][k] === v);
  return {
    client(message, classification) {
      if (classification !== "read")
        throw Error("Exact fault requires classified read");
      if (message.type === "ModifyQuerySet")
        for (const q of message.modifications) {
          if (!Number.isInteger(q.queryId)) continue;
          matches.delete(q.queryId);
          if (
            q.type === "Add" &&
            typeof q.udfPath === "string" &&
            [spec.query, spec.query.replace(":", ".js:")].includes(q.udfPath) &&
            sameArgs(q.args)
          ) {
            matches.add(q.queryId);
            diagnostic({
              kind: "capture-read-fault",
              phase: "subscription",
              fault: spec.kind,
              query: spec.query,
              matched: 1,
            });
          }
        }
      return "forward"; // No socket close, subscription/auth/control suppression.
    },
    server(message) {
      if (
        message.type !== "Transition" ||
        !Array.isArray(message.modifications)
      )
        return message;
      return {
        ...message,
        modifications: message.modifications.flatMap((q) => {
          if (
            !matches.has(q.queryId) ||
            !["QueryUpdated", "QueryFailed"].includes(q.type)
          )
            return [q];
          if (spec.kind === "query-pending") {
            diagnostic({
              kind: "capture-read-fault",
              phase: "substitution",
              fault: spec.kind,
              query: spec.query,
              changed: 1,
            });
            return [];
          }
          if (q.type === "QueryUpdated")
            diagnostic({
              kind: "capture-read-fault",
              phase: "substitution",
              fault: spec.kind,
              query: spec.query,
              changed: 1,
            });
          return q.type === "QueryUpdated"
            ? [
                {
                  type: "QueryFailed",
                  queryId: q.queryId,
                  errorMessage: "capture: simulated temporary read failure",
                  logLines: [],
                  journal: q.journal,
                },
              ]
            : [q];
        }),
      };
    },
  };
}
