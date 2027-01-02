/**
 * What is kept on file for a customer beside its profile: notes, documents and
 * returnable packaging. Pure limits and rules; problems are in `problems.ts`.
 */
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

export const RECORD_LIMITS = {
  title: 200,
  revision: 40,
  note: 1_000,
  containerName: 100,
  containers: 30,
  quantity: 1_000_000,
  /** Current documents, and as many replaced ones listed. */
  documents: 100,
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isDate = (value: string) => {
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
