import type { Infer } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import type { HrRequestKind } from "../../model/hr/requests";
import type { requestDetailsValidator } from "../schema/requests";
import type { Employee, OrgClock, Refusal } from "../shared";

export type RequestDetails = Infer<typeof requestDetailsValidator>;
export type DetailsOf<K extends HrRequestKind> = Extract<
  RequestDetails,
  { kind: K }
>;
export type HrRequest = Doc<"hrRequests">;

/**
 * What one request kind does around the shared approval engine, inside the
 * engine's transaction. Convex commits a returned refusal, so a hook must
 * finish every check before its first write.
 */
export interface RequestKindHandler<K extends HrRequestKind> {
  /**
   * Another employee the request binds. They agree as its first step and may
   * not approve it in any later one.
   */
  readonly counterparty?: (
    ctx: TenantFunctionContext,
    details: DetailsOf<K>,
  ) => Promise<Employee | null>;
  /** Check and normalise before a (re)submission, against live records. */
  readonly validate: (
    ctx: TenantFunctionContext,
    input: {
      readonly employee: Employee;
      readonly details: DetailsOf<K>;
      readonly clock: OrgClock;
      /** The request being resubmitted, to exclude from overlap checks. */
      readonly currentRequestId?: string | undefined;
      /** An HR administrator is submitting for the employee. */
      readonly onBehalf: boolean;
    },
  ) => Promise<
    | Refusal
    | {
        readonly details: DetailsOf<K>;
        readonly fromDate: string;
        readonly toDate: string;
        /** The kind itself needs a file, whatever the catalogue says. */
        readonly attachmentRequired?: boolean;
      }
  >;
  /** After the request row is saved; `validate` already made every check. */
  readonly onSubmitted?: (
    ctx: TenantFunctionContext,
    request: HrRequest,
    employee: Employee,
  ) => Promise<void>;
  /** The last step approved: apply the effect or refuse. */
  readonly onApproved: (
    ctx: TenantFunctionContext,
    request: HrRequest,
    employee: Employee,
  ) => Promise<Refusal | null>;
  /** An approved request's cancellation was confirmed: undo or refuse. */
  readonly onCancelled: (
    ctx: TenantFunctionContext,
    request: HrRequest,
    employee: Employee,
  ) => Promise<Refusal | null>;
  /** Returned, rejected or withdrawn before any effect. */
  readonly onClosed?: (
    ctx: TenantFunctionContext,
    request: HrRequest,
  ) => Promise<void>;
}
