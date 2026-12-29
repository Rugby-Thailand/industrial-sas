/** Which rows a page reads together, and that their order never depends on it. */
import { describe, expect, it } from "vitest";

import type { TenantFunctionContext } from "../../convex/lib/tenantFunctions";
import type { TenantOwnedDocument } from "../../convex/lib/tenantDb";
import { hrScanPage } from "../../convex/hr/pagination";

type Row = TenantOwnedDocument & { readonly _id: string; readonly n: number };
const ROWS = Array.from(
  { length: 60 },
  (_, n) => ({ _id: `row${n}`, orgId: "org", n }) as unknown as Row,
);

/** One lane over `ROWS`, read natively from the position in the cursor. */
const ctx = {
  tenant: { organization: { _id: "org" }, actor: { _id: "user" } },
  tenantDb: {
    get: async (_table: string, id: string) =>
      ROWS.find((row) => row._id === id) ?? null,
    byIndex: () => ({
      page: async ({ limit, cursor }: { limit: number; cursor?: string }) => {
        const start = Number(cursor ?? 0);
        return {
          page: ROWS.slice(start, start + limit),
          isDone: start + limit >= ROWS.length,
          continueCursor: String(start + limit),
        };
      },
    }),
  },
} as unknown as TenantFunctionContext;

/** Reads that take a while, later rows less; `most` were open at once. */
function slowly() {
  let open = 0;
  const seen = { most: 0, asked: [] as number[] };
  return {
    seen,
    read: async (row: Row) => {
      seen.asked.push(row.n);
      seen.most = Math.max(seen.most, (open += 1));
      await new Promise((done) => setTimeout(done, 5 - (row.n % 5)));
      open -= 1;
    },
  };
}

const page = (
  options: Partial<Parameters<typeof hrScanPage<Row, number>>[1]>,
  cursor?: string,
) =>
  hrScanPage<Row, number>(ctx, {
    surface: "test",
    criteria: {},
    pageSize: 20,
    chunk: 50,
    table: "hrEmployees",
    lanes: [{ key: "all", index: "by_orgId_code", equality: [] }],
    match: () => true,
    hydrate: async (row) => row.n,
    ...(cursor === undefined ? {} : { cursor }),
    ...options,
  });

describe("reading a page's rows together", () => {
  it("keeps the order, and asks `keep` only about what `match` let through", async () => {
    const { seen, read } = slowly();
    const options = {
      concurrency: 10,
      match: (row: Row) => row.n % 2 === 0,
      keep: async (row: Row) => {
        await read(row);
        return row.n % 4 === 0;
      },
    };
    const first = await page(options);
    expect(first).toMatchObject({ status: "scanning", page: [] });
    expect(seen.most).toBe(10);
    expect(seen.asked.every((n) => n % 2 === 0)).toBe(true);
    const { scanCursor } = first;
    const rest = await page({ ...options, scanCursor });
    expect(rest).toMatchObject({ status: "ready", isDone: true });
    expect(rest.page).toEqual(Array.from({ length: 15 }, (_, i) => i * 4));
  });

  it("asks `keep` again about a row carried over to the next page", async () => {
    const first = await page({ keep: async () => true });
    expect(first.page).toHaveLength(20);
    const next = await page(
      { keep: async (row) => row.n !== 21 },
      first.continueCursor,
    );
    expect(next.page.slice(0, 3)).toEqual([20, 22, 23]);
  });

  it("prepares a whole chunk before the first row is matched", async () => {
    const { seen, read } = slowly();
    const matched: number[] = [];
    await page({
      prepare: read,
      match: (row) => {
        expect(seen.asked).toHaveLength(50);
        matched.push(row.n);
        return true;
      },
    });
    expect(seen.most).toBe(50);
    expect(matched).toEqual(ROWS.slice(0, 50).map((row) => row.n));
  });
});
