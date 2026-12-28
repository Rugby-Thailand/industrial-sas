/**
 * A database that keeps what one change read, until the change writes it.
 * Every step asks for the same pallets, places and moves: many of them would
 * take more reads than one change may do. All writes of the change to these
 * tables have to go through it.
 */
import type {
  TenantDocumentAccess,
  TenantIndexReader,
  TenantTableName,
} from "../lib/tenantDb";
import { RECORDED } from "./recorder";

/** Tables of which the first rows of an index are kept as well. */
const LISTED: ReadonlySet<TenantTableName> = new Set<TenantTableName>([
  "finishedGoodsMoves",
  "stockCountLines",
]);

/** `also`: more tables of which it keeps the documents. */
export function readOnce(
  db: TenantDocumentAccess,
  ...also: readonly TenantTableName[]
): TenantDocumentAccess {
  const kept = new Map<TenantTableName, Map<string, Promise<unknown>>>();
  const once = <T>(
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
    const drop = () =>
      LISTED.has(table)
        ? kept.delete(table)
        : id && kept.get(table)?.delete(JSON.stringify([id]));
    drop();
    const done = await write();
    drop();
    return done;
  };
  const get: TenantDocumentAccess["get"] = (table, id) =>
    RECORDED.has(table) || also.includes(table)
      ? once(table, [id], () => db.get(table, id))
      : db.get(table, id);
  return {
    get,
    getX: async <Document>(table: TenantTableName, id: string) =>
      ((await get(table, id)) ?? (await db.getX(table, id))) as Document,
    byIndex: ((...asked: Parameters<typeof db.byIndex>) => {
      const reader = db.byIndex(...asked) as TenantIndexReader;
      const [table] = asked;
      if (!LISTED.has(table)) return reader;
      return {
        ...reader,
        first: () => once(table, [...asked, "first"], reader.first),
        take: (...most: Parameters<typeof reader.take>) =>
          once(table, [...asked, ...most], () => reader.take(...most)),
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
