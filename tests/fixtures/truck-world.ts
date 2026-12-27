/** Two customers with a job each, their pallets, and what fills a truck. */
import type { Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { insertPackJob, usualPallet } from "./pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type PlaceCode,
  type StockWorldOptions,
} from "./stock-world";

export type PalletId = Id<"finishedGoodsPallets">;
export type LoadId = Id<"stockShipments">;
export type Values = Record<string, unknown>;
interface Row {
  readonly customer: { readonly name: string } | null;
  readonly day: string | null;
  readonly late: boolean;
  readonly pallets: readonly {
    readonly id: PalletId;
    readonly state: string;
    readonly pieces: number;
    readonly scanned: boolean;
    readonly place: string;
  }[];
}

export const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

let requests = 0;
/** Two customers with a job each: three pallets for Siam, two for Hana. */
export async function truckWorld(options: StockWorldOptions = {}) {
  const world = await createStockWorld(options);
  const { warehouseId, buildingId, places, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object, requestId = `load-${++requests}`) =>
    call(world, fn, { warehouseId, requestId, ...args });
  const done = async (fn: unknown, args: object, requestId?: string) => {
    const answer = await ask(fn, args, requestId);
    expectWritten(answer);
    return expectAllowed(answer) as Values;
  };
  const read = async <T>(fn: unknown, args: object = {}) =>
    expectAllowed(
      await call(world, fn, { warehouseId, today: day(), ...args }),
    ) as unknown as T;
  const newJob = async (
    number: string,
    name: string,
    fields: Parameters<typeof insertPackJob>[2] = {},
  ) => {
    const jobId = await insertPackJob(world, number, {
      productId: products.film,
      ordered: 1_000,
      perPallet: 400,
      deliveryOn: day(),
      ...fields,
    });
    const { customerId } = (await world.get(jobId))!;
    await world.t.run((ctx) => ctx.db.patch(customerId, { name }));
    return jobId;
  };
  const siam = await newJob("FO-1", "Siam");
  const hana = await newJob("FO-2", "Hana");
  const pack = async (jobId: Id<"stockPackJobs">, pieces: number) => {
    const { palletIds } = await done(packing.full, {
      ...{ jobId, buildingId, pieces },
    });
    return (palletIds as PalletId[])[0]!;
  };
  const s = [
    await pack(siam, 400),
    await pack(siam, 400),
    await pack(siam, 200),
  ];
  const h = [await pack(hana, 400), await pack(hana, 400)];
  const store = (palletIds: readonly PalletId[], place: PlaceCode = "A01") =>
    done(handling.putAway, {
      buildingId,
      locationId: places[place].id,
      palletIds,
      how: "PLACE",
    });
  const putting = (palletIds: readonly PalletId[], more: object = {}) =>
    ask(loads.put, { buildingId, palletIds, ...more });
  /** Puts them on, on a new truck unless one is given. */
  const put = async (palletIds: readonly PalletId[], more: object = {}) =>
    expectWritten(await putting(palletIds, more)) as LoadId;
  const leave = (shipmentId: string, requestId?: string) =>
    ask(loads.leave, { shipmentId }, requestId);
  const goes = async (shipmentId: string) =>
    expectWritten(await leave(shipmentId));
  const back = (shipmentId: string) => ask(loads.takeBack, { shipmentId });
  const hold = (palletIds: readonly PalletId[], more: object = {}) =>
    ask(handling.hold, {
      ...{ buildingId, palletIds, on: true, reason: "DAMAGED" },
      ...more,
    });
  /** Takes back what this answer is about. */
  const undo = (answer: Values) =>
    ask(history.undo, { historyId: answer.historyId });
  const screen = (shipmentId?: string, args: object = {}) =>
    read<{
      readonly load: { readonly status: string } | null;
      readonly rows: readonly Row[];
      readonly stopped: readonly { readonly id: PalletId; reason: string }[];
    }>(loads.screen, {
      buildingId,
      ...(shipmentId ? { shipmentId } : {}),
      ...args,
    });
  const sendings = async () =>
    (await world.rows("stockDispatches"))
      .filter(({ undoneAt }) => undoneAt === undefined)
      .map(({ number, to, pallets }) => ({
        number,
        to: to?.name,
        pallets: pallets.map(({ palletId }) => palletId),
      }));
  const sums = async (jobId: Id<"stockPackJobs">) => {
    const { here, left, status } = (await world.get(jobId))!;
    return { here, left, status };
  };
  return {
    ...{ world, warehouseId, buildingId, places, products, s, h, siam, hana },
    ...{ ask, done, read, newJob, pack, store, putting, put, leave, goes },
    ...{ back, hold, undo, screen, sendings, sums },
  };
}
