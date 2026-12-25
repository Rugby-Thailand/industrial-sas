/**
 * Pallet status and retirement fields. Every pallet `status` write spreads
 * `palletStatusPatch`, and every retirement spreads `palletRetirementPatch`,
 * so the timing fields stay in step with the status they describe
 * (`tests/integration/pallet-lifecycle-writes.integration.test.ts`).
 */
import { measured } from "./placement";

type PalletStatus =
  "AWAITING_MEASUREMENT" | "AWAITING_PLACEMENT" | "RESERVED" | "STORED";

export const RETIREMENT_KINDS = [
  "SHIPPED",
  "REPACKED",
  "CANCELLED",
  "OTHER",
  "MISSING",
  "WRITTEN_OFF",
  "USED",
  "SENT_BACK",
  "UNDONE",
] as const;
type RetirementKind = (typeof RETIREMENT_KINDS)[number];

interface PalletTiming {
  readonly status: PalletStatus;
  readonly storedAt?: number;
}

/**
 * The status write. `statusChangedAt` moves only when the status changes, so
 * rewriting the same status keeps its "since". `storedAt` is set the first
 * time the pallet becomes STORED. Omit `current` for a new pallet.
 */
export function palletStatusPatch(
  status: PalletStatus,
  now: number,
  current?: PalletTiming,
): { status: PalletStatus; statusChangedAt?: number; storedAt?: number } {
  if (current?.status === status) return { status };
  return {
    status,
    statusChangedAt: now,
    ...(status === "STORED" && current?.storedAt === undefined
      ? { storedAt: now }
      : {}),
  };
}

/**
 * Where a pallet without a placement waits: placement once measured. Batch
 * packages can be assigned by label before they have dimensions.
 */
export function unplacedStatus(
  pallet: Parameters<typeof measured>[0] & {
    readonly preparationBatchId?: string;
  },
) {
  return pallet.preparationBatchId || measured(pallet)
    ? "AWAITING_PLACEMENT"
    : "AWAITING_MEASUREMENT";
}

/** The retirement write; `storedAt: undefined` clears it in a patch. */
export function palletRetirementPatch(
  kind: RetirementKind,
  now: number,
  reason?: string,
): {
  retiredAt: number;
  retirementKind: RetirementKind;
  retirementReason?: string;
  storedAt: undefined;
} {
  return {
    retiredAt: now,
    retirementKind: kind,
    ...(reason === undefined ? {} : { retirementReason: reason }),
    storedAt: undefined,
  };
}

/**
 * A missing pallet is in stock again: the opposite of the retirement write.
 * Spread it together with `palletStatusPatch`.
 */
export const palletReturnPatch = (): {
  retiredAt: undefined;
  retirementKind: undefined;
  retirementReason: undefined;
} => ({
  retiredAt: undefined,
  retirementKind: undefined,
  retirementReason: undefined,
});
