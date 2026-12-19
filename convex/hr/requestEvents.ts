/** Notifies people about request events. The engine calls it once per event. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

export type RequestEvent =
  | "SUBMITTED"
  | "STEP_APPROVED"
  | "APPROVED"
  | "RETURNED"
  | "REJECTED"
  | "WITHDRAWN"
  | "CANCELLATION_REQUESTED"
  | "CANCELLATION_REFUSED"
  | "CANCELLED";

export async function emitRequestEvent(
  _ctx: TenantFunctionContext,
  _input: {
    readonly event: RequestEvent;
    readonly request: Doc<"hrRequests">;
    /** Users who must act next, if any. */
    readonly approverUserIds: readonly Id<"users">[];
  },
): Promise<void> {}
