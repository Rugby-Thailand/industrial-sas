/** A change keeps what it read, but never what it wrote since. */
import { describe, expect, it } from "vitest";
import type { TenantDocumentAccess } from "../../convex/lib/tenantDb";
import { readOnce } from "../../convex/stock/readOnce";

function database() {
  const rows = new Map<string, Record<string, unknown>>([
    ["p1", { _id: "p1", quantity: 100 }],
    ["m1", { _id: "m1", palletId: "p1", status: "RESERVED" }],
  ]);
  const reads: string[] = [];
  const row = async (id: string) => {
    reads.push(id);
    return rows.get(id) ?? null;
  };
  const write = async (_: string, id: string, fields: object) =>
    void rows.set(id, { ...rows.get(id), ...fields });
  const db = readOnce({
    get: (_: string, id: string) => row(id),
    getX: async (_: string, id: string) => {
      const found = await row(id);
      if (!found) throw new Error("NOT_FOUND");
      return found;
    },
    byIndex: (_: string, _index: string, [{ value }]: [{ value: string }]) => ({
      first: async () => {
        reads.push(`moves of ${value}`);
        return (
          [...rows.values()].find(
            (one) => one.palletId === value && one.status === "RESERVED",
          ) ?? null
        );
      },
    }),
    insert: async () => "new",
    patch: write,
    replace: write,
    delete: async (_: string, id: string) => void rows.delete(id),
  } as unknown as TenantDocumentAccess);
  return { db, reads };
}
const PALLETS = "finishedGoodsPallets";
const MOVES = "finishedGoodsMoves";

describe("reading once", () => {
  it("reads a record again only after it was written", async () => {
    const { db, reads } = database();
    await Promise.all([db.get(PALLETS, "p1"), db.getX(PALLETS, "p1")]);
    expect(reads).toEqual(["p1"]);
    await db.patch(PALLETS, "p1", { quantity: 40 });
    expect(await db.get(PALLETS, "p1")).toMatchObject({ quantity: 40 });
    expect(reads).toEqual(["p1", "p1"]);
  });

  it("does not keep what is read while it is written", async () => {
    const { db } = database();
    const written = db.patch(PALLETS, "p1", { quantity: 40 });
    await Promise.all([db.get(PALLETS, "p1"), written]);
    expect(await db.get(PALLETS, "p1")).toMatchObject({ quantity: 40 });
  });

  it("finds no move of a pallet once the move is over", async () => {
    const { db, reads } = database();
    const move = () =>
      db
        .byIndex(MOVES, "by_orgId_palletId_status", [
          { field: "palletId", value: "p1" },
        ])
        .first();
    expect(await move()).toMatchObject({ _id: "m1" });
    await move();
    expect(reads).toEqual(["moves of p1"]);
    await db.patch(MOVES, "m1", { status: "COMPLETED" });
    expect(await move()).toBeNull();
  });

  it("still says that a record is not there", async () => {
    const { db } = database();
    expect(await db.get(PALLETS, "gone")).toBeNull();
    await expect(db.getX(PALLETS, "gone")).rejects.toThrow("NOT_FOUND");
  });

  it("reads other tables every time", async () => {
    const { db, reads } = database();
    await db.get("stockHistory", "h1");
    await db.get("stockHistory", "h1");
    expect(reads).toHaveLength(2);
  });
});
