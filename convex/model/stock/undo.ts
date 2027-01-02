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

/**
 * Set by the database or by every write, or only what somebody noted beside
 * it, so they never count as a change.
 */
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
  "scannedAt",
  // Who drives a truck, and until when: it can still not have left.
  "carrier",
  "trackingNumber",
  "expectedAt",
]);

/**
 * A truck without a plan is open while something is on it, and over while
 * nothing is. One with stops waits while nothing is on it. That follows from
 * what is on it, so it is no change of its own.
 */
const asOpen = (fields: Fields): Fields =>
  fields.unplanned && fields.status === "CANCELLED"
    ? { ...fields, status: "LOADING" }
    : fields.stops !== undefined && fields.status === "LOADING"
      ? { ...fields, status: "PLANNED" }
      : fields;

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

/** Only where a pallet stands, or how large it is. */
const SEAT = new Set([
  "placementId",
  "status",
  "storedAt",
  "waitingBuildingId",
  "fetched",
  "widthMm",
  "lengthMm",
  "heightMm",
  "poleAt",
]);
const LEFT = ["retiredAt", "retirementKind", "transferId"];
const GOODS = [...LEFT, "shipmentId", "holdReason", "quantity"];

/** Finished or closed since, they do not wait for goods any more. */
const PAPERS = new Set(["stockShipments", "stockDeliveries"]);

/**
 * The fields that must still be as the change left them. A pallet that left
 * since cannot be changed back at all. Its goods, booking and hold depend on
 * each other, so none of them goes back alone when another one changed. And
 * one that came or went does not go back while it got a place since, nor does
 * a height that was read on the pole. A delivery is no request again once some
 * of it came.
 *
 * `row` is the record now. Its `jobs` are goods too, where it has them: a
 * pallet that no jobs share is watched as it always was.
 */
function watched(table: string, changed: readonly string[], row: Fields) {
  const goods = row.jobs === undefined ? GOODS : [...GOODS, "jobs"];
  const also = PAPERS.has(table)
    ? table === "stockDeliveries" && changed.includes("status")
      ? ["status", "lines"]
      : ["status"]
    : table !== "finishedGoodsPallets"
      ? []
      : changed.every((key) => SEAT.has(key))
        ? changed.includes("poleAt")
          ? [...LEFT, "placementId", "status"]
          : LEFT
        : changed.some((key) => LEFT.includes(key))
          ? [...goods, "placementId", "status"]
          : goods;
  return [...new Set([...changed, ...also])].sort();
}

/** Null: the record is as it was before. */
export function undoRecord(
  table: string,
  id: string,
  was: Fields | null,
  is: Fields,
): UndoRecord | null {
  const before = was && asOpen(was);
  const after = asOpen(is);
  if (!before)
    return {
      table,
      id,
      was: "CREATED",
      before: "[]",
      digest: digestFields(after, counted(after)),
    };
  const differs = (key: string) =>
    canonical(before[key]) !== canonical(after[key]);
  const changed = [...new Set([...counted(before), ...counted(after)])]
    .filter(differs)
    .sort();
  if (!changed.length) return null;
  const old = { ...before };
  // Undoing renews `updatedAt`, the only time a row of older pages has.
  if (
    table === "finishedGoodsPlacements" &&
    before.mode !== "LOCATION_ONLY" &&
    before.status === "STORED" &&
    before.seatedAt === undefined &&
    after.seatedAt === undefined
  ) {
    old.seatedAt = before.updatedAt;
    changed.push("seatedAt");
  }
  return {
    table,
    id,
    was: "CHANGED",
    before: JSON.stringify(pairs(old, changed)),
    digest: digestFields(after, watched(table, changed, after)),
  };
}

/** The names of the fields the change wrote. */
export const fieldsChanged = (record: Pick<UndoRecord, "before">) =>
  (JSON.parse(record.before) as [string][]).map(([key]) => key);

/** Did the change decide where a pallet is, or whether it is here at all? */
export const placesPallet = (record: UndoRecord) =>
  record.was === "CREATED" ||
  fieldsChanged(record).some((key) => SEAT.has(key) || LEFT.includes(key));

/** The fields to write back; `undefined` clears one. */
export function fieldsBefore(record: UndoRecord): Record<string, unknown> {
  const list = JSON.parse(record.before) as [string, unknown?][];
  return Object.fromEntries(list.map(([key, value]) => [key, value]));
}

/** Did nothing touch what this change did? `row` is null when it is gone. */
export function untouchedSince(record: UndoRecord, row: Fields | null) {
  if (!row) return false;
  const now = asOpen(row);
  if (record.was === "CREATED")
    return digestFields(now, counted(now)) === record.digest;
  const keys = watched(record.table, fieldsChanged(record), now);
  return digestFields(now, keys) === record.digest;
}
