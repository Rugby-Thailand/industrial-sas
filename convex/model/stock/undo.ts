/**
 * What undoing a change needs: the fields it changed as they were, and a
 * digest of how it left them. A record can go back while those fields are
 * still as the change left them, whatever else happened to the record since.
 */
export type Fields = Readonly<Record<string, unknown>>;

export interface UndoRecord {
  readonly table: string;
  readonly id: string;
  readonly was: "CREATED" | "CHANGED";
  /** JSON of `[field]` (it had no value) or `[field, value]`. */
  readonly before: string;
  readonly digest: string;
}

/** Set by the database or by every write, so they never count as a change. */
const STAMPS = new Set([
  "_id",
  "_creationTime",
  "orgId",
  "updatedAt",
  "updatedByUserId",
  "statusChangedAt",
  "verifiedAt",
  "verifiedByUserId",
  "verificationMethod",
  "loadedAt",
  "loadedByUserId",
]);

/** The same text for the same value, whatever the order of its keys. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "";
}

/** 53 bits, for noticing a change; it is not a safeguard against people. */
function digestOf(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const pairs = (fields: Fields, keys: readonly string[]) =>
  keys.map((key) => (fields[key] === undefined ? [key] : [key, fields[key]]));
const digestFields = (fields: Fields, keys: readonly string[]) =>
  digestOf(canonical(pairs(fields, keys)));
const counted = (fields: Fields) =>
  Object.keys(fields)
    .filter((key) => !STAMPS.has(key) && fields[key] !== undefined)
    .sort();

/** Null: the record is as it was before. */
export function undoRecord(
  table: string,
  id: string,
  before: Fields | null,
  after: Fields,
): UndoRecord | null {
  if (!before)
    return {
      table,
      id,
      was: "CREATED",
      before: "[]",
      digest: digestFields(after, counted(after)),
    };
  const changed = [...new Set([...counted(before), ...counted(after)])]
    .filter((key) => canonical(before[key]) !== canonical(after[key]))
    .sort();
  if (!changed.length) return null;
  return {
    table,
    id,
    was: "CHANGED",
    before: JSON.stringify(pairs(before, changed)),
    digest: digestFields(after, changed),
  };
}

/** The fields to write back; `undefined` clears one. */
export function fieldsBefore(record: UndoRecord): Record<string, unknown> {
  const list = JSON.parse(record.before) as [string, unknown?][];
  return Object.fromEntries(list.map(([key, value]) => [key, value]));
}

/** Did nothing touch what this change did? `now` is null when it is gone. */
export function untouchedSince(record: UndoRecord, now: Fields | null) {
  if (!now) return false;
  if (record.was === "CREATED")
    return digestFields(now, counted(now)) === record.digest;
  const keys = (JSON.parse(record.before) as [string][]).map(([key]) => key);
  return digestFields(now, keys) === record.digest;
}
