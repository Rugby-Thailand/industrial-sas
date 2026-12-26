/** Jobs that are packed on pallets: adding, changing and ending them. */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as jobs from "../../convex/stock/jobs";
import { dashboardRows } from "../fixtures/dashboard-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

/** The organisation's day, which is not UTC's for a part of the night. */
const isoDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

type JobId = Id<"stockPackJobs">;
interface Row {
  readonly id: JobId;
  readonly rev: number;
  readonly number: string;
}

let requests = 0;
async function jobWorld(role?: string) {
  const world = await createStockWorld(role ? { role } : {});
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-001", "Siam Print"),
  );
  const typed = {
    number: "FO69120145",
    customerId,
    productId: world.products.film,
    ordered: 2310,
    perPallet: 1000,
    deliveryOn: isoDay(1),
  };
  const ask = (fn: unknown, args: object, warehouseId = world.warehouseId) =>
    call(world, fn, {
      warehouseId,
      requestId: `request-${++requests}`,
      ...args,
    });
  const create = (more: object = {}) => ask(jobs.create, { ...typed, ...more });
  const row = async (id: string) =>
    (await world.t.run((ctx) =>
      ctx.db.get(id as JobId),
    )) as Doc<"stockPackJobs">;
  /** `change` or `finish` as somebody who sees the job as it is now. */
  const onJob = async (fn: unknown, jobId: string, args: object = {}) =>
    ask(fn, { jobId, rev: (await row(jobId)).updatedAt, ...args });
  const list = async (status: "OPEN" | "CLOSED" = "OPEN", args: object = {}) =>
    expectAllowed(
      await call(world, jobs.list, {
        warehouseId: world.warehouseId,
        status,
        ...args,
      }),
    ) as unknown as {
      readonly items: readonly Row[];
      readonly more: boolean;
      readonly cursor: string | null;
    };
  /** What packing (step 3) will write. */
  const packed = (jobId: string, here: number, left = 0) =>
    world.t.run((ctx) =>
      ctx.db.patch(jobId as JobId, {
        here,
        left,
        lastNo: 1,
        palletsHere: here ? 1 : 0,
        palletsLeft: left ? 1 : 0,
      }),
    );
  const sheet = (factoryOrder: string) =>
    ask(jobScans.saveJobScans, {
      locationText: "Loose",
      items: [
        {
          factoryOrder,
          productBarcodeText: "FILM",
          quantity: 10,
          source: "MANUAL",
        },
      ],
    });
  return { world, typed, ask, create, row, onJob, list, packed, sheet };
}

describe("adding a job", () => {
  it("shows it on its day, with its customer and product", async () => {
    const { create, list, world, typed } = await jobWorld();
    await create({ number: "FO-LATER", deliveryOn: isoDay(3) });
    const id = expectWritten(await create({ number: " FO69120145 " }));
    await create({ number: "FO-LATE", deliveryOn: isoDay(-3) });
    const { items, more, cursor } = await list();
    expect(items.map(({ number }) => number)).toEqual([
      "FO-LATE",
      "FO69120145",
      "FO-LATER",
    ]);
    expect([more, cursor]).toEqual([false, null]);
    expect(items[1]).toMatchObject({
      id,
      customer: { id: typed.customerId, name: "Siam Print" },
      product: { productId: world.products.film },
      ordered: 2310,
      orderedFirst: null,
      perPallet: 1000,
      deliveryOn: isoDay(1),
      status: "OPEN",
      here: 0,
      left: 0,
      palletsHere: 0,
      palletsLeft: 0,
    });
    expect(
      expectAllowed(
        await call(world, jobs.get, {
          warehouseId: world.warehouseId,
          jobId: id,
        }),
      ),
    ).toMatchObject({
      number: "FO69120145",
      addedAt: expect.any(Number),
      addedBy: { id: world.userA },
    });
  });

  it("adds one job for a tap that is sent twice", async () => {
    const { ask, typed, list } = await jobWorld();
    const twice = { ...typed, requestId: "the-same-tap" };
    const first = expectWritten(await ask(jobs.create, twice));
    expect(expectWritten(await ask(jobs.create, twice))).toBe(first);
    expect((await list()).items).toHaveLength(1);
  });

  it("refuses a number that is here, however it is written, and says where", async () => {
    const { create, list, packed, onJob } = await jobWorld();
    const jobId = expectWritten(await create());
    const again = async () =>
      expect(expectAllowed(await create({ number: "fo 6912 0145" }))).toEqual({
        written: false,
        error: {
          code: "JOB_EXISTS",
          field: "number",
          values: { number: "FO69120145", jobId },
        },
      });
    await again();
    // It stays taken after the job is closed.
    await packed(jobId, 0, 2310);
    expectWritten(await onJob(jobs.finish, jobId));
    expect((await list()).items).toEqual([]);
    await again();
  });

  it("refuses a number that has paper sheets here, until they left", async () => {
    const { create, sheet, ask, world } = await jobWorld();
    expectWritten(await sheet("fo69120145"));
    expect(expectAllowed(await create())).toMatchObject({
      written: false,
      error: { code: "JOB_HAS_SHEETS", values: { number: "FO69120145" } },
    });
    const [ticket] = await world.rows("finishedGoodsJobScans");
    expectWritten(
      await ask(jobShipments.shipJobScans, {
        ids: [ticket!._id],
        expectedVersions: [{ id: ticket!._id, version: ticket!.version ?? 1 }],
      }),
    );
    expectWritten(await create());
  });

  it("does not count a sheet that was deleted or is in another warehouse", async () => {
    const { create, sheet, world } = await jobWorld();
    expectWritten(await sheet("FO69120145"));
    const [ticket] = await world.rows("finishedGoodsJobScans");
    await world.t.run((ctx) =>
      ctx.db.patch(ticket!._id, { warehouseId: world.warehouses.bravoA }),
    );
    expectWritten(await create());
  });

  it.each([
    ["no number", { number: "  " }, "JOB_NUMBER_NEEDED", "number"],
    ["a long number", { number: "F".repeat(101) }, "TEXT_TOO_LONG", "number"],
    ["no pieces", { ordered: 0 }, "PIECES_INVALID", "ordered"],
    ["half a piece", { ordered: 10.5 }, "PIECES_INVALID", "ordered"],
    ["none per pallet", { perPallet: 0 }, "PIECES_INVALID", "perPallet"],
    [
      "far too many pallets",
      { ordered: 100_000, perPallet: 1 },
      "JOB_TOO_MANY_PALLETS",
      "perPallet",
    ],
    ["no day", { deliveryOn: "" }, "DATE_INVALID", "deliveryOn"],
    [
      "a Buddhist year",
      { deliveryOn: "2569-12-28" },
      "DATE_INVALID",
      "deliveryOn",
    ],
  ])("refuses %s", async (_, wrong, code, field) => {
    const { create, list } = await jobWorld();
    expect(expectAllowed(await create(wrong))).toMatchObject({
      written: false,
      error: { code, field },
    });
    expect((await list()).items).toEqual([]);
  });

  it("needs a customer and a product that are in use here", async () => {
    const { create, typed, world } = await jobWorld();
    const set = (id: string, change: object) =>
      world.t.run((ctx) => ctx.db.patch(id as Id<"customers">, change));
    await set(typed.customerId, { status: "ARCHIVED" });
    expectRefused(await create(), "JOB_CUSTOMER_NEEDED");
    await set(typed.customerId, { status: "ACTIVE" });
    await set(typed.productId, { status: "DRAFT" });
    expectRefused(await create(), "PRODUCT_NOT_FOUND");
    await set(typed.productId, {
      status: "ACTIVE",
      warehouseId: world.warehouses.bravoA,
    });
    expectRefused(await create(), "PRODUCT_NOT_FOUND");
  });
});

describe("changing a job", () => {
  it("moves the day and keeps the rest", async () => {
    const { create, onJob, row } = await jobWorld();
    const jobId = expectWritten(await create());
    const before = await row(jobId);
    expectWritten(await onJob(jobs.change, jobId, { deliveryOn: isoDay(5) }));
    const after = await row(jobId);
    expect(after).toEqual({
      ...before,
      deliveryOn: isoDay(5),
      updatedAt: after.updatedAt,
    });
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
  });

  it("refuses the second of two people who change one job", async () => {
    const { create, ask, row } = await jobWorld();
    const jobId = expectWritten(await create());
    const rev = (await row(jobId)).updatedAt;
    expectWritten(await ask(jobs.change, { jobId, rev, ordered: 2000 }));
    for (const [fn, args] of [
      [jobs.change, { ordered: 3000 }],
      [jobs.finish, {}],
    ] as const)
      expect(
        expectAllowed(await ask(fn, { jobId, rev, ...args })),
      ).toMatchObject({
        written: false,
        error: { code: "CHANGED_MEANWHILE", values: { pallet: "FO69120145" } },
      });
    expect(await row(jobId)).toMatchObject({ ordered: 2000, status: "OPEN" });
  });

  it("checks a new number like a new job, and frees the old one", async () => {
    const { create, onJob, sheet } = await jobWorld();
    const first = expectWritten(await create());
    const second = expectWritten(await create({ number: "FO-2" }));
    expectWritten(await sheet("FO-PAPER"));
    const rename = (number: string) => onJob(jobs.change, second, { number });
    expectRefused(await rename("fo69120145"), "JOB_EXISTS");
    expectRefused(await rename("FO-PAPER"), "JOB_HAS_SHEETS");
    // Its own number, written in another way.
    expectWritten(await rename("fo-2"));
    expectWritten(await onJob(jobs.change, first, { number: "FO-3" }));
    expectWritten(await rename("FO69120145"));
  });

  it("keeps an archived customer, and refuses another product once packed", async () => {
    const { create, onJob, typed, world, packed } = await jobWorld();
    const jobId = expectWritten(await create());
    await world.t.run((ctx) =>
      ctx.db.patch(typed.customerId, { status: "ARCHIVED" }),
    );
    expectWritten(await onJob(jobs.change, jobId, { ordered: 3000 }));
    const other = { productId: world.products.label };
    expectWritten(await onJob(jobs.change, jobId, other));
    await packed(jobId, 1000);
    expectRefused(await onJob(jobs.change, jobId, typed), "JOB_IS_PACKED");
  });
});

describe("done, no more to make", () => {
  it("cancels a job with nothing packed and frees its number", async () => {
    const { create, onJob, row, list } = await jobWorld();
    const jobId = expectWritten(await create());
    expectWritten(await onJob(jobs.finish, jobId));
    expect(await row(jobId)).toMatchObject({
      status: "CLOSED",
      closedBecause: "CANCELLED",
      ordered: 2310,
      closedAt: expect.any(Number),
    });
    expect((await list()).items).toEqual([]);
    expect((await list("CLOSED")).items).toMatchObject([{ id: jobId }]);
    expectWritten(await create());
    // The number is taken now, so the first job cannot come back with it.
    expectRefused(await onJob(jobs.change, jobId), "JOB_EXISTS");
  });

  it("brings a cancelled job back", async () => {
    const { create, onJob, row } = await jobWorld();
    const jobId = expectWritten(await create());
    const before = await row(jobId);
    expectWritten(await onJob(jobs.finish, jobId));
    expectWritten(await onJob(jobs.change, jobId));
    const { updatedAt } = await row(jobId);
    expect(await row(jobId)).toEqual({ ...before, updatedAt });
  });

  it("closes short: what is packed is the order, and it can be taken back", async () => {
    const { create, onJob, row, packed } = await jobWorld();
    const jobId = expectWritten(await create());
    await packed(jobId, 1000, 1000);
    expectWritten(await onJob(jobs.finish, jobId));
    expect(await row(jobId)).toMatchObject({
      status: "OPEN",
      ordered: 2000,
      orderedFirst: 2310,
    });
    expectWritten(await onJob(jobs.change, jobId, { ordered: 2310 }));
    const back = await row(jobId);
    expect(back.ordered).toBe(2310);
    expect(back).not.toHaveProperty("orderedFirst");
  });

  it("closes at once when all that is packed has left, and opens for more", async () => {
    const { create, onJob, row, packed } = await jobWorld();
    const jobId = expectWritten(await create());
    await packed(jobId, 0, 2000);
    expectWritten(await onJob(jobs.finish, jobId));
    expect(await row(jobId)).toMatchObject({
      status: "CLOSED",
      closedBecause: "ALL_LEFT",
      orderedFirst: 2310,
    });
    expectWritten(await onJob(jobs.change, jobId, { ordered: 2310 }));
    const back = await row(jobId);
    expect(back.status).toBe("OPEN");
    expect(back).not.toHaveProperty("closedAt");
    expect(back).not.toHaveProperty("closedBecause");
  });

  it("lists closed jobs in pages, the newest day first", async () => {
    const { create, onJob, list } = await jobWorld();
    for (const days of [1, 3, 2])
      expectWritten(
        await onJob(
          jobs.finish,
          expectWritten(
            await create({ number: `FO-${days}`, deliveryOn: isoDay(days) }),
          ),
        ),
      );
    const first = await list("CLOSED", { limit: 2 });
    expect(first.items.map(({ number }) => number)).toEqual(["FO-3", "FO-2"]);
    const second = await list("CLOSED", { limit: 2, cursor: first.cursor! });
    expect(second.items.map(({ number }) => number)).toEqual(["FO-1"]);
  });
});

describe("a paper sheet for a job on pallets", () => {
  it("is refused while the job is open and after it closed, not once cancelled", async () => {
    const { create, onJob, packed, sheet } = await jobWorld();
    const jobId = expectWritten(await create());
    expectRefused(await sheet("FO69120145"), "JOB_ON_PALLETS");
    expectRefused(await sheet(" fo69120145"), "JOB_ON_PALLETS");
    await packed(jobId, 0, 2310);
    expectWritten(await onJob(jobs.finish, jobId));
    expectRefused(await sheet("FO69120145"), "JOB_ON_PALLETS");
    const other = expectWritten(await create({ number: "FO-2" }));
    expectWritten(await onJob(jobs.finish, other));
    expectWritten(await sheet("FO-2"));
    expectRefused(await onJob(jobs.change, other), "JOB_HAS_SHEETS");
  });
});

describe("who sees and changes jobs", () => {
  it("finds nothing for a damaged link", async () => {
    const { world } = await jobWorld();
    const { warehouseId } = world;
    expect(
      expectAllowed(
        await call(world, jobs.get, { warehouseId, jobId: "none" }),
      ),
    ).toBeNull();
  });

  it("shows nothing to another warehouse", async () => {
    const { create, ask, world, row, typed } = await jobWorld();
    const jobId = expectWritten(await create());
    const elsewhere = world.warehouses.bravoA;
    await world.t.run(async (ctx) => {
      for (const { _id, orgId } of await ctx.db.query("memberships").collect())
        if (orgId === world.orgA)
          await ctx.db.patch(_id, { scopeMode: "ORG_WIDE" });
    });
    const query = (fn: unknown, args: object) =>
      call(world, fn, { warehouseId: elsewhere, ...args });
    expect(
      expectAllowed(await query(jobs.list, { status: "OPEN" })),
    ).toMatchObject({ items: [] });
    expect(expectAllowed(await query(jobs.get, { jobId }))).toBeNull();
    const at = { jobId, rev: (await row(jobId)).updatedAt };
    for (const fn of [jobs.change, jobs.finish])
      expectRefused(await ask(fn, at, elsewhere), "JOB_NOT_FOUND");
    // The number is only taken in its own warehouse; its product is not there.
    expectRefused(
      await ask(jobs.create, typed, elsewhere),
      "PRODUCT_NOT_FOUND",
    );
  });

  it("shows nothing to another organisation", async () => {
    const { create, world, typed, row, ask } = await jobWorld();
    const jobId = expectWritten(await create());
    const rev = (await row(jobId)).updatedAt;
    const foreign = world.warehouses.alphaB;
    for (const [fn, args] of [
      [jobs.list, { status: "OPEN" }],
      [jobs.get, { jobId }],
      [jobs.create, typed],
      [jobs.change, { jobId, rev, ordered: 1 }],
      [jobs.finish, { jobId, rev }],
    ] as const)
      await expect(ask(fn, args, foreign)).rejects.toThrow("WAREHOUSE_UNKNOWN");
    // The job of another organisation, asked for in this one.
    await world.t.run((ctx) =>
      ctx.db.patch(jobId as JobId, { orgId: world.orgB }),
    );
    expectAllowed(await create());
    expect(
      await call(world, jobs.get, { warehouseId: world.warehouseId, jobId }),
    ).toMatchObject({ value: null });
  });

  it("needs the right to plan work, and nothing more", async () => {
    const { create, onJob, list, world, row } = await jobWorld();
    const jobId = expectWritten(await create());
    const take = (code: string) =>
      world.t.run(async (ctx) => {
        for (const given of await ctx.db.query("rolePermissions").collect())
          if (given.permissionCode === code) await ctx.db.delete(given._id);
      });
    // The customer's name is on the job, whoever may see the customers.
    await take("customers.read");
    expect((await list()).items).toMatchObject([
      { customer: { name: "Siam Print" } },
    ]);
    await take("stock.plan");
    expectDenied(await create({ number: "FO-2" }));
    expectDenied(await onJob(jobs.change, jobId, { ordered: 1 }));
    expectDenied(await onJob(jobs.finish, jobId));
    expect((await list()).items).toHaveLength(1);
    expect(await row(jobId)).toMatchObject({ ordered: 2310, status: "OPEN" });
  });
});
