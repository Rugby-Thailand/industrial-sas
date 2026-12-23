/**
 * What is kept on file for a customer beside its profile: notes, documents,
 * complaints and returnable packaging. Pure limits and rules.
 */
import { fail, ok, type Result } from "../result";

export const DOCUMENT_KINDS = [
  "PACKAGING_STANDARD",
  "LABEL_SAMPLE",
  "QUALITY_AGREEMENT",
  "DRAWING",
  "REFERENCE_PHOTO",
  "OTHER",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_TYPES: readonly string[] = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const isDocumentFile = (contentType: string, size: number) =>
  DOCUMENT_TYPES.includes(contentType) &&
  Number.isSafeInteger(size) &&
  size >= 1 &&
  size <= MAX_DOCUMENT_BYTES;

export const COMPLAINT_STATUSES = ["OPEN", "CONTAINED", "CLOSED"] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const RECORD_LIMITS = {
  title: 200,
  revision: 40,
  note: 1_000,
  complaintText: 2_000,
  owner: 200,
  complaintJobs: 20,
  complaintProducts: 20,
  containerName: 100,
  containers: 30,
  quantity: 1_000_000,
  /** Current documents, and as many replaced ones listed. */
  documents: 100,
} as const;

type FieldError = { code: "FIELD_INVALID"; field: string };
const invalid = (field: string) =>
  fail<FieldError>({ code: "FIELD_INVALID", field });
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isDate = (value: string) => {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  // Month 13 has no time at all; 30 February reads as a day in March.
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
};

/** Required text, trimmed; null when empty or too long. */
export function requiredText(value: string, limit: number): string | null {
  const text = value.trim();
  return text && text.length <= limit ? text : null;
}

export interface ComplaintInput {
  readonly receivedOn: string;
  /** What the customer said, in their words. */
  readonly words: string;
  readonly quantity?: number | undefined;
  readonly containment?: string | undefined;
  readonly rootCause?: string | undefined;
  readonly correctiveAction?: string | undefined;
  readonly owner?: string | undefined;
  readonly status: ComplaintStatus;
  readonly closedOn?: string | undefined;
}

/**
 * A complaint is contained once the containment is written down, and closed
 * once the cause, the action and the closing date are.
 */
export function validateComplaint(
  input: ComplaintInput,
): Result<ComplaintInput, FieldError> {
  if (!isDate(input.receivedOn)) return invalid("receivedOn");
  const words = requiredText(input.words, RECORD_LIMITS.complaintText);
  if (!words) return invalid("words");
  if (
    input.quantity !== undefined &&
    (!Number.isFinite(input.quantity) ||
      input.quantity < 0 ||
      input.quantity > RECORD_LIMITS.quantity)
  )
    return invalid("quantity");
  const text: Record<string, string> = {};
  for (const field of [
    "containment",
    "rootCause",
    "correctiveAction",
    "owner",
  ] as const) {
    const value = input[field]?.trim();
    if (!value) continue;
    if (
      value.length >
      (field === "owner" ? RECORD_LIMITS.owner : RECORD_LIMITS.complaintText)
    )
      return invalid(field);
    text[field] = value;
  }
  if (input.status !== "OPEN" && !text.containment)
    return invalid("containment");
  if (input.status === "CLOSED") {
    if (!text.rootCause) return invalid("rootCause");
    if (!text.correctiveAction) return invalid("correctiveAction");
    if (
      !input.closedOn ||
      !isDate(input.closedOn) ||
      input.closedOn < input.receivedOn
    )
      return invalid("closedOn");
  }
  return ok({
    receivedOn: input.receivedOn,
    words,
    ...(input.quantity === undefined ? {} : { quantity: input.quantity }),
    ...text,
    status: input.status,
    // A reopened complaint has no closing date.
    ...(input.status === "CLOSED" ? { closedOn: input.closedOn } : {}),
  });
}

/** Who owns a lent container: theirs held here, or ours held at their site. */
export const CONTAINER_OWNERS = ["CUSTOMER", "US"] as const;
export type ContainerOwner = (typeof CONTAINER_OWNERS)[number];

/** Balance after a movement; null when more would leave than are held. */
export function containerBalance(
  balance: number,
  quantity: number,
  direction: "IN" | "OUT",
): number | null {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > RECORD_LIMITS.quantity
  )
    return null;
  const next = direction === "IN" ? balance + quantity : balance - quantity;
  return next < 0 || next > RECORD_LIMITS.quantity ? null : next;
}

/** On-time share is shown only once there is enough history to mean something. */
export const ON_TIME_MIN_DAYS = 90;
export const ON_TIME_MIN_DATED = 20;
export function onTimeShare(input: {
  readonly onTime: number;
  readonly late: number;
  readonly historyDays: number;
}): number | null {
  const dated = input.onTime + input.late;
  return input.historyDays >= ON_TIME_MIN_DAYS && dated >= ON_TIME_MIN_DATED
    ? input.onTime / dated
    : null;
}
