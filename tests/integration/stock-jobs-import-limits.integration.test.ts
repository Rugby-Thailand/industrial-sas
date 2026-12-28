/** A large import beside many open jobs, with the limits of the real database. */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import {
  JOB_ROWS_A_PART,
  MAX_ROWS_A_CALL,
  type JobRow,
} from "../../convex/model/stock/jobRows";
import { numberKey } from "../../convex/model/stock/packJobs";
import * as imports from "../../convex/stock/jobsImport";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { dashboardRows } from "../fixtures/dashboard-world";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
} from "../fixtures/stock-world";

vi.mock("../fixtures/convex-tenant-world", async (original) => {
  const fixture = await original<typeof tenantWorld>();
  return {
    ...fixture,
    createConvexTenantWorld: () =>
      fixture.createConvexTenantWorld({}, { transactionLimits: true }),
  };
});

const isoDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

it(
  "imports 500 jobs twice in parts beside 2,000 open ones, and takes them back",
  { timeout: 120_000 },
  async () => {
    const world = await createStockWorld();
    const { orgA: orgId, userA } = world;
    const warehouseId = world.warehouseId;
    const customerId = await world.t.run((ctx) =>
      dashboardRows(ctx, world).customer("C-001", "Siam Print"),
    );
    const stamps = {
      createdAt: 1,
      createdByUserId: userA,
      updatedAt: 1,
      updatedByUserId: userA,
    };
    for (let from = 0; from < 2_000; from += 500)
      await world.t.run(async (ctx) => {
        for (let i = from; i < from + 500; i++)
          await ctx.db.insert("stockPackJobs", {
            orgId,
            warehouseId,
            number: `OLD-${i}`,
            numberKey: numberKey(`OLD-${i}`),
            customerId,
            productId: world.products.film,
            ordered: 100,
            perPallet: 100,
            deliveryOn: isoDay(1),
            source: "MANUAL",
            status: "OPEN",
            lastNo: 0,
            here: 0,
            left: 0,
            palletsHere: 0,
            palletsLeft: 0,
            ...stamps,
          });
      });
    const rows = (day: number): JobRow[] =>
      Array.from({ length: 500 }, (_, i) => ({
        ref: i + 2,
        number: `FO-${i}`,
        customer: "Siam Print",
        // By name, by SKU and not known at all.
        product: ["Film roll", "LABEL", `Carton ${i}`][i % 3]!,
        ordered: 500,
        perPallet: 100,
        deliveryOn: isoDay(day),
      }));
    let requests = 0;
    const ask = async (fn: unknown, args: object) => {
      const answer = expectAllowed(
        await call(world, fn, {
          warehouseId,
          requestId: `r-${++requests}`,
          ...args,
        }),
      );
      expect(answer).toMatchObject({ written: true });
      return answer as unknown as { documentId: string; left?: number };
    };
    const sendAll = async (all: JobRow[], size: number) => {
      let importId: string | undefined;
      for (let at = 0; at < all.length; at += size)
        importId = (
          await ask(imports.run, {
            rows: all.slice(at, at + size),
            ...(importId ? { importId } : {}),
          })
        ).documentId;
      return importId as Id<"stockJobImports">;
    };
    const record = (id: Id<"stockJobImports">) =>
      world.t.run((ctx) => ctx.db.get(id));
    const count = async () => (await world.rows("stockPackJobs")).length;

    const first = await sendAll(rows(2), JOB_ROWS_A_PART);
    expect(await record(first)).toMatchObject({ added: 500, skippedCount: 0 });
    const checked = expectAllowed(
      await call(world, imports.check, {
        warehouseId,
        rows: rows(3).slice(0, MAX_ROWS_A_CALL),
      }),
    ) as unknown as { items: unknown[] };
    expect(checked.items).toHaveLength(MAX_ROWS_A_CALL);
    // The largest part a sender may send.
    const second = await sendAll(rows(3), MAX_ROWS_A_CALL);
    expect(await record(second)).toMatchObject({ changed: 500, added: 0 });
    expect(await count()).toBe(2_500);

    const takeBack = async (importId: Id<"stockJobImports">) => {
      let left = 1;
      while (left > 0) left = (await ask(imports.takeBack, { importId })).left!;
    };
    await takeBack(second);
    await takeBack(first);
    const open = (await world.rows("stockPackJobs")).filter(
      ({ status }) => status === "OPEN",
    );
    expect(open).toHaveLength(2_000);
  },
);
