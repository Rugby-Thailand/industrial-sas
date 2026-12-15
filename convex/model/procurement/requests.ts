import { fail, ok, type Result } from "../result";
import {
  MAX_QUANTITY,
  MAX_QUANTITY_SCALE,
  isProcurementCurrency,
  lineAmountMinor,
  totalMinor,
  type ProcurementCurrency,
} from "./money";

/** Purchase request statuses. Approval is distinct from later order states. */
export const REQUEST_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "RETURNED",
  "APPROVED",
  "REJECTED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_LIMITS = Object.freeze({
  title: 200,
  department: 64,
  category: 64,
  notes: 2000,
  description: 200,
  unit: 16,
  lines: 50,
  reason: 1000,
});

interface RequestLineInput {
  /** An existing line's stable key; absent for a new line. */
  readonly lineKey?: string;
  readonly description: string;
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unit: string;
  readonly unitPriceMinor: number;
}

interface RequestDraftInput {
  readonly title: string;
  readonly department: string;
  readonly category: string;
  readonly currency: string;
  readonly neededBy?: string;
  readonly notes?: string;
  readonly lines: readonly RequestLineInput[];
}

interface RequestLine {
  readonly lineKey: string;
  readonly description: string;
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unit: string;
  readonly unitPriceMinor: number;
  readonly amountMinor: number;
}

interface RequestDraft {
  readonly title: string;
  readonly department: string;
  readonly departmentKey: string;
  readonly category: string;
  readonly categoryKey: string;
  readonly currency: ProcurementCurrency;
  readonly neededBy?: string;
  readonly notes?: string;
  readonly lines: readonly RequestLine[];
  readonly totalMinor: number;
  readonly nextLineNumber: number;
}

interface DraftRefusal {
  readonly code: "FIELD_INVALID";
  readonly field: string;
}

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u;

/** A real `YYYY-MM-DD` calendar day: the pattern alone accepts 31 February. */
export function isCalendarDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(value);
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

/** The routing key of a department or category: case- and width-folded. */
export function routingKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase("en-US");
}

function text(
  value: string | undefined,
  limit: number,
  field: string,
  required: boolean,
): Result<string | undefined, DraftRefusal> {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length === 0)
    return required ? fail({ code: "FIELD_INVALID", field }) : ok(undefined);
  return trimmed.length > limit
    ? fail({ code: "FIELD_INVALID", field })
    : ok(trimmed);
}

/**
 * Validate a draft and give each line its stable key. A supplied key must
 * belong to `existingKeys`; new lines take `L<n>` from `nextLineNumber`, so
 * a removed line's key is never reused.
 */
export function validateDraft(
  input: RequestDraftInput,
  existingKeys: ReadonlySet<string>,
  nextLineNumber: number,
): Result<RequestDraft, DraftRefusal> {
  const title = text(input.title, REQUEST_LIMITS.title, "title", true);
  if (!title.ok) return title;
  const department = text(
    input.department,
    REQUEST_LIMITS.department,
    "department",
    true,
  );
  if (!department.ok) return department;
  const category = text(
    input.category,
    REQUEST_LIMITS.category,
    "category",
    true,
  );
  if (!category.ok) return category;
  if (!isProcurementCurrency(input.currency))
    return fail({ code: "FIELD_INVALID", field: "currency" });
  const notes = text(input.notes, REQUEST_LIMITS.notes, "notes", false);
  if (!notes.ok) return notes;
  const neededBy = input.neededBy?.trim() || undefined;
  if (
    neededBy !== undefined &&
    (!ISO_DATE.test(neededBy) ||
      new Date(`${neededBy}T00:00:00.000Z`).toISOString().slice(0, 10) !==
        neededBy)
  )
    return fail({ code: "FIELD_INVALID", field: "neededBy" });
  if (input.lines.length === 0 || input.lines.length > REQUEST_LIMITS.lines)
    return fail({ code: "FIELD_INVALID", field: "lines" });

  const used = new Set<string>();
  let next = nextLineNumber;
  const lines: RequestLine[] = [];
  for (const [index, line] of input.lines.entries()) {
    const field = (name: string) =>
      fail({ code: "FIELD_INVALID" as const, field: `lines.${index}.${name}` });
    if (line.lineKey !== undefined) {
      if (!existingKeys.has(line.lineKey) || used.has(line.lineKey))
        return field("lineKey");
      used.add(line.lineKey);
    }
    const description = text(
      line.description,
      REQUEST_LIMITS.description,
      `lines.${index}.description`,
      true,
    );
    if (!description.ok) return description;
    const unit = text(
      line.unit,
      REQUEST_LIMITS.unit,
      `lines.${index}.unit`,
      true,
    );
    if (!unit.ok) return unit;
    const { quantityUnits, quantityScale, unitPriceMinor } = line;
    if (
      !Number.isInteger(quantityScale) ||
      quantityScale < 0 ||
      quantityScale > MAX_QUANTITY_SCALE
    )
      return field("quantity");
    if (
      !Number.isSafeInteger(quantityUnits) ||
      quantityUnits <= 0 ||
      quantityUnits > MAX_QUANTITY * 10 ** quantityScale
    )
      return field("quantity");
    if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0)
      return field("unitPrice");
    const amountMinor = lineAmountMinor(
      { units: quantityUnits, scale: quantityScale },
      unitPriceMinor,
    );
    if (amountMinor === null) return field("unitPrice");
    lines.push({
      lineKey: line.lineKey ?? `L${next++}`,
      description: description.value!,
      quantityUnits,
      quantityScale,
      unit: unit.value!,
      unitPriceMinor,
      amountMinor,
    });
  }
  const total = totalMinor(lines.map((line) => line.amountMinor));
  if (total === null) return fail({ code: "FIELD_INVALID", field: "lines" });

  return ok({
    title: title.value!,
    department: department.value!,
    departmentKey: routingKey(department.value!),
    category: category.value!,
    categoryKey: routingKey(category.value!),
    currency: input.currency,
    ...(neededBy === undefined ? {} : { neededBy }),
    ...(notes.value === undefined ? {} : { notes: notes.value }),
    lines,
    totalMinor: total,
    nextLineNumber: next,
  });
}

/** Display number of the n-th request of an organization. */
export const requestNumber = (sequence: number): string =>
  `PR-${String(sequence).padStart(6, "0")}`;
