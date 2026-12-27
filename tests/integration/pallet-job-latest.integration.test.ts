/**
 * The latest job of a customer and the warehouses to choose from know jobs on
 * pallets too, whatever opens or closes one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { adjustCustomerProductCount } from "../../convex/customers/activitySummary";
import * as linking from "../../convex/customers/linking";
import * as workspace from "../../convex/customers/workspace";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import { fromLocal } from "../../convex/model/hr/calendar";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { dashboardRows } from "../fixtures/dashboard-world";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type JobId = Id<"stockPackJobs">;
type CustomerId = Id<"customers">;
const go = (day: number) =>
  vi.setSystemTime(
    fromLocal(`2026-12-${String(day).padStart(2, "0")}`, 600, 420),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  go(1);
});
afterEach(() => {
  vi.useRealTimers();
});

let requests = 0;
async function setup() {
  const world = await createStockWorld({
    modules: {
      "../convex/finishedGoods/palletJobHistory.ts": () =>
        import("../../convex/finishedGoods/palletJobHistory"),
    },
  });
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const [alpha, beta] = await world.t.run(async (ctx) => {
    const { customer } = dashboardRows(ctx, world);
    return [
      await customer("A", "Alpha"),
      await customer("B", "Beta"),
    ] satisfies CustomerId[];
  });
  const ask = (fn: unknown, args: object) =>
    call(world, fn, { warehouseId, requestId: `l-${++requests}`, ...args });
  const done = async (fn: unknown, args: object) => {
    const answer = await ask(fn, args);
    expectWritten(answer);
    return expectAllowed(answer);
  };
  const create = async (number: string, customerId = alpha!) =>
    (
      await done(jobs.create, {
        number,
        customerId,
        productId: products.film,
        ordered: 400,
        perPallet: 400,
        deliveryOn: "2026-12-20",
      })
    ).documentId as JobId;
  const change = async (jobId: JobId, set: object) =>
    done(jobs.change, {
      jobId,
      rev: (await world.get(jobId))!.updatedAt,
      ...set,
    });
  const finish = async (jobId: JobId) =>
    done(jobs.finish, { jobId, rev: (await world.get(jobId))!.updatedAt });
  /** All of it leaves; the answer undoes that. */
  const leave = async (jobId: JobId) => {
    const { palletIds } = await done(packing.full, {
      jobId,
      buildingId,
      pieces: 400,
    });
    const shipmentId = expectWritten(
      await ask(loads.put, { buildingId, palletIds }),
    );
    const { historyId } = await done(loads.leave, { shipmentId });
    return () => done(history.undo, { historyId });
  };
  /** The list's latest job and the warehouses to choose from. */
  const seen = async (customerId = alpha!) => {
    const { summaries } = expectAllowed(
      await call(world, linking.listCustomerActivitySummaries, {
        customerIds: [customerId],
      }),
    ) as {
      summaries: {
        latestJob?: { factoryOrder: string; jobScanId?: string };
      }[];
    };
    const { warehouses } = expectAllowed(
      await call(world, workspace.getCustomerWorkspace, { customerId }),
    ) as { warehouses: { warehouseId: string }[] };
    const latest = summaries[0]?.latestJob;
    // Nothing here is the same for both: no job, no warehouse.
    expect(warehouses.map((one) => one.warehouseId)).toEqual(
      latest ? [warehouseId] : [],
    );
    return latest && [latest.factoryOrder, latest.jobScanId !== undefined];
  };
  return {
    world,
    alpha: alpha!,
    beta: beta!,
    done,
    create,
    change,
    finish,
    leave,
    seen,
  };
}

/** The latest job is on pallets. */
const pallets = (number: string) => [number, false];
const ticket = (number: string) => [number, true];

describe("the latest job of a customer", () => {
  it("is the newest open job on pallets when there is no ticket", async () => {
    const { beta, create, change, finish, leave, seen } = await setup();
    expect(await seen()).toBeUndefined();
    const one = await create("FO-1");
    expect(await seen()).toEqual(pallets("FO-1"));
    go(2);
    const two = await create("FO-2");
    expect(await seen()).toEqual(pallets("FO-2"));

    // Its number was wrong, and then it was of somebody else.
    await change(two, { number: "FO-22" });
    expect(await seen()).toEqual(pallets("FO-22"));
    await change(two, { customerId: beta });
    expect(await seen()).toEqual(pallets("FO-1"));
    expect(await seen(beta)).toEqual(pallets("FO-22"));

    // Cancelled, and all of it left: as with a ticket it is not here any more.
    await finish(two);
    expect(await seen(beta)).toBeUndefined();
    const undo = await leave(one);
    expect(await seen()).toBeUndefined();
    await undo();
    expect(await seen()).toEqual(pallets("FO-1"));
  });

  it("is the newer one of a ticket and a job on pallets, and each stays when the other goes", async () => {
    const { world, alpha, done, create, finish, seen } = await setup();
    const { warehouseId } = world;
    const older = await create("FO-1");
    go(2);
    await done(jobScans.saveJobScans, {
      locationText: "Loose",
      items: [
        {
          factoryOrder: "TK-1",
          productBarcodeText: "FILM",
          customer: "Alpha",
          quantity: 10,
          source: "MANUAL",
        },
      ],
    });
    expect(await seen()).toEqual(ticket("TK-1"));
    go(3);
    const newer = await create("FO-3");
    expect(await seen()).toEqual(pallets("FO-3"));
    await finish(newer);
    expect(await seen()).toEqual(ticket("TK-1"));

    const [scan] = await world.rows("finishedGoodsJobScans");
    await done(jobShipments.shipJobScans, {
      ids: [scan!._id],
      expectedVersions: [{ id: scan!._id, version: scan!.version ?? 1 }],
    });
    expect(await seen()).toEqual(pallets("FO-1"));
    // The last linked product goes: the row still has the job.
    for (const step of [1, -1] as const)
      await world.t.run((ctx) =>
        adjustCustomerProductCount(
          createTenantDocumentAccess(
            { orgId: world.orgA, requestId: "count" },
            createMutationTenantStorage(ctx, "count"),
          ),
          warehouseId,
          alpha,
          step,
        ),
      );
    expect(await seen()).toEqual(pallets("FO-1"));
    await finish(older);
    expect(await world.rows("customerWarehouseActivity")).toEqual([]);
  });

  it("is filled in for jobs from before, once, and taken off again", async () => {
    const { world, alpha, beta, seen, create } = await setup();
    const { products, warehouseId } = world;
    const old = (number: string, customerId: CustomerId, more: object = {}) =>
      insertPackJob(world, number, {
        customerId,
        productId: products.film,
        ...more,
      });
    await old("OLD-1", alpha, { createdAt: 5 });
    await old("OLD-2", alpha, { createdAt: 9 });
    await old("OLD-3", alpha, {
      createdAt: 12,
      status: "CLOSED",
      closedBecause: "CANCELLED",
    });
    // More customers than one page of the way back.
    await world.t.run(async (ctx) => {
      const { customer } = dashboardRows(ctx, world);
      const [job] = await ctx.db.query("stockPackJobs").collect();
      const { _id, _creationTime, ...like } = job!;
      for (let i = 0; i < 60; i++)
        await ctx.db.insert("stockPackJobs", {
          ...like,
          number: `M-${i}`,
          customerId: await customer(`M${i}`, `Many ${i}`),
        });
      await ctx.db.insert("customerWarehouseActivity", {
        orgId: world.orgA,
        warehouseId,
        customerId: beta,
        linkedProductCount: 3,
      });
    });
    await old("OLD-4", beta);
    expect(await seen()).toBeUndefined();

    const run = async (which: "fill" | "takeBack", args: object) => {
      await world.t.mutation(internal.finishedGoods.palletJobHistory[which], {
        chain: true,
        ...args,
      });
      await world.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    };
    await run("fill", {});
    expect(await seen()).toEqual(pallets("OLD-2"));
    expect(await seen(beta)).toEqual(pallets("OLD-4"));
    const filled = await world.rows("customerWarehouseActivity");
    expect(filled).toHaveLength(62);
    await run("fill", {});
    expect(await world.rows("customerWarehouseActivity")).toEqual(filled);

    // The days alone: the latest job is no figure of the past.
    await run("takeBack", {});
    expect(await seen()).toEqual(pallets("OLD-2"));
    await run("takeBack", { all: true });
    expect(
      (await world.rows("customerWarehouseActivity")).map(
        ({ customerId, linkedProductCount, latestPalletJob }) => [
          customerId,
          linkedProductCount,
          latestPalletJob,
        ],
      ),
    ).toEqual([[beta, 3, undefined]]);
    // A job that is made after it is there again.
    await create("FO-9");
    expect(await seen()).toEqual(pallets("FO-9"));
  });
});
