import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";

/**
 * Purchasing (PR/PO): reference data, purchase requests and their approval
 * (slice 1), approved demand, allocations and purchase orders (slice 2),
 * receipt evidence with its review exceptions (slice 3), the durable
 * supplier dispatch of each released revision (slice 4), and the versioned
 * automatic release rules with their limits, pauses and decisions (slice 5).
 * Fresh `procurement`-prefixed tables; the retired purchasing and
 * receiving tables are never reused. Revision and decision history is kept
 * here, apart from the security audit.
 */

export const requestStatus = v.union(
  v.literal("DRAFT"),
  v.literal("SUBMITTED"),
  v.literal("RETURNED"),
  v.literal("APPROVED"),
  v.literal("REJECTED"),
);
export const decisionOutcome = v.union(
  v.literal("APPROVED"),
  v.literal("RETURNED"),
  v.literal("REJECTED"),
);
export const recordStatus = v.union(v.literal("ACTIVE"), v.literal("INACTIVE"));

const requestLine = v.object({
  /** Stable across edits and revisions (`L1`, `L2`, …); never reused. */
  lineKey: v.string(),
  description: v.string(),
  /** Quantity × 10^quantityScale. */
  quantityUnits: v.number(),
  quantityScale: v.number(),
  unit: v.string(),
  /** Estimated price per unit, in minor units of the request currency. */
  unitPriceMinor: v.number(),
  amountMinor: v.number(),
});

const routeSnapshot = v.object({
  policyVersion: v.number(),
  matchedBy: v.union(v.literal("RULE"), v.literal("POLICY_OWNER")),
  ruleId: v.optional(v.string()),
  ruleName: v.optional(v.string()),
  /**
   * The matched rule's version and conditions at submission. Rules are
   * edited in place, so this keeps the routing explainable afterwards.
   */
  ruleConditions: v.optional(
    v.object({
      version: v.number(),
      priority: v.number(),
      department: v.optional(v.string()),
      category: v.optional(v.string()),
      currency: v.string(),
      minTotalMinor: v.number(),
      maxTotalMinor: v.optional(v.number()),
    }),
  ),
  fallbackReason: v.optional(
    v.union(
      v.literal("NO_MATCHING_RULE"),
      v.literal("ONLY_CONFLICTED_APPROVERS"),
    ),
  ),
  approverUserIds: v.array(v.id("users")),
  /** Preserved when an orphaned approval is reassigned to a replacement approver. */
  originalApproverUserIds: v.optional(v.array(v.id("users"))),
});

const approvalReassignment = v.object({
  revision: v.number(),
  fromApproverUserIds: v.array(v.id("users")),
  toApproverUserId: v.id("users"),
  reason: v.string(),
  reassignedByUserId: v.id("users"),
  reassignedAt: v.number(),
});

/** The material content of a request; frozen per submitted revision. */
const requestContent = {
  title: v.string(),
  department: v.string(),
  departmentKey: v.string(),
  category: v.string(),
  categoryKey: v.string(),
  currency: v.string(),
  /** The receiving warehouse; membership warehouse scope applies to it. */
  destinationWarehouseId: v.id("warehouses"),
  /** The warehouse's name when the content was saved. */
  destination: v.string(),
  neededBy: v.optional(v.string()),
  notes: v.optional(v.string()),
  lines: v.array(requestLine),
  totalMinor: v.number(),
};

const audited = {
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

export const revisionStatus = v.union(
  v.literal("DRAFT"),
  /** Beyond the approval envelope: only the policy owner may authorize. */
  v.literal("REAPPROVAL_REQUIRED"),
  v.literal("AUTHORIZED"),
);
export const dispatchStatus = v.union(
  v.literal("NOT_SENT"),
  v.literal("ISSUED"),
);
export const orderStatus = v.union(v.literal("ACTIVE"), v.literal("CANCELED"));
export const sendChannel = v.union(
  v.literal("EMAIL"),
  v.literal("LINE"),
  v.literal("PHONE"),
  v.literal("IN_PERSON"),
  v.literal("OTHER"),
);

/** One revision's send to its supplier; see `model/procurement/dispatch`. */
export const deliveryState = v.union(
  v.literal("QUEUED"),
  v.literal("SENDING"),
  v.literal("ACCEPTED"),
  v.literal("FAILED"),
  v.literal("UNKNOWN"),
  v.literal("MANUAL"),
  v.literal("CANCELED"),
);
export const deliveryAction = v.union(
  v.literal("WAIT"),
  v.literal("RETRY"),
  v.literal("RECONCILE"),
  v.literal("SEND_MANUALLY"),
  v.literal("CONTACT_SUPPLIER"),
  v.literal("NONE"),
);
const attemptOutcome = v.union(
  v.literal("ACCEPTED"),
  v.literal("FAILED"),
  v.literal("UNKNOWN"),
);
const dispatchAttempt = v.object({
  number: v.number(),
  leaseId: v.string(),
  claimVersion: v.number(),
  workerReported: v.optional(v.boolean()),
  startedAt: v.number(),
  recipient: v.string(),
  outcome: v.optional(attemptOutcome),
  code: v.optional(v.string()),
  providerMessageId: v.optional(v.string()),
  settledAt: v.optional(v.number()),
});
export const statusOutcome = v.union(
  v.literal("ACCEPTED"),
  v.literal("NOT_FOUND"),
  v.literal("NOT_ACCEPTED"),
  v.literal("UNKNOWN"),
);

/** Receiving progress of an issued order; absent until first issue. */
export const receivingStatus = v.union(
  v.literal("AWAITING"),
  v.literal("PARTIAL"),
  v.literal("CLOSED"),
);
export const receivingEventKind = v.union(
  v.literal("RECEIPT"),
  v.literal("CORRECTION"),
  v.literal("CANCELLATION"),
);
export const exceptionReason = v.union(
  v.literal("DAMAGED"),
  v.literal("EXCESS"),
  v.literal("WRONG_ITEM"),
  v.literal("AMENDMENT_PENDING"),
);
export const exceptionState = v.union(
  v.literal("OPEN"),
  v.literal("ACCEPTED"),
  v.literal("RETURNED"),
);
/** Automatic release; see `model/procurement/autoRelease`. */
export const releaseMode = v.union(
  v.literal("OFF"),
  v.literal("DRY_RUN"),
  v.literal("ENABLED"),
);
export const releaseScope = v.union(
  v.literal("ORGANIZATION"),
  v.literal("SUPPLIER"),
);
export const releaseOutcome = v.union(
  v.literal("QUEUED"),
  v.literal("WOULD_RELEASE"),
  v.literal("HELD"),
);
export const holdReason = v.union(
  v.literal("NOT_RELEASABLE"),
  v.literal("AMENDMENT"),
  v.literal("RELEASE_RULE_CHANGED"),
  v.literal("RECIPIENT_CHANGED"),
  v.literal("BASIS_SEARCH_LIMIT"),
  v.literal("SUPPLIER_RULE_OFF"),
  v.literal("SUPPLIER_INACTIVE"),
  v.literal("SUPPLIER_NOT_OPTED_IN"),
  v.literal("RECIPIENT_UNVERIFIED"),
  v.literal("CURRENCY_MISMATCH"),
  v.literal("ORDER_LIMIT"),
  v.literal("DAILY_LIMIT"),
  v.literal("NO_REPEAT_BASIS"),
  v.literal("PRICE_VARIANCE"),
  v.literal("PAUSED"),
  v.literal("SUPPLIER_PAUSED"),
  v.literal("TIMEZONE_UNSUPPORTED"),
);
export const reservationState = v.union(
  v.literal("HELD"),
  v.literal("RELEASED"),
  v.literal("KEPT"),
);
const ruleRef = v.object({
  ruleId: v.id("procurementReleaseRules"),
  version: v.number(),
});

export const share = v.object({
  allocationId: v.id("procurementAllocations"),
  units: v.number(),
});

export const orderTerms = v.object({
  paymentTerms: v.optional(v.string()),
  deliveryDate: v.optional(v.string()),
  supplierNote: v.optional(v.string()),
});

/** A frozen supplier-facing order line and the approved demand it draws on. */
const orderLine = v.object({
  /** Stable across revisions (`L1`, `L2`, …). */
  lineKey: v.string(),
  description: v.string(),
  unit: v.string(),
  quantityScale: v.number(),
  quantityUnits: v.number(),
  unitPriceMinor: v.number(),
  discountBasisPoints: v.number(),
  taxRateBasisPoints: v.number(),
  netMinor: v.number(),
  taxMinor: v.number(),
  amountMinor: v.number(),
  sources: v.array(
    v.object({
      allocationId: v.id("procurementAllocations"),
      requestId: v.id("procurementRequests"),
      requestNumber: v.string(),
      requestLineKey: v.string(),
      quantityUnits: v.number(),
    }),
  ),
});

export const procurementTables = {
  /** One per organization, created when it opts in. */
  procurementSettings: defineTable(
    tenantFields({
      /** Receives requests no rule can route. */
      policyOwnerUserId: v.optional(v.id("users")),
      /** Bumped by every rule or owner change; snapshots name it. */
      policyVersion: v.number(),
      /**
       * Legacy: the last request number issued before numbering moved to
       * `procurementSequences`. Read only to seed that row; never written.
       */
      requestSequence: v.number(),
      /** Legacy: the last order number issued; seeds `procurementSequences`. */
      orderSequence: v.optional(v.number()),
      updatedAt: v.number(),
    }),
  ).index("by_orgId", byOrg()),
  /**
   * The last request or order number issued, one row per kind. Kept apart
   * from `procurementSettings` so numbering a draft never conflicts with
   * policy edits or settings reads.
   */
  procurementSequences: defineTable(
    tenantFields({
      kind: v.union(v.literal("REQUEST"), v.literal("ORDER")),
      lastSequence: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_kind", byOrg("kind")),
  procurementSuppliers: defineTable(
    tenantFields({
      name: v.string(),
      normalizedName: v.string(),
      status: recordStatus,
      currency: v.string(),
      contactName: v.optional(v.string()),
      contactEmail: v.optional(v.string()),
      contactPhone: v.optional(v.string()),
      /**
       * A policy administrator confirmed this exact contact email for
       * supplier dispatch. Changing the email drops it.
       */
      contactVerification: v.optional(
        v.object({
          email: v.string(),
          verifiedAt: v.number(),
          verifiedByUserId: v.id("users"),
        }),
      ),
      /**
       * The supplier agreed to receive orders released automatically.
       * Required, with a verified contact, for automatic release only.
       */
      dispatchOptIn: v.optional(
        v.object({ at: v.number(), byUserId: v.id("users") }),
      ),
      version: v.number(),
      ...audited,
    }),
  )
    .index("by_orgId_normalizedName", byOrg("normalizedName"))
    .index("by_orgId_status_normalizedName", byOrg("status", "normalizedName"))
    .index(
      "by_orgId_status_currency_normalizedName",
      byOrg("status", "currency", "normalizedName"),
    ),
  procurementApprovalRules: defineTable(
    tenantFields({
      name: v.string(),
      priority: v.number(),
      department: v.optional(v.string()),
      departmentKey: v.optional(v.string()),
      category: v.optional(v.string()),
      categoryKey: v.optional(v.string()),
      currency: v.string(),
      minTotalMinor: v.number(),
      maxTotalMinor: v.optional(v.number()),
      approverUserIds: v.array(v.id("users")),
      status: recordStatus,
      version: v.number(),
      ...audited,
    }),
  ).index("by_orgId_status_priority", byOrg("status", "priority")),
  procurementDelegations: defineTable(
    tenantFields({
      delegatorUserId: v.id("users"),
      delegateUserId: v.id("users"),
      startsAt: v.number(),
      endsAt: v.optional(v.number()),
      revokedAt: v.optional(v.number()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_delegateUserId", byOrg("delegateUserId"))
    .index(
      "by_orgId_delegateUserId_revokedAt_endsAt",
      byOrg("delegateUserId", "revokedAt", "endsAt"),
    ),
  procurementRequests: defineTable(
    tenantFields({
      number: v.string(),
      sequence: v.number(),
      status: requestStatus,
      /** Submitted revisions so far; 0 until the first submit. */
      revision: v.number(),
      /** Bumped by every write; commands send the version they saw. */
      version: v.number(),
      ...requestContent,
      nextLineNumber: v.number(),
      requesterUserId: v.id("users"),
      preparerUserId: v.id("users"),
      /** Everyone who changed material content; none may approve it. */
      editorUserIds: v.array(v.id("users")),
      /** The current revision's route, while submitted or once decided. */
      route: v.optional(routeSnapshot),
      /** Audited reassignments of orphaned open approvals. */
      reassignments: v.optional(v.array(approvalReassignment)),
      submittedAt: v.optional(v.number()),
      decidedAt: v.optional(v.number()),
      /** The create's request ID and argument fingerprint, kept for good. */
      creationRequestId: v.optional(v.string()),
      creationRequestHash: v.optional(v.string()),
      ...audited,
    }),
  )
    .index("by_orgId_sequence", byOrg("sequence"))
    .index("by_orgId_creationRequestId", byOrg("creationRequestId"))
    .index("by_orgId_status_updatedAt", byOrg("status", "updatedAt"))
    .index(
      "by_orgId_destinationWarehouseId_status_updatedAt",
      byOrg("destinationWarehouseId", "status", "updatedAt"),
    )
    .index(
      "by_orgId_requesterUserId_updatedAt",
      byOrg("requesterUserId", "updatedAt"),
    )
    // A scoped requester's own requests, one warehouse at a time.
    .index(
      "by_orgId_requesterUserId_destinationWarehouseId_updatedAt",
      byOrg("requesterUserId", "destinationWarehouseId", "updatedAt"),
    ),
  procurementRequestRevisions: defineTable(
    tenantFields({
      requestId: v.id("procurementRequests"),
      revision: v.number(),
      ...requestContent,
      route: routeSnapshot,
      submittedAt: v.number(),
      submittedByUserId: v.id("users"),
    }),
  ).index("by_orgId_requestId_revision", byOrg("requestId", "revision")),
  procurementRequestDecisions: defineTable(
    tenantFields({
      requestId: v.id("procurementRequests"),
      revision: v.number(),
      outcome: decisionOutcome,
      reason: v.optional(v.string()),
      actorUserId: v.id("users"),
      channel: v.optional(v.literal("LINE")),
      /** The approver a delegate decided for. */
      onBehalfOfUserId: v.optional(v.id("users")),
      policyVersion: v.number(),
      decidedAt: v.number(),
    }),
  ).index("by_orgId_requestId_decidedAt", byOrg("requestId", "decidedAt")),
  /** One row per approver of a submitted revision: the approval queue. */
  procurementApprovalAssignments: defineTable(
    tenantFields({
      requestId: v.id("procurementRequests"),
      revision: v.number(),
      approverUserId: v.id("users"),
      state: v.union(v.literal("OPEN"), v.literal("CLOSED")),
      assignedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_approverUserId_state_assignedAt",
      byOrg("approverUserId", "state", "assignedAt"),
    )
    .index("by_orgId_requestId_revision", byOrg("requestId", "revision")),
  /**
   * One per approved request line: the quantity buyers may still order.
   * `heldUnits` is the sum of its active allocations' holdings and is
   * validated and updated in the same mutation as those allocations.
   */
  procurementDemandLines: defineTable(
    tenantFields({
      requestId: v.id("procurementRequests"),
      requestNumber: v.string(),
      requestRevision: v.number(),
      lineKey: v.string(),
      description: v.string(),
      unit: v.string(),
      quantityScale: v.number(),
      /** The approved estimate per unit: the line's approval envelope. */
      unitPriceMinor: v.number(),
      currency: v.string(),
      department: v.string(),
      /** The request's receiving warehouse; an order draws on one only. */
      destinationWarehouseId: v.id("warehouses"),
      destination: v.string(),
      approvedUnits: v.number(),
      heldUnits: v.number(),
      orderedUnits: v.number(),
      /** Demand withdrawn from the request; written by later slices. */
      canceledUnits: v.number(),
      openUnits: v.number(),
      state: v.union(
        v.literal("OPEN"),
        v.literal("FILLED"),
        v.literal("WITHDRAWN"),
      ),
      /** Audited withdrawals of unallocated approved demand before order issue. */
      withdrawals: v.optional(
        v.array(
          v.object({
            units: v.number(),
            reason: v.string(),
            withdrawnByUserId: v.id("users"),
            withdrawnAt: v.number(),
          }),
        ),
      ),
      approvedAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_requestId_lineKey", byOrg("requestId", "lineKey"))
    // scopedQueuePage builds these approvedAt index names from field lists.
    .index("by_orgId_state_approvedAt", byOrg("state", "approvedAt"))
    .index(
      "by_orgId_state_currency_approvedAt",
      byOrg("state", "currency", "approvedAt"),
    )
    .index(
      "by_orgId_destinationWarehouseId_state_approvedAt",
      byOrg("destinationWarehouseId", "state", "approvedAt"),
    )
    .index(
      "by_orgId_destinationWarehouseId_state_currency_approvedAt",
      byOrg("destinationWarehouseId", "state", "currency", "approvedAt"),
    ),
  /**
   * The durable PR-to-PO bridge: one order line drawing on one request
   * line. It holds max(draft, ordered) units while active, so a pending
   * reduction keeps the issued quantity until it is sent.
   */
  procurementAllocations: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      orderLineKey: v.string(),
      demandId: v.id("procurementDemandLines"),
      requestId: v.id("procurementRequests"),
      requestNumber: v.string(),
      requestLineKey: v.string(),
      quantityScale: v.number(),
      /** Proposed units, or the net issued commitment between amendments. */
      draftUnits: v.number(),
      /** Units in the order's issued revision. */
      orderedUnits: v.number(),
      /** Accepted receipt units, net of corrections. */
      receivedUnits: v.optional(v.number()),
      /** Outstanding units canceled on the currently issued revision. */
      canceledUnits: v.optional(v.number()),
      /** The current revision's net price terms, for envelope checks. */
      unitPriceMinor: v.number(),
      discountBasisPoints: v.number(),
      status: v.union(v.literal("ACTIVE"), v.literal("RELEASED")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_orderId", byOrg("orderId"))
    .index("by_orgId_requestId_status", byOrg("requestId", "status")),
  procurementOrders: defineTable(
    tenantFields({
      number: v.string(),
      sequence: v.number(),
      status: orderStatus,
      supplierId: v.id("procurementSuppliers"),
      supplierName: v.string(),
      currency: v.string(),
      /** The receiving warehouse of every source request line. */
      destinationWarehouseId: v.id("warehouses"),
      /** The warehouse's name when the order was created. */
      destination: v.string(),
      /** The latest revision number, including discarded drafts. */
      revision: v.number(),
      /** Optimistic write version after a discard changes the active snapshot. */
      commandVersion: v.optional(v.number()),
      /** The revision suppliers hold; stays active while a change is pending. */
      issuedRevision: v.optional(v.number()),
      revisionStatus,
      dispatchStatus,
      receivingStatus: v.optional(receivingStatus),
      /**
       * Bumped whenever receiving balances, exceptions or the amendment
       * state change; receiving commands send the version they opened.
       */
      receivingVersion: v.optional(v.number()),
      totalMinor: v.number(),
      nextLineNumber: v.number(),
      buyerUserId: v.id("users"),
      creationRequestId: v.optional(v.string()),
      creationRequestHash: v.optional(v.string()),
      canceledAt: v.optional(v.number()),
      ...audited,
    }),
  )
    .index("by_orgId_sequence", byOrg("sequence"))
    .index("by_orgId_creationRequestId", byOrg("creationRequestId"))
    .index("by_orgId_status_updatedAt", byOrg("status", "updatedAt"))
    .index(
      "by_orgId_status_dispatchStatus_updatedAt",
      byOrg("status", "dispatchStatus", "updatedAt"),
    )
    .index(
      "by_orgId_status_dispatchStatus_receivingStatus_updatedAt",
      byOrg("status", "dispatchStatus", "receivingStatus", "updatedAt"),
    )
    .index(
      "by_orgId_receivingStatus_updatedAt",
      byOrg("receivingStatus", "updatedAt"),
    )
    .index(
      "by_orgId_receivingStatus_issuedRevision",
      byOrg("receivingStatus", "issuedRevision"),
    )
    .index(
      "by_orgId_supplierId_receivingStatus_updatedAt",
      byOrg("supplierId", "receivingStatus", "updatedAt"),
    )
    .index(
      "by_orgId_destinationWarehouseId_status_updatedAt",
      byOrg("destinationWarehouseId", "status", "updatedAt"),
    )
    .index(
      "by_orgId_destinationWarehouseId_status_dispatchStatus_updatedAt",
      byOrg("destinationWarehouseId", "status", "dispatchStatus", "updatedAt"),
    )
    .index(
      "by_orgId_warehouse_status_dispatch_receiving_updatedAt",
      byOrg(
        "destinationWarehouseId",
        "status",
        "dispatchStatus",
        "receivingStatus",
        "updatedAt",
      ),
    )
    .index(
      "by_orgId_destinationWarehouseId_receivingStatus_updatedAt",
      byOrg("destinationWarehouseId", "receivingStatus", "updatedAt"),
    ),
  /** Immutable supplier-facing snapshots; sign-off and issue are set once. */
  procurementOrderRevisions: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      revision: v.number(),
      supplier: v.object({
        name: v.string(),
        contactName: v.optional(v.string()),
        contactEmail: v.optional(v.string()),
        contactPhone: v.optional(v.string()),
      }),
      currency: v.string(),
      destination: v.string(),
      terms: orderTerms,
      rounding: v.literal("HALF_UP_PER_LINE"),
      lines: v.array(orderLine),
      subtotalMinor: v.number(),
      taxMinor: v.number(),
      totalMinor: v.number(),
      preparedAt: v.number(),
      preparedByUserId: v.id("users"),
      authorizedAt: v.optional(v.number()),
      authorizedByUserId: v.optional(v.id("users")),
      /** True when the policy owner authorized beyond the approval envelope. */
      beyondEnvelope: v.optional(v.boolean()),
      discardedAt: v.optional(v.number()),
      envelopeApproval: v.optional(
        v.object({ userId: v.id("users"), at: v.number() }),
      ),
      issue: v.optional(
        v.object({
          /** Manual-send evidence, or recorded provider acceptance. */
          method: v.union(v.literal("MANUAL"), v.literal("PROVIDER")),
          channel: sendChannel,
          recipient: v.string(),
          sentAt: v.number(),
          evidenceNote: v.string(),
          dispatchId: v.optional(v.id("procurementDispatches")),
          providerMessageId: v.optional(v.string()),
          recordedAt: v.number(),
          recordedByUserId: v.id("users"),
        }),
      ),
    }),
  ).index("by_orgId_orderId_revision", byOrg("orderId", "revision")),
  /**
   * The durable send intent of one order revision: at most one per
   * revision, whatever request ID released it. Provider attempts, status
   * checks and the final evidence stay on it; the owner sees it in the
   * Exceptions queue while it needs a decision.
   */
  procurementDispatches: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      orderNumber: v.string(),
      /** The order's receiving warehouse, for the scoped Exceptions queue. */
      destinationWarehouseId: v.id("warehouses"),
      revision: v.number(),
      method: v.union(v.literal("PROVIDER"), v.literal("MANUAL")),
      channel: sendChannel,
      recipient: v.string(),
      /** Stable per revision, so the provider can deduplicate a retry. */
      idempotencyKey: v.string(),
      /** Digest of the frozen supplier-facing snapshot it delivers. */
      snapshotDigest: v.string(),
      state: deliveryState,
      uncertain: v.boolean(),
      version: v.number(),
      attempts: v.array(dispatchAttempt),
      leaseId: v.optional(v.string()),
      leaseExpiresAt: v.optional(v.number()),
      failureCode: v.optional(v.string()),
      accepted: v.optional(
        v.object({
          at: v.number(),
          providerMessageId: v.optional(v.string()),
        }),
      ),
      conflict: v.optional(v.literal("ACCEPTED_AFTER_CANCEL")),
      check: v.optional(
        v.object({
          checkId: v.string(),
          expiresAt: v.number(),
          completedAttemptId: v.optional(v.string()),
        }),
      ),
      lastCheck: v.optional(
        v.object({ at: v.number(), outcome: statusOutcome }),
      ),
      acknowledged: v.optional(
        v.object({
          at: v.number(),
          byUserId: v.id("users"),
          note: v.string(),
          acceptedConflict: v.optional(v.boolean()),
        }),
      ),
      /** Release actor for durable request replay, even after recovery. */
      releasedByUserId: v.optional(v.id("users")),
      /** The actor accountable for the next action and for any queued retry. */
      ownerUserId: v.id("users"),
      /** Mirrors `needsAttention`, for the owner's Exceptions queue. */
      attention: v.union(v.literal("OPEN"), v.literal("NONE")),
      releaseRequestId: v.optional(v.string()),
      releaseRequestHash: v.optional(v.string()),
      /**
       * Queued by an automatic release rule, not a person: the decision,
       * the rule versions it ran on, and its daily-limit reservation.
       */
      automatic: v.optional(
        v.object({
          decisionId: v.id("procurementReleaseDecisions"),
          organizationRule: ruleRef,
          supplierRule: ruleRef,
          amountMinor: v.number(),
          currency: v.string(),
          day: v.string(),
          reservation: reservationState,
        }),
      ),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_orderId_revision", byOrg("orderId", "revision"))
    .index("by_orgId_releaseRequestId", byOrg("releaseRequestId"))
    .index("by_orgId_attention_updatedAt", byOrg("attention", "updatedAt"))
    .index("by_orgId_orderId_attention", byOrg("orderId", "attention"))
    .index("by_orgId_orderId_updatedAt", byOrg("orderId", "updatedAt"))
    .index(
      "by_orgId_ownerUserId_attention_updatedAt",
      byOrg("ownerUserId", "attention", "updatedAt"),
    )
    .index(
      "by_orgId_ownerUserId_destinationWarehouseId_attention_updatedAt",
      byOrg("ownerUserId", "destinationWarehouseId", "attention", "updatedAt"),
    )
    .index(
      "by_orgId_destinationWarehouseId_attention_updatedAt",
      byOrg("destinationWarehouseId", "attention", "updatedAt"),
    ),
  /**
   * Append-only receipt evidence, kept apart from finished goods and stock:
   * a dated receipt, a correction linked to the receipt it adjusts, or a
   * cancellation of outstanding quantity. Each line's split across the
   * PR-to-PO allocations is persisted, so a correction or replay books the
   * same allocations.
   */
  procurementReceivingEvents: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      kind: receivingEventKind,
      /** The issued revision the event was verified against. */
      issuedRevision: v.number(),
      /** Receipt date (`YYYY-MM-DD`); corrections keep their receipt's. */
      receivedOn: v.optional(v.string()),
      /**
       * Receipts only: the supplier's delivery note or service reference.
       * One per order unless a receiver confirms a separate delivery.
       */
      deliveryReference: v.optional(v.string()),
      deliveryKey: v.optional(v.string()),
      note: v.optional(v.string()),
      correctsEventId: v.optional(v.id("procurementReceivingEvents")),
      /** The review exception a buyer accepted into this receipt. */
      exceptionId: v.optional(v.id("procurementReceivingExceptions")),
      /** Cancellation only: the canceled demand returns to the buying queue. */
      stillNeeded: v.optional(v.boolean()),
      lines: v.array(
        v.object({
          lineKey: v.string(),
          /** Accepted (negative to reverse) or canceled units. */
          units: v.number(),
          service: v.optional(v.boolean()),
          split: v.array(share),
        }),
      ),
      creationRequestId: v.optional(v.string()),
      creationRequestHash: v.optional(v.string()),
      recordedAt: v.number(),
      recordedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_orderId_recordedAt", byOrg("orderId", "recordedAt"))
    .index("by_orgId_orderId_kind", byOrg("orderId", "kind"))
    .index("by_orgId_orderId_deliveryKey", byOrg("orderId", "deliveryKey"))
    .index("by_orgId_creationRequestId", byOrg("creationRequestId")),
  /** Received units held for review instead of being counted as accepted. */
  procurementReceivingExceptions: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      orderNumber: v.string(),
      /** The order's receiving warehouse, for the scoped Exceptions queue. */
      destinationWarehouseId: v.id("warehouses"),
      eventId: v.id("procurementReceivingEvents"),
      lineKey: v.string(),
      description: v.string(),
      unit: v.string(),
      quantityScale: v.number(),
      issuedRevision: v.number(),
      reason: exceptionReason,
      units: v.number(),
      service: v.optional(v.boolean()),
      state: exceptionState,
      /**
       * The buyer who resolves it with the supplier. Another buyer takes it
       * over once the owner can no longer manage sourcing.
       */
      ownerUserId: v.id("users"),
      createdAt: v.number(),
      resolvedAt: v.optional(v.number()),
      resolvedByUserId: v.optional(v.id("users")),
      resolutionNote: v.optional(v.string()),
      resolutionRequestId: v.optional(v.string()),
      resolutionRequestHash: v.optional(v.string()),
      acceptedEventId: v.optional(v.id("procurementReceivingEvents")),
    }),
  )
    .index("by_orgId_orderId", byOrg("orderId"))
    .index(
      "by_orgId_ownerUserId_state_createdAt",
      byOrg("ownerUserId", "state", "createdAt"),
    )
    .index(
      "by_orgId_ownerUserId_destinationWarehouseId_state_createdAt",
      byOrg("ownerUserId", "destinationWarehouseId", "state", "createdAt"),
    )
    .index("by_orgId_state_createdAt", byOrg("state", "createdAt"))
    .index(
      "by_orgId_destinationWarehouseId_state_createdAt",
      byOrg("destinationWarehouseId", "state", "createdAt"),
    )
    .index("by_orgId_resolutionRequestId", byOrg("resolutionRequestId")),
  /**
   * Immutable automatic release rule versions: one sequence for the
   * organization (`scopeKey` "ORGANIZATION") and one per supplier
   * (`scopeKey` the supplier ID). The highest version is in force.
   */
  procurementReleaseRules: defineTable(
    tenantFields({
      scope: releaseScope,
      scopeKey: v.string(),
      supplierId: v.optional(v.id("procurementSuppliers")),
      version: v.number(),
      mode: releaseMode,
      currency: v.string(),
      /** The largest order total released automatically, in minor units. */
      perOrderLimitMinor: v.number(),
      /** Organization only: automatic sends reserved per local day. */
      dailyLimitMinor: v.optional(v.number()),
      /** Organization only: how far back a repeat basis may be issued. */
      windowDays: v.optional(v.number()),
      /** Organization only: allowed net unit price variance. */
      priceVarianceBasisPoints: v.optional(v.number()),
      /** Organization only: the zone whose calendar day the limit counts. */
      timeZone: v.optional(v.string()),
      note: v.optional(v.string()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_scopeKey_version", byOrg("scopeKey", "version")),
  /**
   * The dispatch pause of the organization (`scopeKey` "ORGANIZATION") or
   * one supplier. A pause stops new claims and new automatic queuing; sends
   * already in flight still settle and reconcile.
   */
  procurementDispatchPauses: defineTable(
    tenantFields({
      scopeKey: v.string(),
      supplierId: v.optional(v.id("procurementSuppliers")),
      paused: v.boolean(),
      note: v.optional(v.string()),
      changedAt: v.number(),
      changedByUserId: v.id("users"),
      version: v.number(),
    }),
  ).index("by_orgId_scopeKey", byOrg("scopeKey")),
  /** Automatic-release reservations per organization-local day and currency. */
  procurementReleaseLedgers: defineTable(
    tenantFields({
      day: v.string(),
      currency: v.string(),
      reservedMinor: v.number(),
      simulatedMinor: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_day_currency", byOrg("day", "currency")),
  /**
   * Every automatic release evaluation of an authorized order revision,
   * with the rule versions it ran on and why it held: the dry-run log and
   * the explanation shown on the order.
   */
  procurementReleaseDecisions: defineTable(
    tenantFields({
      orderId: v.id("procurementOrders"),
      orderNumber: v.string(),
      /** The order's receiving warehouse, for the scoped decision log. */
      destinationWarehouseId: v.id("warehouses"),
      revision: v.number(),
      supplierId: v.id("procurementSuppliers"),
      supplierName: v.string(),
      /** The effective mode: the lower of the two rules. */
      mode: releaseMode,
      outcome: releaseOutcome,
      reasons: v.array(holdReason),
      organizationRule: ruleRef,
      supplierRule: v.optional(ruleRef),
      totalMinor: v.number(),
      currency: v.string(),
      day: v.string(),
      basis: v.array(
        v.object({
          lineKey: v.string(),
          orderId: v.id("procurementOrders"),
          orderNumber: v.string(),
          revision: v.number(),
        }),
      ),
      dispatchId: v.optional(v.id("procurementDispatches")),
      evaluatedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_orderId_revision_evaluatedAt",
      byOrg("orderId", "revision", "evaluatedAt"),
    )
    .index("by_orgId_evaluatedAt", byOrg("evaluatedAt"))
    .index(
      "by_orgId_destinationWarehouseId_evaluatedAt",
      byOrg("destinationWarehouseId", "evaluatedAt"),
    )
    .index(
      "by_orgId_organizationRule_outcome",
      byOrg("organizationRule.ruleId", "outcome"),
    )
    .index(
      "by_orgId_supplierRule_outcome",
      byOrg("supplierRule.ruleId", "outcome"),
    ),
};
