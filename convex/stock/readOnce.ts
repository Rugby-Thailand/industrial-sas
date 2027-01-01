/**
 * A database that keeps what one change read, until the change writes it.
 * Every step asks for the same pallets, places and moves: many of them would
 * take more reads than one change may do. All writes of the change to these
 * tables have to go through it.
 */
import { inventoryWriter } from "../lib/inventoryWriter";
import type {
  TenantDocumentAccess,
  TenantIndexReader,
  TenantTableName,
} from "../lib/tenantDb";
import type { TenantWriteOwner } from "../lib/tenantFunctions";
import { RECORDED } from "./recorder";

/** Tables of which the rows of an index are kept as well. */
const LISTED: ReadonlySet<TenantTableName> = new Set<TenantTableName>([
  "finishedGoodsMoves",
  "stockCountLines",
]);

/** `also`: more tables of which it keeps the documents and the rows. */
export function readOnce(
  db: TenantDocumentAccess,
  ...also: readonly TenantTableName[]
): TenantDocumentAccess {
  type Kept = Map<TenantTableName, Map<string, Promise<unknown>>>;
  const documents: Kept = new Map();
  /** One write may change the rows of every index of its table. */
  const lists: Kept = new Map();
  const once = <T>(
    kept: Kept,
    table: TenantTableName,
    key: readonly unknown[],
    read: () => Promise<T>,
  ): Promise<T> => {
    const rows = kept.get(table) ?? new Map<string, Promise<unknown>>();
    kept.set(table, rows);
    const id = JSON.stringify(key);
    const found = (rows.get(id) as Promise<T> | undefined) ?? read();
    rows.set(id, found);
    return found;
  };
  /** Drops what was read before the write, and what is read during it. */
  const writing = async <T>(
    table: TenantTableName,
    id: string | null,
    write: () => Promise<T>,
  ) => {
    const drop = () => {
      lists.delete(table);
      if (id) documents.get(table)?.delete(JSON.stringify([id]));
    };
    drop();
    const done = await write();
    drop();
    return done;
  };
  const get: TenantDocumentAccess["get"] = (table, id) =>
    RECORDED.has(table) || also.includes(table)
      ? once(documents, table, [id], () => db.get(table, id))
      : db.get(table, id);
  return {
    get,
    getX: async <Document>(table: TenantTableName, id: string) =>
      ((await get(table, id)) ?? (await db.getX(table, id))) as Document,
    byIndex: ((...asked: Parameters<typeof db.byIndex>) => {
      const reader = db.byIndex(...asked) as TenantIndexReader;
      const [table] = asked;
      if (!LISTED.has(table) && !also.includes(table)) return reader;
      const kept =
        <Args extends unknown[], T>(
          name: string,
          read: (...args: Args) => Promise<T>,
        ) =>
        (...args: Args) =>
          once(lists, table, [...asked, name, ...args], () => read(...args));
      return {
        ...reader,
        first: kept("first", reader.first),
        unique: kept("unique", reader.unique),
        take: kept("take", reader.take),
        all: kept("all", reader.all),
        upTo: kept("upTo", reader.upTo),
      };
    }) as typeof db.byIndex,
    insert: (table, payload) =>
      writing(table, null, () => db.insert(table, payload)),
    patch: (table, id, fields) =>
      writing(table, id, () => db.patch(table, id, fields)),
    replace: (table, id, document) =>
      writing(table, id, () => db.replace(table, id, document)),
    delete: (table, id) => writing(table, id, () => db.delete(table, id)),
  };
}

/**
 * For a command that does many changes of the stock in one go, such as those
 * of a customer's order. Below everything that follows a write, so that what
 * is kept of a pallet is not read again by each of them.
 */
export const readOnceWriter: TenantWriteOwner = ({ db, ...own }) =>
  inventoryWriter({
    ...own,
    db: readOnce(
      db,
      "finishedGoodsProducts",
      "stockDispatches",
      "stockPackJobs",
      "stockProducts",
      "stockShipmentPallets",
      "stockShipments",
      "storageZones",
      "warehouses",
    ),
  });
