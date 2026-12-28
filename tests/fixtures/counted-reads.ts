/** Counts the documents a function reads, table by table. */
import type { ConvexTenantWorld } from "./convex-tenant-world";

export async function countedReads(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
) {
  const reads = new Map<string, number>();
  /** Which documents those were. */
  const ids = new Set<string>();
  const count = (table: string, rows: readonly unknown[]) => {
    reads.set(table, (reads.get(table) ?? 0) + rows.length);
    for (const row of rows) ids.add((row as { _id: string })._id);
  };
  const chain = (table: string, query: object): object =>
    new Proxy(query, {
      get(target, name) {
        const value = Reflect.get(target, name) as unknown;
        if (name === Symbol.asyncIterator)
          return async function* () {
            for await (const row of target as AsyncIterable<unknown>) {
              count(table, [row]);
              yield row;
            }
          };
        if (typeof value !== "function") return value;
        return (...input: unknown[]) => {
          const out = (value as (...all: unknown[]) => unknown).apply(
            target,
            input,
          );
          if (out instanceof Promise)
            return out.then((found: unknown) => {
              const rows = Array.isArray(found)
                ? found
                : ((found as { page?: unknown[] } | null)?.page ??
                  (found ? [found] : []));
              count(table, rows);
              return found;
            });
          return chain(table, out as object);
        };
      },
    });
  const value = await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .run((ctx) => {
      const db = new Proxy(ctx.db, {
        get(target, name) {
          if (name === "query")
            return (table: string) =>
              chain(table, target.query(table as never));
          if (name === "get")
            return async (...input: [string, string?]) => {
              const found = await (
                target.get as (...all: unknown[]) => Promise<unknown>
              )(...input);
              if (found) count(input.length > 1 ? input[0] : "byId", [found]);
              return found;
            };
          const member = Reflect.get(target, name) as unknown;
          return typeof member === "function"
            ? (member.bind(target) as unknown)
            : member;
        },
      });
      return (
        fn as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> }
      )._handler({ ...ctx, db }, args);
    });
  const total = [...reads.values()].reduce((sum, n) => sum + n, 0);
  return { value, reads, total, ids };
}
