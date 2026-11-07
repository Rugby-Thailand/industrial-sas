// This never receives a server-send function. A held request has zero delivery.
// Offline adapter proposal: optional context-fence seam; withSession does not
// expose a live guard-footer operation or this capability to its callbacks.
import { assertGuardCase } from "./guard-footer-plan.mjs";
const approved = new WeakMap();
export function assertUnsentProductSave(value, accounting) {
  if (!approved.has(value) || approved.get(value) !== accounting)
    throw Error("Unreviewed or foreign-accounting unsent interception");
}
export function createUnsentProductSave(
  plan,
  { accounting, verifyOwner, verifyRequestIdentity },
) {
  assertGuardCase(plan);
  if (!plan.unsentPending) throw Error("Unplanned pending case");
  let state = "unarmed",
    held,
    claimed = false;
  const healthy = () =>
    !accounting.state.refusals.length &&
    !accounting.state.uncertainties.length &&
    !accounting.state.transportsClosed &&
    !accounting.state.authFrozen;
  const fail = (reason) => {
    state = "failed";
    accounting.refuse(reason);
    throw Error(reason);
  };
  const exact = (message) => {
    const a = message.args?.[0];
    const values = {
      warehouseId: plan.warehouseId,
      sku: "S3-UNSAVED-DRAFT",
      name: "",
      unit: plan.localeUnit,
      storageCondition: "ANY",
      notes: "",
      customerReference: "",
      productReference: "",
      draft: true,
    };
    return (
      message.type === "Mutation" &&
      message.udfPath === "finishedGoods/workflow:saveProduct" &&
      Number.isInteger(message.requestId) &&
      message.requestId >= 0 &&
      Object.keys(message).every((k) =>
        ["type", "udfPath", "requestId", "args"].includes(k),
      ) &&
      Array.isArray(message.args) &&
      message.args.length === 1 &&
      a &&
      Object.keys(a).length === Object.keys(values).length + 1 &&
      Object.entries(values).every(([k, v]) => a[k] === v) &&
      typeof a.requestId === "string" &&
      /^[0-9a-f-]{36}$/.test(a.requestId)
    );
  };
  const capability = Object.freeze({
    arm() {
      if (state !== "unarmed" || !healthy())
        return fail("Unsent save cannot arm");
      state = "armed";
    },
    async intercept({ message, isLive, replyFailure }) {
      if (
        state !== "armed" ||
        claimed ||
        !healthy() ||
        !exact(message) ||
        !isLive()
      )
        return fail("Unapproved unsent product save");
      claimed = true;
      state = "checking";
      const still = () => state === "checking" && healthy() && isLive();
      if (
        !(await verifyOwner()) ||
        !still() ||
        !(await verifyRequestIdentity(message.args[0])) ||
        !still() ||
        !(await verifyOwner()) ||
        !still()
      )
        return fail("Unsent save ownership changed");
      held = { requestId: message.requestId, isLive, replyFailure };
      state = "held-not-sent";
    },
    async rejectLocally() {
      if (
        state !== "held-not-sent" ||
        !healthy() ||
        !held.isLive() ||
        !(await verifyOwner()) ||
        state !== "held-not-sent" ||
        !healthy() ||
        !held.isLive()
      )
        return fail("Unsent save cancellation unsafe");
      state = "rejecting";
      // Installed Convex MutationFailed schema, never success:true or server state.
      await held.replyFailure({
        type: "MutationResponse",
        requestId: held.requestId,
        success: false,
        result: "Stage3 offline unsent operation cancelled",
        logLines: [],
      });
      state = "rejected-locally";
    },
    close() {
      if (
        state === "held-not-sent" ||
        state === "checking" ||
        state === "rejecting"
      ) {
        accounting.uncertain("Unsent request settlement incomplete");
        state = "unsafe";
      }
    },
    summary: () => ({
      state,
      captured: claimed ? 1 : 0,
      businessDeliveries: 0,
      settled: state === "rejected-locally",
    }),
  });
  approved.set(capability, accounting);
  return capability;
}
