import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import * as jobScans from "../../convex/finishedGoods/jobScans";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const ticket = {
  factoryOrder: "FO69070073",
  productBarcodeText: "FBN-BXVMI004-BOX-00F",
  source: "MANUAL" as const,
};

async function written(world: ConvexTenantWorld, fn: unknown, args: unknown) {
  const result = (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as { ok: boolean; value: { written: boolean } };
  expect(result.value, JSON.stringify(result)).toMatchObject({
    written: true,
  });
}

async function setup() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  return { ...world, warehouseId: world.warehouses.alphaA };
}

describe("job scan ticket dates", () => {
  it("parses both dates on save and records each status separately", async () => {
    const world = await setup();
    await written(world, jobScans.saveJobScans, {
      warehouseId: world.warehouseId,
      requestId: "save-dates",
      locationText: "Dock",
      items: [
        {
          ...ticket,
          deliveryDate: "15/9/2569",
          manufacturingDate: "2026-11-26",
        },
        {
          ...ticket,
          productBarcodeText: "FBN-OTHER",
          deliveryDate: "๖/๗/๒๕๖๙",
        },
        {
          ...ticket,
          productBarcodeText: "FBN-THIRD",
          deliveryDate: "15 ก.ย. 2569",
          manufacturingDate: "31/2/2569",
        },
      ],
    });
    const rows = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsJobScans").collect(),
    );
    const byBarcode = new Map(rows.map((row) => [row.productBarcodeText, row]));
    expect(byBarcode.get(ticket.productBarcodeText)).toMatchObject({
      deliveryDate: "15/9/2569",
      deliveryDateStatus: "OK",
      deliveryOn: "2026-09-15",
      manufacturingDateStatus: "OK",
      manufacturedOn: "2026-11-26",
    });
    expect(byBarcode.get("FBN-OTHER")).toMatchObject({
      deliveryDateStatus: "OK",
      deliveryOn: "2026-07-06",
      manufacturingDateStatus: "MISSING",
    });
    expect(byBarcode.get("FBN-OTHER")).not.toHaveProperty("manufacturedOn");
    const unreadable = byBarcode.get("FBN-THIRD");
    expect(unreadable).toMatchObject({
      deliveryDate: "15 ก.ย. 2569",
      deliveryDateStatus: "UNREADABLE",
      manufacturingDateStatus: "UNREADABLE",
    });
    expect(unreadable).not.toHaveProperty("deliveryOn");
    expect(unreadable).not.toHaveProperty("manufacturedOn");
  });

  it("re-parses corrected dates, keeps untouched ones and audits only the text", async () => {
    const world = await setup();
    await written(world, jobScans.saveJobScans, {
      warehouseId: world.warehouseId,
      requestId: "save-correctable",
      locationText: "Dock",
      items: [
        { ...ticket, deliveryDate: "15/9/2569", manufacturingDate: "1/9/2569" },
      ],
    });
    const [saved] = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsJobScans").collect(),
    );
    const jobScanId = saved!._id;
    const read = () => world.t.run((ctx) => ctx.db.get(jobScanId));

    // A reviewed patch re-reads the date it changes and keeps the other one.
    await written(world, jobScans.updateJobScan, {
      warehouseId: world.warehouseId,
      jobScanId,
      requestId: "patch-delivery",
      expectedVersion: 1,
      ticketPatch: { deliveryDate: "15 Sep" },
    });
    const patched = await read();
    expect(patched).toMatchObject({
      deliveryDate: "15 Sep",
      deliveryDateStatus: "UNREADABLE",
      manufacturingDateStatus: "OK",
      manufacturedOn: "2026-09-01",
    });
    expect(patched).not.toHaveProperty("deliveryOn");

    // A full correction fixes the delivery date and clears the other.
    await written(world, jobScans.updateJobScan, {
      warehouseId: world.warehouseId,
      jobScanId,
      requestId: "fix-delivery",
      expectedVersion: 2,
      fields: {
        factoryOrder: ticket.factoryOrder,
        productBarcodeText: ticket.productBarcodeText,
        deliveryDate: "30/9/2569",
      },
    });
    const fixed = await read();
    expect(fixed).toMatchObject({
      deliveryDateStatus: "OK",
      deliveryOn: "2026-09-30",
      manufacturingDateStatus: "MISSING",
    });
    expect(fixed).not.toHaveProperty("manufacturedOn");

    const corrections = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) =>
          event.action === "finishedGoods.jobScan.correct" &&
          event.outcome === "ALLOWED",
      ),
    );
    const fields = corrections.flatMap((event) =>
      (event.changes ?? []).map((change) => change.field),
    );
    expect(fields).toContain("deliveryDate");
    expect(fields.filter((field) => /Status$|On$/.test(field))).toEqual([]);
  });

  it("leaves rows saved before parsing alone until they are corrected", async () => {
    const world = await setup();
    const jobScanId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        deliveryDate: "26/10/2569",
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        locationText: "Dock",
        mapped: false,
        createdAt: Date.UTC(2026, 9, 20),
        createdByUserId: world.userA,
        updatedAt: Date.UTC(2026, 9, 20),
        updatedByUserId: world.userA,
      }),
    );
    expect(
      await world.t.run((ctx) => ctx.db.get(jobScanId)),
    ).not.toHaveProperty("deliveryDateStatus");
    await written(world, jobScans.updateJobScan, {
      warehouseId: world.warehouseId,
      jobScanId,
      requestId: "correct-legacy",
      expectedVersion: 1,
      ticketPatch: { quantity: 12 },
    });
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      quantity: 12,
      deliveryDateStatus: "OK",
      deliveryOn: "2026-10-26",
      manufacturingDateStatus: "MISSING",
    });
  });
});
