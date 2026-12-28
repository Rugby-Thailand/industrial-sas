/**
 * Remembers every record a stock change writes, as it was and as it became.
 * The history, the report rows and undoing are made from this, so a command
 * cannot forget to say what it did.
 */
import type {
  TenantDocumentAccess,
  TenantOwnedDocument,
  TenantTableName,
} from "../lib/tenantDb";
import type { Fields } from "../model/stock/undo";

/** The tables a change is made of. Counters and derived rows are not. */
export const RECORDED: ReadonlySet<TenantTableName> = new Set<TenantTableName>([
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "finishedGoodsMoves",
  "stockSettings",
  "stockPlaceSettings",
  "stockProducts",
  "stockMinimums",
  "stockLots",
  "stockShipments",
  "stockShipmentPallets",
  "stockDispatches",
  "stockTransfers",
  "stockDeliveries",
  "stockReceipts",
  "stockKeptApart",
  "stockCounts",
  "stockCountLines",
  "stockProblems",
  "dashboardSettings",
  // Only what the floor does for one of them, see `settings.saveCustomer`.
  "customers",
]);

/** What the plan of a truck follows of a job. */
const PLANNED_WITH = ["status", "deliveryOn", "customerId"] as const;

export interface RecordedChange<T = Fields> {
  readonly table: TenantTableName;
  readonly id: string;
  /** Null: this change created it. */
  readonly before: T | null;
  readonly after: T;
}

export function recordWrites(db: TenantDocumentAccess) {
  const seen = new Map<
    string,
    { table: TenantTableName; before: Fields | null; after: Fields }
  >();
  const jobIds = new Set<string>();
  let wrote = false;
  const known = async (table: TenantTableName, id: string) => {
    const entry = seen.get(id);
    if (entry) return entry;
    const before = (await db.getX<TenantOwnedDocument>(
      table,
      id,
    )) as unknown as Fields;
    const fresh = { table, before, after: before };
    seen.set(id, fresh);
    return fresh;
  };
  const recorded: TenantDocumentAccess = {
    ...db,
    insert: async (table, payload) => {
      wrote = true;
      const id = await db.insert(table, payload);
      if (RECORDED.has(table))
        seen.set(id, { table, before: null, after: { ...payload, _id: id } });
      return id;
    },
    patch: async (table, id, fields) => {
      wrote = true;
      if (table === "stockPackJobs" && PLANNED_WITH.some((f) => f in fields))
        jobIds.add(id);
      const entry = RECORDED.has(table) ? await known(table, id) : null;
      await db.patch(table, id, fields);
      if (entry) entry.after = { ...entry.after, ...fields };
    },
    replace: async (table, id, fields) => {
      wrote = true;
      const entry = RECORDED.has(table) ? await known(table, id) : null;
      await db.replace(table, id, fields);
      if (entry) entry.after = { ...fields, _id: id };
    },
    delete: async (table, id) => {
      // An earlier change that is undone later still has to find its records,
      // so stock records are ended (`active`, a status), never removed.
      if (RECORDED.has(table))
        throw new Error(`Stock commands must not delete from ${table}`);
      wrote = true;
      await db.delete(table, id);
    },
  };
  return {
    db: recorded,
    /** Was anything written, in whatever table? */
    wrote: () => wrote,
    /** Jobs whose day, customer or status was written. */
    jobIds: (): ReadonlySet<string> => jobIds,
    changes: (): RecordedChange[] =>
      [...seen].map(([id, entry]) => ({ id, ...entry })),
  };
}

/** The changes of one table, typed as its documents. */
export const changesOf = <T>(
  changes: readonly RecordedChange[],
  table: TenantTableName,
) =>
  changes.filter((change) => change.table === table) as unknown as readonly {
    readonly id: string;
    readonly before: T | null;
    readonly after: T;
  }[];
