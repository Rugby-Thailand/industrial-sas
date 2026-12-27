/**
 * What the floor does for one customer although it is no must for everybody:
 * scan every pallet, count at the customer, print the old sheet.
 */
import { describe, expect, it } from "vitest";

import * as signs from "../../convex/customers/signs";
import * as loads from "../../convex/stock/loads";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { expectDenied, expectRefused } from "@tests/fixtures/domain-results";
import { written } from "@tests/fixtures/shared-world";
import { expectAllowed, expectWritten } from "@tests/fixtures/stock-world";
import type { LoadId, Values } from "@tests/fixtures/truck-world";

type World = Awaited<ReturnType<typeof arrivalWorld>>;

const floorOf = async ({ world, customerOf, hana }: World) =>
  (await world.get(await customerOf(hana)))!.floor;
const scan = (w: World, truck: LoadId, palletId: string) =>
  w.ask(loads.put, {
    ...{ buildingId: w.buildingId, shipmentId: truck },
    ...{ palletIds: [palletId], scanned: true },
  });
/** What the loading page asks for of each customer. */
const scans = async (w: World, truck: LoadId) =>
  Object.fromEntries(
    (await w.screen(truck)).rows.map((row) => [
      row.customer?.name,
      (row as unknown as { scans: boolean }).scans,
    ]),
  );

describe("Scan every pallet, for one customer", () => {
  it("asks for the scan of that customer's pallets, on a truck with others", async () => {
    const w = await arrivalWorld("off");
    const { s, h, hana } = w;
    await w.rule({ scan: "off" });
    expectWritten(await w.only(hana, { scan: true }));
    const truck = await w.put([s[0]!, h[0]!, h[1]!]);
    expect(await scans(w, truck)).toMatchObject({ Siam: false, Hana: true });
    const refused = expectAllowed(await w.leave(truck));
    expect(refused).toMatchObject({
      ...{ written: false, error: { code: "SCAN_THE_TRUCK" } },
    });
    // Only the two of that customer, not the third pallet of the truck.
    expect(refused).toMatchObject({ error: { values: { pallets: 2 } } });
    expectWritten(await scan(w, truck, h[0]!));
    expectRefused(await w.leave(truck), "SCAN_THE_TRUCK");
    expectWritten(await scan(w, truck, h[1]!));
    await w.goes(truck);
  });

  it("lets a truck without that customer go as before", async () => {
    const w = await arrivalWorld("off");
    await w.rule({ scan: "off" });
    expectWritten(await w.only(w.hana, { scan: true }));
    const truck = await w.put([w.s[0]!]);
    expect(await scans(w, truck)).toMatchObject({ Siam: false });
    await w.goes(truck);
  });

  it("changes nothing where everybody must scan", async () => {
    const w = await arrivalWorld("off");
    await w.rule({ scan: "must" });
    const truck = await w.put([w.s[0]!, w.h[0]!]);
    expect(await scans(w, truck)).toMatchObject({ Siam: true, Hana: true });
    expectRefused(await w.leave(truck), "SCAN_THE_TRUCK");
  });
});

describe("Print the old sheet too, for one customer", () => {
  it("says it with the sticker, only for that customer", async () => {
    const w = await arrivalWorld("off");
    const { s, h, hana } = w;
    const sheet = async (palletId: (typeof s)[number]) =>
      ((await w.sticker(palletId)).job as Values).sheet;
    expect([await sheet(s[0]!), await sheet(h[0]!)]).toEqual([false, false]);
    expectWritten(await w.only(hana, { sheet: true }));
    expect([await sheet(s[0]!), await sheet(h[0]!)]).toEqual([false, true]);
  });
});

describe("Saving what one customer needs", () => {
  it("keeps what is on, stands in the history and can be undone", async () => {
    const w = await arrivalWorld("off");
    const { hana, world } = w;
    const customerId = await w.customerOf(hana);
    const { version } = (await world.get(customerId))!;
    const first = written(await w.only(hana, { scan: true, sheet: true }));
    expect(await floorOf(w)).toEqual({ scan: true, sheet: true });
    expect((await world.rows("stockHistory")).at(-1)).toMatchObject({
      ...{ kind: "SETTINGS" },
      text: {
        key: "counts.customer",
        values: { customer: "Hana", scan: "on", arrive: "same", sheet: "on" },
      },
    });
    const second = written(await w.only(hana, { scan: false }));
    expect(await floorOf(w)).toEqual({ sheet: true });
    expectRefused(await w.only(hana, { scan: false }), "NOTHING_CHANGED");
    // The older change waits for the newer one.
    expectRefused(await w.undo(first), "CHANGED_SINCE");
    expectWritten(await w.undo(second));
    expect(await floorOf(w)).toEqual({ scan: true, sheet: true });
    expectWritten(await w.undo(first));
    expect(await floorOf(w)).toBeUndefined();
    // Somebody who has the customer open can still save the name.
    expect((await world.get(customerId))!.version).toBe(version);
  });

  it("shows on the page of the customers' colours", async () => {
    const w = await arrivalWorld("off");
    expectWritten(await w.only(w.hana, { arrive: true }));
    const board = await w.read<{ others: Values[] }>(signs.companies, {
      ...{ warehouseId: undefined, today: undefined },
    });
    expect(
      board.others
        .filter(({ floor }) => floor !== undefined)
        .map(({ name, floor }) => ({ name, floor })),
    ).toEqual([{ name: "Hana", floor: { arrive: true } }]);
  });

  it("needs the right to change places, and an active customer", async () => {
    const w = await arrivalWorld("off");
    const { world, hana } = w;
    const customerId = await w.customerOf(hana);
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { status: "ARCHIVED" }),
    );
    expectRefused(await w.only(hana, { scan: true }), "JOB_CUSTOMER_NEEDED");
    await world.t.run(async (ctx) => {
      await ctx.db.patch(customerId, { status: "ACTIVE" });
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode === "stock.places") await ctx.db.delete(row._id);
    });
    expectDenied(await w.only(hana, { scan: true }));
    expect(await floorOf(w)).toBeUndefined();
    expect(
      (await world.rows("stockHistory")).filter(
        ({ text }) => text.key === "counts.customer",
      ),
    ).toEqual([]);
  });
});
