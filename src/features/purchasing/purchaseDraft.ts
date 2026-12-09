import {
  MAX_QUANTITY_SCALE,
  PROCUREMENT_CURRENCIES,
  formatDecimal,
  formatMoney,
  isProcurementCurrency,
  lineAmountMinor,
  parseDecimal,
  parseMoney,
  type ProcurementCurrency,
} from "../../../convex/model/procurement/money";

/** One editable item row; `rowId` keys React, `lineKey` is the server's. */
export interface LineDraft {
  readonly rowId: string;
  readonly lineKey?: string;
  readonly description: string;
  readonly quantity: string;
  readonly unit: string;
  readonly unitPrice: string;
}

export interface PurchaseDraft {
  readonly title: string;
  readonly department: string;
  readonly category: string;
  readonly currency: ProcurementCurrency;
  /** The receiving warehouse; empty until one is chosen. */
  readonly destinationWarehouseId: string;
  readonly neededBy: string;
  readonly notes: string;
  readonly lines: readonly LineDraft[];
}

export const CURRENCIES = Object.keys(
  PROCUREMENT_CURRENCIES,
) as ProcurementCurrency[];

let rowCounter = 0;
export const emptyLine = (): LineDraft => ({
  rowId: `row-${++rowCounter}`,
  description: "",
  quantity: "",
  unit: "",
  unitPrice: "",
});

export const emptyDraft = (): PurchaseDraft => ({
  title: "",
  department: "",
  category: "",
  currency: "THB",
  destinationWarehouseId: "",
  neededBy: "",
  notes: "",
  lines: [emptyLine()],
});

export interface RequestLineRow {
  readonly lineKey: string;
  readonly description: string;
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unit: string;
  readonly unitPriceMinor: number;
  readonly amountMinor: number;
}

export interface RequestRow {
  readonly title: string;
  readonly department: string;
  readonly category: string;
  readonly currency: string;
  readonly destinationWarehouseId: string;
  readonly neededBy?: string;
  readonly notes?: string;
  readonly lines: readonly RequestLineRow[];
}

export function draftFromRequest(request: RequestRow): PurchaseDraft {
  const currency = isProcurementCurrency(request.currency)
    ? request.currency
    : "THB";
  return {
    title: request.title,
    department: request.department,
    category: request.category,
    currency,
    destinationWarehouseId: request.destinationWarehouseId,
    neededBy: request.neededBy ?? "",
    notes: request.notes ?? "",
    lines: request.lines.map((line) => ({
      rowId: line.lineKey,
      lineKey: line.lineKey,
      description: line.description,
      quantity: formatDecimal(line.quantityUnits, line.quantityScale),
      unit: line.unit,
      unitPrice: formatMoney(line.unitPriceMinor, currency),
    })),
  };
}

/**
 * A fresh draft prefilled from an existing request: its details and lines
 * as new lines, without the earlier needed-by date.
 */
export function copyDraft(request: RequestRow): PurchaseDraft {
  const draft = draftFromRequest(request);
  return {
    ...draft,
    neededBy: "",
    lines: draft.lines.map((line) => ({
      ...emptyLine(),
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
    })),
  };
}

export type DraftCommand = {
  title: string;
  department: string;
  category: string;
  currency: string;
  destinationWarehouseId: string;
  neededBy?: string;
  notes?: string;
  lines: {
    lineKey?: string;
    description: string;
    quantityUnits: number;
    quantityScale: number;
    unit: string;
    unitPriceMinor: number;
  }[];
};

/**
 * The command a draft sends, or the first field the server would refuse
 * for a number it cannot read. Text fields are trimmed by the server.
 */
export function draftCommand(
  draft: PurchaseDraft,
): { ok: true; value: DraftCommand } | { ok: false; field: string } {
  if (draft.destinationWarehouseId === "")
    return { ok: false, field: "destinationWarehouseId" };
  const lines: DraftCommand["lines"] = [];
  for (const [index, line] of draft.lines.entries()) {
    const quantity = parseDecimal(line.quantity, MAX_QUANTITY_SCALE);
    if (quantity === null || quantity.units === 0)
      return { ok: false, field: `lines.${index}.quantity` };
    const unitPriceMinor = parseMoney(line.unitPrice, draft.currency);
    if (unitPriceMinor === null)
      return { ok: false, field: `lines.${index}.unitPrice` };
    lines.push({
      ...(line.lineKey === undefined ? {} : { lineKey: line.lineKey }),
      description: line.description,
      quantityUnits: quantity.units,
      quantityScale: quantity.scale,
      unit: line.unit,
      unitPriceMinor,
    });
  }
  return {
    ok: true,
    value: {
      title: draft.title,
      department: draft.department,
      category: draft.category,
      currency: draft.currency,
      destinationWarehouseId: draft.destinationWarehouseId,
      ...(draft.neededBy.trim() ? { neededBy: draft.neededBy.trim() } : {}),
      ...(draft.notes.trim() ? { notes: draft.notes } : {}),
      lines,
    },
  };
}

/** The estimated total of the readable lines, in minor units. */
export function draftTotalMinor(draft: PurchaseDraft): number {
  let total = 0;
  for (const line of draft.lines) {
    const quantity = parseDecimal(line.quantity, MAX_QUANTITY_SCALE);
    const price = parseMoney(line.unitPrice, draft.currency);
    if (quantity === null || price === null) continue;
    total += lineAmountMinor(quantity, price) ?? 0;
  }
  return total;
}

/** Locale currency text for an amount in minor units. */
export function moneyText(
  locale: string,
  minor: number,
  currency: string,
): string {
  const exponent = isProcurementCurrency(currency)
    ? PROCUREMENT_CURRENCIES[currency]
    : 2;
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  const base = 10n ** BigInt(exponent);
  const minorUnits = BigInt(minor);
  if (exponent === 0) return formatter.format(minorUnits);
  const fraction = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumIntegerDigits: exponent,
  }).format(minorUnits % base);
  return formatter
    .formatToParts(minorUnits / base)
    .map((part) => (part.type === "fraction" ? fraction : part.value))
    .join("");
}

export const quantityText = (line: RequestLineRow) =>
  `${formatDecimal(line.quantityUnits, line.quantityScale)} ${line.unit}`;

/** Purchasing command outcome, read through the authorization envelope. */
export type CommandResult =
  | { readonly ok: true; readonly id: string }
  | {
      readonly ok: false;
      readonly code: string;
      readonly field?: string;
      readonly reason?: string;
      readonly requestId?: string;
    };

const KNOWN_CODES = new Set([
  "FIELD_INVALID",
  "VERSION_CONFLICT",
  "NOT_FOUND",
  "NOT_EDITABLE",
  "NO_ELIGIBLE_APPROVER",
  "APPROVER_STILL_ELIGIBLE",
  "APPROVER_INELIGIBLE",
  "NOT_SUBMITTED",
  "MODULE_NOT_CONFIGURED",
  "REASON_REQUIRED",
  "SELF_APPROVAL",
  "NOT_ELIGIBLE",
  "NOT_PENDING",
  "SUPPLIER_UNAVAILABLE",
  "CURRENCY_MISMATCH",
  "INSUFFICIENT_QUANTITY",
  "ORDER_SPLIT_LIMIT",
  "REQUEST_ARGUMENT_CONFLICT",
  "STALE_REVISION",
  "ORDER_CANCELED",
  "ALREADY_AUTHORIZED",
  "REAPPROVAL_REQUIRED",
  "NOT_AUTHORIZED",
  "ALREADY_ISSUED",
  "NO_CHANGES",
  "BELOW_RECEIVED",
  "NOT_ISSUED",
  "RECEIVING_LIMIT",
  "OVER_RECEIPT",
  "OVER_CORRECTION",
  "NOT_CORRECTABLE",
  "NOT_OUTSTANDING",
  "AMENDMENT_PENDING",
  "ALREADY_RESOLVED",
  "ALREADY_RELEASED",
  "DISPATCH_UNRESOLVED",
  "DISPATCH_IN_PROGRESS",
  "RECIPIENT_UNVERIFIED",
  "RECIPIENT_CHANGED",
  "RECONCILE_REQUIRED",
  "NOT_RETRYABLE",
  "RETRY_LIMIT",
  "NOT_UNCERTAIN",
  "CHECK_IN_PROGRESS",
  "NOT_ACKNOWLEDGEABLE",
  "REPLAY_RESULT_UNVERIFIABLE",
  "DUPLICATE_KEY",
  "REFERENCE_NOT_FOUND",
  "DISPATCH_PAUSED",
  "ENABLE_NOT_ALLOWED",
  "DRY_RUN_REQUIRED",
  "RESUME_NOT_ALLOWED",
  "ORGANIZATION_RULE_REQUIRED",
  "DESTINATION_UNAVAILABLE",
  "DESTINATION_MISMATCH",
  "DUPLICATE_DELIVERY",
  "REVISION_LIMIT",
  "ACTIVE_RULE_LIMIT",
]);

export function parseSubmitError(code: string | null): string | undefined {
  return code !== null &&
    (KNOWN_CODES.has(code) || code === "DENIED" || code === "UNKNOWN")
    ? code
    : undefined;
}

export function readCommand(outcome: unknown): CommandResult {
  const envelope = outcome as
    | {
        ok?: unknown;
        denial?: { reason?: unknown; code?: unknown; requestId?: unknown };
        value?: { ok?: unknown; id?: unknown; code?: unknown; field?: unknown };
      }
    | null
    | undefined;
  if (envelope?.ok !== true) {
    const reason =
      typeof envelope?.denial?.reason === "string"
        ? envelope.denial.reason
        : typeof envelope?.denial?.code === "string"
          ? envelope.denial.code
          : undefined;
    const requestId =
      typeof envelope?.denial?.requestId === "string"
        ? envelope.denial.requestId
        : undefined;
    return {
      ok: false,
      code: "DENIED",
      ...(reason ? { reason } : {}),
      ...(requestId ? { requestId } : {}),
    };
  }
  const value = envelope.value;
  if (value?.ok === true && typeof value.id === "string")
    return { ok: true, id: value.id };
  const code =
    typeof value?.code === "string" && KNOWN_CODES.has(value.code)
      ? value.code
      : "UNKNOWN";
  return {
    ok: false,
    code,
    ...(typeof value?.field === "string" ? { field: value.field } : {}),
  };
}

/**
 * A write that threw. A Convex mutation that throws did not commit (the
 * client retries a lost connection itself), so this is a definitive refusal.
 */
export function thrownCommand(error: unknown): CommandResult & { ok: false } {
  const data: unknown =
    error && typeof error === "object" && "data" in error ? error.data : null;
  const code =
    data && typeof data === "object" && "code" in data ? data.code : null;
  return {
    ok: false,
    code: typeof code === "string" && KNOWN_CODES.has(code) ? code : "UNKNOWN",
  };
}
