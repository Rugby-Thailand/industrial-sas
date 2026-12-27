/** What the loading page is told: which truck, whose pallets, and what fits. */
import { describe, expect, it } from "vitest";

import { MAX_PALLETS } from "../../convex/stock/shared";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as shipments from "../../convex/stock/shipments";
import { expectRefused } from "../fixtures/domain-results";
import { DAY, expectAllowed, expectWritten } from "../fixtures/stock-world";
import { day, truckWorld, type PalletId } from "../fixtures/truck-world";

type Work = Awaited<ReturnType<typeof truckWorld>>;
const later = () => new Promise((resolve) => setTimeout(resolve, 3));

describe("More pallets than a truck takes", () => {
  it("fills the truck, and says how many stay", async () => {
    const { world, newJob, pack, done, buildingId, putting } =
      await truckWorld();
    const large = await newJob("FO-9", "Proterial", { ordered: 100_000 });
    const many: PalletId[] = [];
    for (let i = 0; i < MAX_PALLETS + 10; i++) many.push(await pack(large, 10));
    // A tap on the customer sends all of them.
    const answer = await done(loads.put, { buildingId, palletIds: many });
    expect(answer).toMatchObject({ skipped: 0, left: 10, room: 0 });
    const on = await world.rows("stockShipmentPallets");
    expect(on.map(({ palletId }) => palletId)).toEqual(
      many.slice(0, MAX_PALLETS),
    );
    // Those that are on already are no reason to leave others behind.
    const truck = { shipmentId: answer.documentId as string };
    await done(loads.takeOff, { ...truck, palletIds: many.slice(0, 5) });
    expect(
      await done(loads.put, {
        ...{ ...truck, buildingId },
        palletIds: [...many.slice(5), ...many.slice(0, 5)],
      }),
    ).toMatchObject({ skipped: 0, left: 10, room: 0 });
    expectRefused(await putting(many.slice(0, 5), truck), "TRUCK_IS_FULL");
  }, 60_000);

  it("is not called full when some of them could not go", async () => {
    const { newJob, pack, done, hold, buildingId } = await truckWorld();
    const large = await newJob("FO-9", "Proterial", { ordered: 100_000 });
    const many: PalletId[] = [];
    for (let i = 0; i < MAX_PALLETS + 1; i++) many.push(await pack(large, 10));
    expectWritten(await hold([many[0]!]));
    expect(
      await done(loads.put, { buildingId, palletIds: many }),
    ).toMatchObject({ skipped: 1, left: 1, room: 1 });
  }, 60_000);
});

describe("A truck that is not here", () => {
  const gone = async ({ screen }: Work, id: string) =>
    ((await screen(id)) as unknown as { gone: boolean }).gone;

  it("is said when nobody can fill it any more", async () => {
    const at = await truckWorld();
    const { world, s, h, put, done, ask, screen, buildingId } = at;
    // No number at all, and one of something else.
    expect(await gone(at, "abc")).toBe(true);
    expect(await gone(at, s[0]!)).toBe(true);
    const planned = expectWritten(
      await ask(shipments.save, {
        ...{ buildingId, to: { kind: "CUSTOMER", name: "Siam" } },
        ...{ leavesOn: day(1), byHand: [], acceptShort: true },
        lines: [
          { productId: world.products.film, unit: "PALLETS", quantity: 1 },
        ],
      }),
    );
    expect(await gone(at, planned)).toBe(true);

    const truck = await put([h[0]!]);
    expect(await screen(truck)).toMatchObject({
      ...{ gone: false, load: { status: "LOADING" } },
    });
    expect(await screen()).toMatchObject({ gone: false, load: null });
    // Emptied today: the next pallet goes on the same truck.
    await done(loads.takeOff, { shipmentId: truck, palletIds: [h[0]!] });
    expect(await gone(at, truck)).toBe(false);
    // The next day another one begins.
    await world.t.run((ctx) =>
      ctx.db.patch(truck, { createdAt: Date.now() - 2 * DAY }),
    );
    expect(await gone(at, truck)).toBe(true);
  });

  it("is said for a truck of another warehouse", async () => {
    const at = await truckWorld();
    const { world, h, put } = at;
    const truck = await put([h[0]!]);
    await world.t.run((ctx) =>
      ctx.db.patch(truck, { warehouseId: world.warehouses.bravoA }),
    );
    expect(await gone(at, truck)).toBe(true);
  });
});

it("says whose pallet has to come off, so that it is found on the truck", async () => {
  const { world, s, put, hold, screen } = await truckWorld();
  const bought = await world.pallet();
  const truck = await put([s[1]!, bought]);
  expectWritten(await hold([s[1]!, bought]));
  const { stopped } = await screen(truck);
  expect(stopped).toEqual([
    expect.objectContaining({
      ...{ id: s[1], no: 2, reason: "DAMAGED" },
      customer: expect.objectContaining({ name: "Siam" }) as unknown,
      product: expect.objectContaining({
        productId: world.products.film,
      }) as unknown,
    }),
    expect.objectContaining({ id: bought, no: null, customer: null }),
  ]);
});

describe("A count that keeps a spot still", () => {
  const counting = async ({ world, ask, places }: Work) =>
    expectWritten(
      await ask(counts.start, {
        ...{ buildingId: world.buildingId, scope: { kind: "PICKED" } },
        ...{ locationIds: [places.A01.id], blind: false, still: true },
      }),
    );

  it("does not keep a truck here whose pallets were on it before", async () => {
    const at = await truckWorld();
    const { world, s, store, put, goes, back, done, places } = at;
    await store([s[0]!]);
    await later();
    const truck = await put([s[0]!]);
    const countId = await counting(at);
    await goes(truck);
    // It has not left after all, and that is no reason to wait either.
    expectWritten(await back(truck));
    await goes(truck);
    // The spot is as empty as whoever counts it sees it.
    await done(counts.enter, {
      ...{ countId, locationId: places.A01.id, number: 0 },
    });
    await done(counts.finish, { countId });
    expect(await world.get(s[0]!)).toMatchObject({ retirementKind: "SHIPPED" });
    expect(await world.rows("stockCounts")).toMatchObject([{ status: "DONE" }]);
  });

  it("still lets nothing be taken from that spot", async () => {
    const at = await truckWorld();
    const { s, h, store, put, putting, leave } = at;
    await store([s[0]!]);
    await later();
    const truck = await put([h[0]!]);
    // This one was put back on the spot while it was on the truck.
    await put([s[1]!], { shipmentId: truck });
    await later();
    await store([s[1]!]);
    await counting(at);
    const same = { shipmentId: truck };
    expectRefused(await putting([s[0]!], same), "PLACE_BEING_COUNTED");
    expectRefused(await leave(truck), "PALLET_PUT_AWAY");
    expectRefused(await putting([s[1]!], same), "PLACE_BEING_COUNTED");
  });

  it("still lets nobody take a pallet out of the stock there", async () => {
    const at = await truckWorld();
    const { s, store, ask, buildingId } = at;
    await store([s[0]!]);
    await counting(at);
    expect(
      expectAllowed(
        await ask(handling.takeOut, {
          ...{ buildingId, palletIds: [s[0]!], reason: "DAMAGED" },
        }),
      ),
    ).toMatchObject({ error: { code: "PLACE_BEING_COUNTED" } });
  });
});
