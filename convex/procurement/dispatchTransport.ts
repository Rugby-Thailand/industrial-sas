import type { SendOutcome, StatusOutcome } from "../model/procurement/dispatch";

/*
 * The one supplier delivery channel: an email-style message carrying the
 * frozen supplier-facing revision. No provider has been chosen, so the
 * production adapter is not configured: it refuses every send as a known
 * failure and never makes a network call. Choosing a provider and verified
 * sender is a separate, reviewed change (see the implementation plan).
 */

export interface SupplierOrderLine {
  readonly lineKey: string;
  readonly description: string;
  readonly unit: string;
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly discountBasisPoints: number;
  readonly taxRateBasisPoints: number;
  readonly amountMinor: number;
}

/** Exactly what the supplier receives; internal PR references are omitted. */
export interface SupplierOrderDocument {
  readonly number: string;
  readonly revision: number;
  readonly supplier: {
    readonly name: string;
    readonly contactName?: string;
    readonly contactEmail?: string;
    readonly contactPhone?: string;
  };
  readonly currency: string;
  readonly destination: string;
  readonly terms: {
    readonly paymentTerms?: string;
    readonly deliveryDate?: string;
    readonly supplierNote?: string;
  };
  readonly lines: SupplierOrderLine[];
  readonly subtotalMinor: number;
  readonly taxMinor: number;
  readonly totalMinor: number;
}

export interface SupplierOrderMessage {
  /** Stable per revision. A configured provider must deduplicate accepted sends. */
  readonly idempotencyKey: string;
  /** Reference identifying this attempt separately from the revision key. */
  readonly attemptId: string;
  readonly to: string;
  readonly document: SupplierOrderDocument;
}

export interface SupplierDispatchTransport {
  /**
   * One attempt. Must settle within the dispatch lease: a timeout or any
   * ambiguous answer is UNKNOWN. Use FAILED only when the request cannot
   * have reached the supplier and cannot be accepted later.
   */
  readonly send: (message: SupplierOrderMessage) => Promise<SendOutcome>;
  /**
   * Read-only status. NOT_FOUND is an observation. NOT_ACCEPTED requires
   * definitive rejection of this exact attempt, including any delayed
   * processing. If the provider cannot guarantee that, return UNKNOWN.
   */
  readonly status: (attempt: {
    readonly idempotencyKey: string;
    readonly attemptId: string;
  }) => Promise<StatusOutcome>;
}

export const notConfiguredTransport: SupplierDispatchTransport = Object.freeze({
  send: async () => ({
    kind: "FAILED" as const,
    code: "PROVIDER_NOT_CONFIGURED",
  }),
  status: async () => ({
    kind: "UNKNOWN" as const,
    code: "PROVIDER_NOT_CONFIGURED",
  }),
});

/** The transport the dispatch worker uses. Tests substitute a fake. */
export function supplierTransport(): SupplierDispatchTransport {
  return notConfiguredTransport;
}
