/** Jobs from another system: added, updated, never doubled, and taken back. */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import type { JobRow } from "../../convex/model/stock/jobRows";
import { normalizeCustomerName } from "../../convex/model/customers/customers";
import { customerPartKey } from "../../convex/model/customers/partNumbers";
import * as jobs from "../../convex/stock/jobs";
import * as imports from "../../convex/stock/jobsImport";
import { dashboardRows } from "../fixtures/dashboard-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { planWorld } from "../fixtures/plan-world";
import { sharedWorld } from "../fixtures/shared-world";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type StockWorld,
} from "../fixtures/stock-world";

const isoDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

interface Item {
  readonly number: string;
  readonly kind: "NEW" | "CHANGED" | "SAME" | "SKIP";
  readonly waits?: boolean;
  readonly problem?: { readonly code: string };
  readonly changes?: readonly { readonly field: string }[];
  readonly kept?: readonly { readonly field: string }[];
}

let requests = 0;
async function importWorld() {
  const world = await createStockWorld();
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-001", "Siam Print"),
  );
  const ask = (fn: unknown, args: object, warehouseId = world.warehouseId) =>
    call(world, fn, {
      warehouseId,
      requestId: `request-${++requests}`,
      ...args,
    });
  const row = (number: string, more: Partial<JobRow> = {}): JobRow => ({
    ref: 2,
    number,
    customer: "Siam Print",
    product: "Film roll",
    ordered: 500,
    perPallet: 100,
    deliveryOn: isoDay(2),
    ...more,
  });
  const send = async (rows: readonly JobRow[], importId?: string) =>
    expectWritten(
      await ask(imports.run, { rows, ...(importId ? { importId } : {}) }),
    ) as string;
  const check = async (rows: readonly JobRow[]) =>
    (
      expectAllowed(
        await call(world, imports.check, {
          warehouseId: world.warehouseId,
          rows,
        }),
      ) as unknown as { items: Item[] }
    ).items;
  const all = async () =>
    (await world.rows("stockPackJobs")) as Doc<"stockPackJobs">[];
  const job = async (number: string) =>
    (await all()).find((one) => one.number === number)!;
  const record = async (id: string) =>
    (await world.t.run((ctx) =>
      ctx.db.get(id as Id<"stockJobImports">),
    )) as Doc<"stockJobImports">;
  const change = async (number: string, set: object) => {
    const one = await job(number);
    expectWritten(
      await ask(jobs.change, { jobId: one._id, rev: one.updatedAt, ...set }),
    );
  };
  const pack = async (number: string, lastNo = 1) => {
    const one = await job(number);
    await world.t.run((ctx) =>
      ctx.db.patch(one._id, { lastNo, here: 100, palletsHere: 1 }),
    );
  };
  const back = async (importId: string, others?: boolean) =>
    ask(imports.takeBack, { importId, ...(others ? { others } : {}) });
  const listed = async (status: "OPEN" | "CLOSED" = "OPEN") =>
    (
      expectAllowed(
        await call(world, jobs.list, {
          warehouseId: world.warehouseId,
          status,
        }),
      ) as unknown as {
        items: {
          number: string;
          differs: { field: string; value: unknown; label: string | null }[];
        }[];
      }
    ).items;
  return {
    world,
    customerId,
    ask,
    row,
    send,
    check,
    all,
    job,
    record,
    change,
    pack,
    back,
    listed,
  };
}

describe("the same jobs twice", () => {
  it("adds each once, and the second time changes nothing", async () => {
    const { send, row, all, record, check } = await importWorld();
    const rows = [row("FO-1"), row("FO-2")];
    expect((await check(rows)).map(({ kind }) => kind)).toEqual(["NEW", "NEW"]);
    const first = await send(rows);
    expect(await record(first)).toMatchObject({ added: 2, changed: 0 });
    const before = await all();
    expect((await check(rows)).map(({ kind }) => kind)).toEqual([
      "SAME",
      "SAME",
    ]);
    const second = await send([row("fo -1"), row("FO-2")]);
    expect(await record(second)).toMatchObject({ added: 0, same: 2 });
    const after = await all();
    expect(after).toHaveLength(2);
    expect(after.map(({ number, updatedAt }) => [number, updatedAt])).toEqual(
      before.map(({ number, updatedAt }) => [number, updatedAt]),
    );
    expect(after[0]).toMatchObject({ source: "IMPORT", status: "OPEN" });
  });

  it("changes nothing when a part is sent again", async () => {
    const { ask, row, all, record } = await importWorld();
    const part = { rows: [row("FO-1")], requestId: "part-1" };
    const id = expectWritten(await ask(imports.run, part)) as string;
    expect(expectWritten(await ask(imports.run, part))).toBe(id);
    expect(await all()).toHaveLength(1);
    expect(await record(id)).toMatchObject({ added: 1, same: 0 });
  });

  it("goes on in the same import, part by part", async () => {
    const { send, row, record } = await importWorld();
    const id = await send([row("FO-1")]);
    expect(await send([row("FO-2")], id)).toBe(id);
    expect(await record(id)).toMatchObject({ added: 2 });
  });

  it("takes a number that stands twice once, or not at all", async () => {
    const { send, row, all, record } = await importWorld();
    const id = await send([
      row("FO-1"),
      row("FO 1".replace(" ", "-"), { ref: 3 }),
      row("FO-2", { ref: 4 }),
      row("fo-2", { ref: 5, ordered: 900 }),
    ]);
    expect((await all()).map(({ number }) => number)).toEqual(["FO-1"]);
    expect(await record(id)).toMatchObject({
      added: 1,
      same: 1,
      skippedCount: 2,
      skipped: [
        { ref: 4, code: "IMPORT_TWICE" },
        { ref: 5, code: "IMPORT_TWICE" },
      ],
    });
    // The other words come in a later part.
    await send([row("FO-1", { ordered: 900, ref: 9 })], id);
    expect((await all())[0]).toMatchObject({ ordered: 500 });
    expect((await record(id)).skipped.at(-1)).toMatchObject({
      code: "IMPORT_TWICE",
    });
  });

  it("updates a job that was typed by hand instead of adding it", async () => {
    const { ask, send, row, all, customerId, world, listed } =
      await importWorld();
    expectWritten(
      await ask(jobs.create, {
        number: "FO 69120145",
        customerId,
        productId: world.products.film,
        ordered: 500,
        perPallet: 100,
        deliveryOn: isoDay(1),
      }),
    );
    await send([row("FO69120145")]);
    const [one, ...others] = await all();
    expect(others).toEqual([]);
    // What a person typed stays; the other day is shown.
    expect(one).toMatchObject({ number: "FO 69120145", deliveryOn: isoDay(1) });
    expect((await listed())[0]!.differs).toEqual([
      { field: "deliveryOn", value: isoDay(2), label: null },
    ]);
  });
});

describe("a changed day", () => {
  it("moves the job that nobody touched", async () => {
    const { send, row, job, check } = await importWorld();
    await send([row("FO-1")]);
    const next = [row("FO-1", { deliveryOn: isoDay(5) })];
    expect((await check(next))[0]).toMatchObject({
      kind: "CHANGED",
      changes: [{ field: "deliveryOn" }],
    });
    await send(next);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(5) });
  });

  it("keeps what was changed by hand, and one tap takes the value back", async () => {
    const { send, row, job, change, listed, check } = await importWorld();
    await send([row("FO-1")]);
    await change("FO-1", { deliveryOn: isoDay(9) });
    const next = [row("FO-1", { deliveryOn: isoDay(5), ordered: 700 })];
    expect((await check(next))[0]).toMatchObject({
      changes: [{ field: "ordered" }],
      kept: [{ field: "deliveryOn" }],
    });
    await send(next);
    expect(await job("FO-1")).toMatchObject({
      deliveryOn: isoDay(9),
      ordered: 700,
    });
    // Still kept when the same comes again.
    await send(next);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(9) });
    const { differs } = (await listed())[0]!;
    expect(differs).toMatchObject([{ value: isoDay(5) }]);
    await change("FO-1", { deliveryOn: differs[0]!.value });
    expect((await listed())[0]!.differs).toEqual([]);
    // From then on it follows again.
    await send([row("FO-1", { deliveryOn: isoDay(6), ordered: 700 })]);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(6) });
  });

  it("leaves a cell that is empty as the job has it", async () => {
    const { send, job } = await importWorld();
    await send([
      {
        ref: 2,
        number: "FO-1",
        customer: "Siam Print",
        product: "FILM",
        ordered: 500,
        perPallet: 100,
        deliveryOn: isoDay(2),
      },
    ]);
    await send([{ ref: 2, number: "FO-1", deliveryOn: isoDay(4) }]);
    expect(await job("FO-1")).toMatchObject({
      ordered: 500,
      deliveryOn: isoDay(4),
    });
  });

  it("does not bring back a job that was cancelled here", async () => {
    const { send, row, job, ask, all, record } = await importWorld();
    await send([row("FO-1")]);
    const one = await job("FO-1");
    expectWritten(
      await ask(jobs.finish, { jobId: one._id, rev: one.updatedAt }),
    );
    const id = await send([row("FO-1", { deliveryOn: isoDay(4) })]);
    expect(await all()).toHaveLength(1);
    expect(await record(id)).toMatchObject({
      added: 0,
      skipped: [{ code: "IMPORT_CANCELLED" }],
    });
  });

  it("knows a job again that was renumbered by hand", async () => {
    const { send, row, all, change, listed } = await importWorld();
    await send([row("FO-1")]);
    await change("FO-1", { number: "FO-1A" });
    await send([row("FO-1", { deliveryOn: isoDay(4) })]);
    expect((await all()).map(({ number }) => number)).toEqual(["FO-1A"]);
    expect((await listed())[0]!.differs).toMatchObject([
      { field: "number", value: "FO-1" },
    ]);
  });

  it("changes a packed job only as the office may", async () => {
    const { send, row, job, pack, world } = await importWorld();
    await send([row("FO-1")]);
    await pack("FO-1");
    await send([row("FO-1", { product: "Label roll", deliveryOn: isoDay(4) })]);
    expect(await job("FO-1")).toMatchObject({
      productId: world.products.film,
      deliveryOn: isoDay(4),
    });
  });

  it("opens a job again that left, when more is ordered", async () => {
    const { send, row, job, world } = await importWorld();
    await send([row("FO-1")]);
    const one = await job("FO-1");
    await world.t.run((ctx) =>
      ctx.db.patch(one._id, {
        lastNo: 5,
        left: 500,
        palletsLeft: 5,
        status: "CLOSED",
        closedBecause: "ALL_LEFT",
        closedAt: Date.now(),
      }),
    );
    await send([row("FO-1", { ordered: 800 })]);
    expect(await job("FO-1")).toMatchObject({ status: "OPEN", ordered: 800 });
  });
});

describe("what waits for a person", () => {
  it("saves an unknown product as a job that waits, and fills it later", async () => {
    const { send, row, job, world, check } = await importWorld();
    const rows = [row("FO-1", { product: "Blue carton" })];
    expect((await check(rows))[0]).toMatchObject({ kind: "NEW", waits: true });
    await send(rows);
    expect(await job("FO-1")).toMatchObject({ productText: "Blue carton" });
    expect((await job("FO-1")).productId).toBeUndefined();
    await send([row("FO-1", { product: "Film roll" })]);
    expect(await job("FO-1")).toMatchObject({
      productId: world.products.film,
    });
  });

  it.each([
    ["an unknown customer", { customer: "Nobody" }, "IMPORT_CUSTOMER_UNKNOWN"],
    ["no customer", { customer: undefined }, "IMPORT_MISSING"],
    ["no product", { product: undefined }, "IMPORT_MISSING"],
    ["no pieces", { ordered: undefined }, "IMPORT_MISSING"],
    ["no day", { deliveryOn: undefined }, "IMPORT_MISSING"],
    ["half a piece", { ordered: 10.5 }, "PIECES_INVALID"],
    ["a day long ago", { deliveryOn: "2001-01-01" }, "DATE_INVALID"],
    ["no number", { number: " " }, "JOB_NUMBER_NEEDED"],
    ["a long number", { number: "F".repeat(101) }, "TEXT_TOO_LONG"],
  ])("lists %s", async (_, wrong, code) => {
    const { send, row, all, record } = await importWorld();
    const id = await send([row("FO-1", wrong as Partial<JobRow>)]);
    expect(await all()).toEqual([]);
    expect(await record(id)).toMatchObject({
      added: 0,
      skippedCount: 1,
      skipped: [{ code }],
    });
  });

  it("does not choose between two customers, or an archived one", async () => {
    const { send, row, all, record, world } = await importWorld();
    await world.t.run(async (ctx) => {
      const rows = dashboardRows(ctx, world);
      await rows.customer("C-002", "Siam Print");
      await rows.customer("C-003", "Old Co", { status: "ARCHIVED" });
    });
    const id = await send([row("FO-1"), row("FO-2", { customer: "Old Co" })]);
    expect(await all()).toEqual([]);
    expect((await record(id)).skipped).toMatchObject([
      { code: "IMPORT_CUSTOMER_TWO", values: { name: "Siam Print" } },
      { code: "IMPORT_CUSTOMER_ARCHIVED", values: { name: "Old Co" } },
    ]);
  });

  it("keeps the customer of a job whose name is spelled otherwise, and says so", async () => {
    const { send, row, job, record, customerId } = await importWorld();
    await send([row("FO-1")]);
    const id = await send([
      row("FO-1", { customer: "Siam Prnt", deliveryOn: isoDay(4) }),
    ]);
    expect(await job("FO-1")).toMatchObject({
      customerId,
      deliveryOn: isoDay(4),
    });
    expect(await record(id)).toMatchObject({
      changed: 1,
      skippedCount: 1,
      rows: 1,
      skipped: [{ code: "IMPORT_CUSTOMER_UNKNOWN_KEPT" }],
    });
  });

  it("says that it does not know the product of a job that has one", async () => {
    const { send, row, job, record, change, check, world } =
      await importWorld();
    await send([row("FO-1"), row("FO-2", { product: "Blue carton" })]);
    const next = [row("FO-1", { product: "Blue carton" })];
    const said = {
      code: "IMPORT_PRODUCT_UNKNOWN_KEPT",
      values: { name: "Blue carton" },
    };
    expect((await check(next))[0]).toMatchObject({
      kind: "SAME",
      problem: said,
    });
    const id = await send(next);
    expect(await job("FO-1")).toMatchObject({ productId: world.products.film });
    expect(await record(id)).toMatchObject({ same: 1, skipped: [said] });
    // Until somebody chose a product for that name.
    expect((await check(next))[0]).toMatchObject({ problem: said });
    await change("FO-2", { productId: world.products.film });
    const [chosen] = await check([row("FO-2", { product: "Blue carton" })]);
    expect(chosen!.problem).toBeUndefined();
  });

  it("knows a part number behind old products with the same one", async () => {
    const { send, row, job, world, customerId } = await importWorld();
    const part = { customerId, customerPartKey: customerPartKey("PART-99")! };
    const { film } = world.products;
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...product } = (await ctx.db.get(film))!;
      await ctx.db.delete(_id);
      for (const sku of ["OLD-1", "OLD-2"])
        await ctx.db.insert("finishedGoodsProducts", {
          ...{ ...product, ...part, sku, status: "ARCHIVED" as const },
        });
      await ctx.db.insert("finishedGoodsProducts", { ...product, ...part });
    });
    await send([row("FO-1", { product: undefined, productCode: "PART-99" })]);
    const { productId } = await job("FO-1");
    expect(await world.get(productId!)).toMatchObject({ sku: "FILM" });
  });

  it("uses the usual pieces of the product when none are given", async () => {
    const { send, row, job } = await importWorld();
    await send([row("FO-1", { perPallet: undefined })]);
    expect(await job("FO-1")).toMatchObject({ perPallet: 100 });
  });

  it("does not make a job for a number whose paper sheet is in stock", async () => {
    const { send, row, all, record, ask } = await importWorld();
    expectWritten(
      await ask(jobScans.saveJobScans, {
        locationText: "Loose",
        items: [
          {
            factoryOrder: "fo 1",
            productBarcodeText: "FILM",
            quantity: 10,
            source: "MANUAL",
          },
        ],
      }),
    );
    const id = await send([row("FO1")]);
    expect(await all()).toEqual([]);
    expect(await record(id)).toMatchObject({
      skipped: [{ code: "JOB_HAS_SHEETS" }],
    });
  });
});

describe("taking an import back", () => {
  it("removes the new jobs and gives the others what they had", async () => {
    const { send, row, job, back, record, listed, ask, check } =
      await importWorld();
    await send([row("FO-1")]);
    const id = await send([
      row("FO-1", { deliveryOn: isoDay(5) }),
      row("FO-2"),
    ]);
    const answer = expectAllowed(await back(id));
    expect(answer).toMatchObject({ written: true, left: 0 });
    expect((await listed()).map(({ number }) => number)).toEqual(["FO-1"]);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(2) });
    expect((await listed())[0]!.differs).toEqual([]);
    // Its new job is cancelled, and the number is free for the next file.
    expect(await job("FO-2")).toMatchObject({ closedBecause: "CANCELLED" });
    expect((await check([row("FO-2")]))[0]).toMatchObject({ kind: "NEW" });
    expect(await record(id)).toMatchObject({
      takenBackAt: expect.any(Number),
      kept: 0,
    });
    // And it follows the next one as before.
    await send([row("FO-1", { deliveryOn: isoDay(7) })]);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(7) });
    // Nothing more goes into an import that was taken back.
    expectRefused(
      await ask(imports.run, { rows: [row("FO-9")], importId: id }),
      "IMPORT_TAKEN_BACK",
    );
  });

  it("asks first when pallets were packed since, and leaves those", async () => {
    const { send, row, all, pack, back, ask, listed } = await importWorld();
    const id = await send([row("FO-1"), row("FO-2")]);
    await pack("FO-1");
    const plan = expectAllowed(
      await ask(imports.takeBackPlan, { importId: id }),
    );
    expect(plan).toEqual({ removes: 1, restores: 0, stay: ["FO-1"] });
    expectRefused(await back(id), "IMPORT_STAY");
    expect(await all()).toHaveLength(2);
    expectWritten(await back(id, true));
    expect((await listed()).map(({ number }) => number)).toEqual(["FO-1"]);
  });

  it("takes a packed job's new day back when nothing was packed since", async () => {
    const { send, row, job, pack, back } = await importWorld();
    await send([row("FO-1")]);
    await pack("FO-1");
    const id = await send([row("FO-1", { deliveryOn: isoDay(5) })]);
    expectWritten(await back(id));
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(2) });
  });

  it("keeps what a person changed after the import", async () => {
    const { send, row, job, change, back } = await importWorld();
    await send([row("FO-1")]);
    const id = await send([
      row("FO-1", { deliveryOn: isoDay(5), ordered: 900 }),
    ]);
    await change("FO-1", { deliveryOn: isoDay(8) });
    expectWritten(await back(id));
    expect(await job("FO-1")).toMatchObject({
      deliveryOn: isoDay(8),
      ordered: 500,
    });
  });
});

describe("imports that follow each other", () => {
  it("can take back the last one that said something new", async () => {
    const { send, row, job, back, listed } = await importWorld();
    await send([row("FO-1")]);
    const later = [row("FO-1", { deliveryOn: isoDay(5) })];
    const id = await send(later);
    // The same file again, and with its number written otherwise.
    await send(later);
    await send([{ ...later[0]!, number: "fo 1".replace(" ", "-") }]);
    expectWritten(await back(id));
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(2) });
    expect((await listed())[0]!.differs).toEqual([]);
    await send([row("FO-1", { deliveryOn: isoDay(8) })]);
    expect(await job("FO-1")).toMatchObject({ deliveryOn: isoDay(8) });
  });

  it("leaves a job alone that a later one changed, until that is taken back", async () => {
    const { ask, send, row, job, back, record, listed } = await importWorld();
    const first = await send([row("FO-1"), row("FO-2")]);
    const second = await send([row("FO-1", { deliveryOn: isoDay(5) })]);
    const third = await send([
      row("FO-1", { deliveryOn: isoDay(5), ordered: 700 }),
    ]);
    const stay = { removes: 0, restores: 0, stay: ["FO-1"] };
    const plan = async (importId: string) =>
      expectAllowed(await ask(imports.takeBackPlan, { importId }));
    expect(await plan(second)).toEqual(stay);
    expect(await plan(first)).toEqual({ ...stay, removes: 1 });
    expectRefused(await back(second), "IMPORT_STAY");
    expectWritten(await back(third));
    expect(await job("FO-1")).toMatchObject({
      ...{ ordered: 500, deliveryOn: isoDay(5) },
      imported: { ordered: 500, deliveryOn: isoDay(5), importId: second },
    });
    expectWritten(await back(second));
    expect((await listed()).flatMap(({ differs }) => differs)).toEqual([]);
    expectWritten(await back(first));
    expect(await record(first)).toMatchObject({ kept: 0 });
    expect(await listed()).toEqual([]);
  });

  it("says how many had to stay", async () => {
    const { send, row, back, record, world } = await importWorld();
    const first = await send([row("FO-1"), row("FO-2")]);
    await send([row("FO-1", { deliveryOn: isoDay(5) })]);
    expectWritten(await back(first, true));
    expect(await record(first)).toMatchObject({ kept: 1 });
    expect(
      expectAllowed(
        await call(world, imports.recent, {
          ...{ warehouseId: world.warehouseId, importId: first },
        }),
      ),
    ).toMatchObject([{ id: first, kept: 1, unfinished: false }]);
  });

  it("changes a job once in an import, by whatever number it is meant", async () => {
    const { send, row, change, record, world, back, check } =
      await importWorld();
    const id = await send([row("FO-1")]);
    await send([row("fo -1")], id);
    expect(await record(id)).toMatchObject({ added: 1, same: 1 });
    await change("FO-1", { number: "FO-1A" });
    // It is still the FO-1 of the other system, whose FO-1A is another job.
    const both = [
      row("FO-1", { deliveryOn: isoDay(5) }),
      row("FO-1A", { ref: 3 }),
    ];
    expect((await check(both))[1]).toMatchObject({
      problem: { code: "IMPORT_TWICE" },
    });
    const next = await send(both);
    await send([row("FO-1A", { ref: 4 })], next);
    expect(await record(next)).toMatchObject({
      ...{ added: 0, changed: 1, skippedCount: 2 },
      skipped: [{ code: "IMPORT_TWICE" }, { code: "IMPORT_TWICE" }],
    });
    expect(await world.rows("stockJobImportChanges")).toHaveLength(2);
    expectWritten(await back(next));
    expectWritten(await back(id));
    expect((await check([row("FO-1")]))[0]).toMatchObject({ kind: "NEW" });
  });

  it("is continued by whoever began it", async () => {
    const { ask, send, row, world, all } = await importWorld();
    const id = await send([row("FO-1")]);
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...user } = (await ctx.db.get(world.userA))!;
      const createdByUserId = await ctx.db.insert("users", {
        ...user,
        clerkUserId: "user_other",
      });
      await ctx.db.patch(id as Id<"stockJobImports">, { createdByUserId });
    });
    expectRefused(
      await ask(imports.run, { rows: [row("FO-2")], importId: id }),
      "IMPORT_NOT_FOUND",
    );
    expect(await all()).toHaveLength(1);
  });
});

describe("old values that do not fit any more", () => {
  it("stay away from a job with too many pallets by then", async () => {
    const { send, row, job, change, back } = await importWorld();
    await send([row("FO-1", { ordered: 1_000, perPallet: 10 })]);
    const id = await send([row("FO-1", { ordered: 1_000, perPallet: 100 })]);
    await change("FO-1", { ordered: 50_000 });
    expectRefused(await back(id), "IMPORT_STAY");
    expectWritten(await back(id, true));
    expect(await job("FO-1")).toMatchObject({
      ...{ ordered: 50_000, perPallet: 100 },
    });
    await change("FO-1", { deliveryOn: isoDay(4) });
  });

  it("stay away from a job of which pieces left since", async () => {
    const { send, row, job, pack, back, world } = await importWorld();
    await send([row("FO-1")]);
    await pack("FO-1");
    const id = await send([row("FO-1", { deliveryOn: isoDay(5) })]);
    const { _id } = await job("FO-1");
    await world.t.run((ctx) =>
      ctx.db.patch(_id, { here: 0, palletsHere: 0, left: 100, palletsLeft: 1 }),
    );
    expectRefused(await back(id), "IMPORT_STAY");
  });
});

describe("jobs that others hang on", () => {
  /** Its name, by which an import finds it. */
  const nameOf = (world: StockWorld, id: Id<"customers">) =>
    world.t.run(async (ctx) => {
      const { name } = (await ctx.db.get(id))!;
      await ctx.db.patch(id, { normalizedName: normalizeCustomerName(name) });
      return name;
    });

  it("does not give one job of a shared pallet another customer", async () => {
    const at = await sharedWorld();
    const { world, small, customerId, hana, ask, share } = at;
    const { customerId: otherId } = (await world.get(hana))!;
    const own = await nameOf(world, customerId);
    const other = await nameOf(world, otherId);
    const send = async (customer: string) =>
      expectWritten(
        await ask(imports.run, {
          rows: [{ ref: 2, number: "FO-11", customer }],
        }),
      ) as Id<"stockJobImports">;
    await send(own);
    const id = await send(other);
    expect((await world.get(small))!.customerId).toBe(otherId);
    expectWritten(await ask(imports.takeBack, { importId: id }));
    expect((await world.get(small))!.customerId).toBe(customerId);

    await share();
    const later = await send(other);
    expect(await world.get(later)).toMatchObject({
      changed: 0,
      skipped: [{ code: "IMPORT_SHARED", values: { number: "FO-11" } }],
    });
    expect((await world.get(small))!.customerId).toBe(customerId);
  });

  it("takes a new job off the truck that was planned with it", async () => {
    const { world, siam, plan, ask, told } = await planWorld();
    const customer = await nameOf(world, (await world.get(siam))!.customerId);
    const id = expectWritten(
      await ask(imports.run, {
        rows: [
          {
            ...{ ref: 2, number: "FO-77", customer },
            ...{ product: "Film roll", ordered: 100, perPallet: 100 },
            deliveryOn: isoDay(),
          },
        ],
      }),
    );
    const added = (await world.rows("stockPackJobs")).find(
      ({ number }) => number === "FO-77",
    )!;
    const truck = await plan([[siam, added._id]]);
    expect(await told(truck)).toBe("Siam 4");
    expectWritten(await ask(imports.takeBack, { importId: id }));
    expect(await told(truck)).toBe("Siam 3");
  });
});

describe("who may, and where", () => {
  it("needs the right to plan work", async () => {
    const { ask, send, row, world, all } = await importWorld();
    const id = await send([row("FO-1")]);
    await world.t.run(async (ctx) => {
      for (const given of await ctx.db.query("rolePermissions").collect())
        if (given.permissionCode === CODE.stock.planWork)
          await ctx.db.delete(given._id);
    });
    for (const [fn, args] of [
      [imports.run, { rows: [row("FO-2")] }],
      [imports.check, { rows: [row("FO-2")] }],
      [imports.recent, {}],
      [imports.takeBackPlan, { importId: id }],
      [imports.takeBack, { importId: id }],
    ] as const)
      expectDenied(await ask(fn, args));
    expect(await all()).toHaveLength(1);
  });

  it("stays in its warehouse and its organisation", async () => {
    const { send, row, ask, world, all } = await importWorld();
    const id = await send([row("FO-1")]);
    const elsewhere = world.warehouses.bravoA;
    await world.t.run(async (ctx) => {
      for (const { _id, orgId } of await ctx.db.query("memberships").collect())
        if (orgId === world.orgA)
          await ctx.db.patch(_id, { scopeMode: "ORG_WIDE" });
    });
    expectRefused(
      await ask(imports.takeBack, { importId: id }, elsewhere),
      "IMPORT_NOT_FOUND",
    );
    expectRefused(
      await ask(imports.run, { importId: id, rows: [] }, elsewhere),
      "IMPORT_NOT_FOUND",
    );
    expect(
      expectAllowed(
        await call(world, imports.recent, { warehouseId: elsewhere }),
      ),
    ).toEqual([]);
    // The number is free in another warehouse.
    expectWritten(
      await ask(
        imports.run,
        { rows: [row("FO-1", { product: "Carton" })] },
        elsewhere,
      ),
    );
    expect(await all()).toHaveLength(2);
    const other = await importWorld();
    expect(
      expectAllowed(
        await call(other.world, imports.recent, {
          warehouseId: other.world.warehouseId,
        }),
      ),
    ).toEqual([]);
  });
});
