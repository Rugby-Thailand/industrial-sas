/**
 * Jobs and trucks of the local example data (`stockDemo`): pallets packed for
 * jobs, trucks that left and one that is being filled.
 */
import type { Id } from "../_generated/dataModel";
import { addDays } from "../model/hr/calendar";
import type { Carrier } from "../model/stock/carriers";
import { CANCELLED_BLOCK } from "../model/stock/reasons";
import type { Call } from "./stockDemo";

type Pallets = Id<"finishedGoodsPallets">[];

/**
 * Jobs that are packed on pallets, `days` from today, and how many pallets of
 * them are full already. Most customers have a sign, see `SIGN_COMPANIES`.
 */
const JOBS = [
  [-2, "FO69120036", "Northgate Foods", "TI-12", 900, 300, 3],
  [-3, "FO69120038", "Kanda Motor", "DS-01", 320, 40, 3],
  [-1, "FO69120041", "Northgate Foods", "SC-4030", 960, 240, 4],
  [0, "FO69120043", "Sunpeak", "SP-08", 400, 200, 2],
  [0, "FO69120044", "Northgate Foods", "TI-12", 1800, 300, 2],
  [0, "FO69120045", "Kanda Motor", "CG-90", 600, 250, 2],
  [0, "FO69120046", "ศรีเมฆา อิเล็กทรอนิกส์", "GB-M", 500, 180, 0],
  [0, "FO69120047", "Sunpeak", "EX-590-BC4", 1050, 150, 0],
  [1, "FO69120050", "Wintermark", "SP-08", 800, 200, 1],
  [1, "FO69120051", "ศรีเมฆา อิเล็กทรอนิกส์", "GB-M", 5400, 180, 12],
  [2, "FO69120053", "Kanda Motor", "CG-90", 1250, 250, 0],
  [4, "FO69120056", "Northgate Foods", "SC-4030", 2300, 240, 0],
  [6, "FO69120058", "Sunpeak", "SP-08", 200, 200, 0],
  [18, "FO69120063", "Wintermark", "DS-01", 90, 40, 0],
  [-6, "FO69120029", "Wintermark", "TI-12", 900, 300, 0],
] as const;
/** One more pallet of this job was tapped by mistake. */
const JOB_WITH_UNDONE = "FO69120044";
/** One pallet of this job is on its spot already. */
const JOB_WITH_STORED = "FO69120038";
/** The rest of the first one is on one pallet with the start of the other. */
const SHARED = { first: "FO69120045", other: "FO69120053", pieces: [100, 150] };
/** This one is not made any more. */
const STOPPED_JOB = "FO69120029";
/** The customer cancelled the last pallet of this job, so it may not leave. */
const JOB_WITH_CANCELLED = "FO69120051";
/**
 * Pallets of these jobs stand on spots, so that there is something to fetch
 * once the waiting area is switched on in Settings.
 */
const ON_SPOTS = ["FO69120050", "FO69120051"];
export const SPOTS_FOR_JOBS = 12;
/** A truck took these pallets today: all of one job, a part of another. */
const LEFT_TODAY = { FO69120043: 2, FO69120044: 1 } as const;
/** And these are on a truck that is still being filled. */
const ON_A_TRUCK = { FO69120038: 2 } as const;
/** What some customers need whatever the steps say, see `customers.floor`. */
const NEEDS = [
  ["Northgate Foods", { arrive: true, sheet: true }],
  ["Kanda Motor", { scan: true }],
] as const;
/**
 * All of this job left before that: one pallet arrived, of one 20 pieces were
 * missing, and one came back with its number. So the job is open again.
 */
const CONFIRMED = { FO69120036: 3 } as const;
const MISSING = 20;
/** Who drives the trucks. Nobody has these names, and no page is opened. */
const CARRIERS: readonly Carrier[] = [
  {
    id: "chai",
    name: "Chai Express",
    page: "https://track.example.com/parcel/{number}",
    hours: 24,
    usual: true,
  },
  { id: "own", name: "Our own driver", hours: 4 },
];
/** One customer of that truck should have had it by now, so it is late. */
const LATE = { trackingNumber: "CE 1207 445", afterMs: 60_000 } as const;

export async function seedJobs(
  { read, write }: Call,
  {
    buildingId,
    today,
    productOf,
    spot,
    spots,
    customersOf,
  }: {
    readonly buildingId: Id<"storageBuildings">;
    readonly today: string;
    readonly productOf: (sku: string) => Id<"finishedGoodsProducts">;
    /** An empty one, for a pallet that is put away already. */
    readonly spot: Id<"locations">;
    /** Empty ones, `SPOTS_FOR_JOBS` of them. */
    readonly spots: readonly Id<"locations">[];
    readonly customersOf: (names: string[]) => Promise<Id<"customers">[]>;
  },
) {
  const names = [...new Set(JOBS.map(([, , name]) => name))];
  const customerIds = await customersOf(names);
  const packedOf = new Map<string, Pallets>();
  const jobIds = new Map<string, string>();
  for (const [days, number, name, sku, ordered, perPallet, full] of JOBS) {
    const { documentId: jobId } = await write<{ documentId: string }>(
      "jobs.create",
      {
        number,
        customerId: customerIds[names.indexOf(name)],
        productId: productOf(sku),
        ordered,
        perPallet,
        deliveryOn: addDays(today, days),
      },
    );
    jobIds.set(number, jobId);
    const pack = () =>
      write<{ palletIds: Pallets; historyId: string }>("packing.full", {
        jobId,
        buildingId,
        pieces: perPallet,
      });
    const packed: Pallets = [];
    for (let i = 0; i < full; i++) packed.push(...(await pack()).palletIds);
    packedOf.set(number, packed);
    if (number === JOB_WITH_UNDONE) {
      const { historyId } = await pack();
      await write("history.undo", { historyId });
    }
    if (number === JOB_WITH_STORED)
      await write("handling.putAway", {
        buildingId,
        locationId: spot,
        palletIds: packed.slice(0, 1),
        how: "PLACE",
      });
    if (number === JOB_WITH_CANCELLED)
      await write("handling.hold", {
        buildingId,
        palletIds: packed.slice(-1),
        reason: CANCELLED_BLOCK,
        on: true,
      });
    if (number !== STOPPED_JOB) continue;
    const { rev } = await read<{ rev: number }>("jobs.get", { jobId });
    await write("jobs.finish", { jobId, rev });
  }

  const standing = ON_SPOTS.flatMap((number) => packedOf.get(number)!).slice(
    0,
    spots.length,
  );
  for (const [at, palletId] of standing.entries())
    await write("handling.putAway", {
      buildingId,
      locationId: spots[at],
      palletIds: [palletId],
      how: "PLACE",
    });

  const [rest, start] = SHARED.pieces;
  await write("packing.full", {
    jobId: jobIds.get(SHARED.first),
    buildingId,
    pieces: rest,
    also: [{ jobId: jobIds.get(SHARED.other), pieces: start }],
  });

  const fill = async (pallets: Readonly<Record<string, number>>) =>
    write<{ documentId: string }>("loads.put", {
      buildingId,
      palletIds: Object.entries(pallets).flatMap(([number, count]) =>
        packedOf.get(number)!.slice(-count),
      ),
    });
  await write("dayChecks.saveSettings", {
    buildingId,
    set: { carriers: CARRIERS },
  });
  for (const [name, set] of NEEDS)
    await write("settings.saveCustomer", {
      customerId: customerIds[names.indexOf(name)],
      set,
    });
  const leave = async (pallets: Readonly<Record<string, number>>) => {
    const { documentId: shipmentId } = await fill(pallets);
    await write("loads.leave", { shipmentId });
    return shipmentId;
  };
  const confirmed = await leave(CONFIRMED);
  const sendingsOf = async (shipmentId: string) =>
    (
      await read<{ sendings: { id: string; leftAt: number }[] }>(
        "arrivals.truck",
        {
          shipmentId,
        },
      )
    ).sendings;
  const dispatchId = (await sendingsOf(confirmed))[0]!.id;
  const { pallets } = await read<{
    pallets: { id: string; pieces: number }[];
  }>("arrivals.sending", { dispatchId });
  const [, short, refused] = pallets;
  await write("arrivals.confirm", {
    dispatchId,
    notAll: [
      { palletId: short!.id, arrived: short!.pieces - MISSING },
      { palletId: refused!.id, arrived: 0, back: "DAMAGED" },
    ],
  });
  const [late] = await sendingsOf(await leave(LEFT_TODAY));
  await write("road.change", {
    dispatchId: late!.id,
    set: {
      trackingNumber: LATE.trackingNumber,
      expectedAt: late!.leftAt + LATE.afterMs,
    },
  });
  await fill(ON_A_TRUCK);
}
