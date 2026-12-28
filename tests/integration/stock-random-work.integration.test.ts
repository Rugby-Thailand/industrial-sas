/**
 * People do all kinds of things with the stock, in any order, and take some of
 * it back. Whatever they do, the records have to agree with each other. For a
 * long run: `SEEDS=500 STEPS=80 pnpm exec vitest run <this file>`.
 */
import { afterEach, expect, it, vi } from "vitest";

import type { Doc, TableNames } from "../../convex/_generated/dataModel";
import { refreshLatestPalletJobs } from "../../convex/lib/latestPalletJob";
import {
  createTenantDocumentAccess,
  TENANT_DB_ERROR_CODES,
} from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import {
  numberKey,
  packedOf,
  toMakeOf,
} from "../../convex/model/stock/packJobs";
import { MAX_JOBS } from "../../convex/model/stock/palletParts";
import { roundPieces } from "../../convex/model/stock/shipping";
import { flowRules } from "../../convex/model/stock/flow";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as arrivals from "../../convex/stock/arrivals";
import * as counts from "../../convex/stock/counts";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as driverCodes from "../../convex/stock/driverCodes";
import * as fetching from "../../convex/stock/fetching";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as jobsImport from "../../convex/stock/jobsImport";
import * as jobsFromSheets from "../../convex/stock/jobsFromSheets";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as moves from "../../convex/stock/moves";
import * as packing from "../../convex/stock/packing";
import * as plans from "../../convex/stock/plans";
import * as problems from "../../convex/stock/problems";
import * as returns from "../../convex/stock/returns";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import {
  arrivalChoices,
  arrivalMistakes,
  arrivalsSeen,
  olderThanReturn,
  arrivedJobs,
  missingJobs,
} from "../fixtures/arrivals-work";
import { chance } from "../fixtures/chance";
import { driverWork } from "../fixtures/driver-work";
import { jobDays } from "../fixtures/job-days";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  type StockWorld,
} from "../fixtures/stock-world";

const SEEDS = Number(process.env.SEEDS ?? 30);
const STEPS = Number(process.env.STEPS ?? 90);
const FROM = Number(process.env.FROM ?? 1);
/** What has to happen now and then is known of these. Others may miss some. */
const USUAL = FROM === 1;
/** So rare that only a long run is sure to get there. */
const ONLY_LONG = "a pallet last left with an earlier truck again";
const FAULTS = new Set<string>([...TENANT_DB_ERROR_CODES, "INTERNAL_ERROR"]);

const TABLES = [
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "finishedGoodsMoves",
  "stockShipments",
  "stockShipmentPallets",
  "stockTransfers",
  "stockDispatches",
  "stockDailyFlow",
  "stockCounts",
  "stockCountLines",
  "stockHistory",
  "stockPackJobs",
  "stockPalletLines",
  "stockJobImports",
  "stockDayChecks",
  "stockSettings",
  "finishedGoodsDailyStats",
  "finishedGoodsJobScans",
  "customerWarehouseActivity",
] as const satisfies readonly TableNames[];
type State = { readonly [Table in (typeof TABLES)[number]]: Doc<Table>[] };
const stateOf = async (world: StockWorld) =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [table, await world.rows(table)] as const),
    ),
  ) as unknown as State;

/** The sum of a number over some rows, without what adding floats leaves. */
const sum = <Row>(rows: readonly Row[], of: (row: Row) => number) =>
  Math.round(rows.reduce((all, row) => all + of(row), 0) * 1_000) / 1_000;

type Parts = NonNullable<Doc<"finishedGoodsPallets">["jobs"]>;
/**
 * The pieces of each job on a pallet. The oldest line is its first job. One
 * that came back weeks later is of no job any more.
 */
function partsOn(
  { stockPalletLines }: State,
  { _id, jobs, quantity, noJob }: Doc<"finishedGoodsPallets">,
): Parts {
  if (noJob) return [];
  const first = stockPalletLines.find(({ palletId }) => palletId === _id);
  return jobs ?? (first ? [{ jobId: first.jobId, pieces: quantity }] : []);
}
const withPieces = (parts: Parts) => parts.filter(({ pieces }) => pieces > 0);
const isShared = ({ jobs = [] }: Doc<"finishedGoodsPallets">) =>
  withPieces(jobs).length > 1;
const piecesIn = (parts: Parts, jobId: string) =>
  parts.find((part) => part.jobId === jobId)?.pieces ?? 0;
const inWords = (parts: Parts | undefined) =>
  (parts ?? []).map(({ jobId, pieces }) => `${jobId} ${pieces}`).join();

/** Jobs on pallets, their lines and their pallets that do not agree. */
function jobMistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  const pallets = new Map<string, Doc<"finishedGoodsPallets">>(
    state.finishedGoodsPallets.map((row) => [row._id, row]),
  );
  // What left is only known from the delivery notes, which no job writes.
  const sent = state.stockDispatches.flatMap(
    ({ transferId, undoneAt, sentAt, pallets }) =>
      transferId || undoneAt !== undefined
        ? []
        : pallets.map((row) => ({
            ...row,
            sentAt,
            /** Of each job what the customer has, and what nobody has. */
            got: arrivedJobs(state, row),
            lost: missingJobs(row),
          })),
  );
  const lines = state.stockPalletLines;
  // By the trucks that count now, never by what a job says.
  const lastOut = new Map<string, number>();
  const labelled = new Set<string>();
  for (const { palletId, jobId, no, pieces, left, here, missing } of lines) {
    const pallet = pallets.get(palletId)!;
    const parts = partsOn(state, pallet);
    check(!labelled.has(`${palletId} ${jobId}`), "a job is twice on a pallet");
    check(!labelled.has(`${jobId} ${no}`), "two pallets have one number");
    labelled.add(`${palletId} ${jobId}`).add(`${jobId} ${no}`);
    const live = pallet.retiredAt === undefined;
    const mine = live
      ? (parts.find((part) => part.jobId === jobId)?.pieces ?? 0)
      : 0;
    check(
      here === mine > 0,
      `${mine} of a job are here, its line says ${here}`,
    );
    check(
      pieces === mine,
      `${mine} of a job on a pallet (here: ${live}), ${pieces} on its line`,
    );
    let gone = 0;
    let lost = 0;
    for (const { got, sentAt, ...row } of sent) {
      if (row.palletId !== palletId) continue;
      const some = piecesIn(got, jobId);
      gone = roundPieces(gone + some);
      lost = roundPieces(lost + piecesIn(row.lost, jobId));
      if (some)
        lastOut.set(jobId, Math.max(sentAt, lastOut.get(jobId) ?? sentAt));
    }
    check(left === gone, `${gone} left on trucks, a line says ${left}`);
    check(
      (missing ?? 0) === lost,
      `${lost} did not arrive, a line says ${missing}`,
    );
  }
  for (const { jobs, pieces } of sent)
    check(
      // None: it came back once, and left without a job.
      !jobs?.length || sum(jobs, (part) => part.pieces) === pieces,
      "what left of the jobs is not what left of the pallet",
    );
  for (const pallet of pallets.values()) {
    const { _id, ofJob, jobs, quantity, retiredAt, retirementKind, noJob } =
      pallet;
    const own = lines.filter(({ palletId }) => palletId === _id);
    check(!own.length || !!ofJob, "a pallet does not know that it has a job");
    check(!ofJob || own.length > 0, "a pallet lost its job");
    check(!noJob || !jobs, "a pallet without a job says whose pieces it has");
    if (own.length && retiredAt === undefined && !noJob)
      check(
        sum(own, ({ pieces }) => pieces) === quantity,
        `${quantity} on a pallet, not all of them of a job`,
      );
    if (!jobs) continue;
    check(
      jobs.length > 1 && withPieces(jobs).length <= MAX_JOBS,
      "too many or few jobs",
    );
    check(
      sum(jobs, ({ pieces }) => pieces) === quantity &&
        jobs.every(({ pieces }) => pieces >= 0),
      `${quantity} on a pallet, its jobs say ${inWords(jobs)}`,
    );
    const jobOf = ({ jobId }: Parts[number]) =>
      state.stockPackJobs.find((job) => job._id === jobId)!;
    const of = jobs.map((part) => {
      check(
        own.some((line) => line.jobId === part.jobId),
        "a job on a pallet has no number there",
      );
      return jobOf(part);
    });
    // One that has nothing on it any more can go to another customer.
    const goesOut = retiredAt === undefined || retirementKind === "SHIPPED";
    check(
      !goesOut ||
        new Set(withPieces(jobs).map((part) => jobOf(part).customerId)).size <
          2,
      "a pallet goes to two customers",
    );
    for (const { jobId, shares } of own)
      check(
        (shares ?? false) ===
          (goesOut && isShared(pallet) && piecesIn(jobs, jobId) > 0),
        "a line does not know whether other jobs are on its pallet",
      );
    check(
      of.every(({ productId }) => productId === pallet.productId),
      "a pallet has two products",
    );
  }
  for (const job of state.stockPackJobs) {
    const own = lines.filter(({ jobId }) => jobId === job._id);
    const sums = {
      here: sum(own, ({ pieces }) => pieces),
      left: sum(own, ({ left }) => left),
      palletsHere: own.filter(({ here }) => here).length,
      palletsLeft: own.filter(({ here, left }) => !here && left > 0).length,
    };
    const missing = sum(own, (line) => line.missing ?? 0);
    check(
      (job.missing ?? 0) === missing,
      `${missing} of a job did not arrive, it says ${job.missing}`,
    );
    for (const [field, is] of Object.entries(sums))
      check(
        job[field as keyof typeof sums] === is,
        `${field} of a job is ${is}, it says ${job[field as keyof typeof sums]}`,
      );
    check(
      job.lastNo >= Math.max(0, ...own.map(({ no }) => no)),
      "a number of a job is given again",
    );
    const packed = sums.here + sums.left > 0;
    check(
      job.lastLeftAt === lastOut.get(job._id),
      `a job last left at ${lastOut.get(job._id)}, it says ${job.lastLeftAt}`,
    );
    const all = sums.left > 0 && sums.left >= job.ordered && sums.here === 0;
    check(
      (job.closedBecause === "ALL_LEFT") === all,
      `all of a job left: ${all}, it is ${job.closedBecause ?? "open"}`,
    );
    check(
      (job.status === "CLOSED") === (job.closedBecause !== undefined),
      "a job is closed for nothing",
    );
    check(
      job.closedBecause !== "CANCELLED" || !packed,
      "a job with pallets is cancelled",
    );
    check(
      job.orderedFirst === undefined || job.ordered < job.orderedFirst,
      "a job was closed with fewer, and has not fewer",
    );
    check(
      job.numberKey !== undefined || job.closedBecause === "CANCELLED",
      "a job lost its number",
    );
  }
  return wrong;
}

const jobsOf = ({ stops = [] }: Truck) =>
  stops.flatMap(({ customerId, jobs }) =>
    jobs.map((job) => ({ ...job, customerId })),
  );
const goingJobs = (truck: Truck) => jobsOf(truck).filter(({ off }) => !off);
const isOpenPlan = ({ stops, status }: Truck) =>
  !!stops && (status === "PLANNED" || status === "LOADING");

/** Trucks with a plan that do not agree with their jobs, or with each other. */
function planMistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  const numbers = new Set<string>();
  const rests = new Set<string>();
  for (const truck of state.stockShipments) {
    const { stops, status, leavesOn, no } = truck;
    if (!stops || status === "CANCELLED") continue;
    check(
      !numbers.has(`${leavesOn} ${no}`),
      "two trucks of a day have a number",
    );
    numbers.add(`${leavesOn} ${no}`);
    const all = jobsOf(truck).map(({ jobId }) => jobId);
    check(new Set(all).size === all.length, "a job is twice on a truck");
    check(
      new Set(stops.map(({ customerId }) => customerId)).size === stops.length,
      "a truck visits a customer twice",
    );
    if (status === "SENT") continue;
    for (const { jobId, customerId, day, pallets } of goingJobs(truck)) {
      const job = state.stockPackJobs.find(({ _id }) => _id === jobId)!;
      check(job.status === "OPEN", "a closed job is still on a plan");
      check(job.customerId === customerId, "a job is at a wrong stop");
      check(
        job.deliveryOn === day || job.deliveryOn === leavesOn,
        `a job of ${job.deliveryOn} is on the truck of ${leavesOn}, planned ${day}`,
      );
      if (pallets !== undefined) continue;
      check(!rests.has(jobId), "two trucks take all that is left of a job");
      rests.add(jobId);
    }
  }
  return wrong;
}

const dates = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
type Sheet = Doc<"finishedGoodsJobScans">;
const isHere = ({ voided, shippedAt }: Sheet) =>
  !voided && shippedAt === undefined;

/** Old sheets and pallets that say the same twice, or lost something. */
function sheetMistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  const jobs = new Map(
    state.stockPackJobs.flatMap((job) =>
      job.numberKey === undefined ? [] : [[job.numberKey, job]],
    ),
  );
  const taken = new Set<string>();
  for (const sheet of state.finishedGoodsJobScans) {
    const { palletId, voided, factoryOrder, factoryQuantity } = sheet;
    const job = jobs.get(numberKey(factoryOrder));
    check(!isHere(sheet) || !job, "a job is on paper and on pallets");
    check(!!voided === !!palletId, "a sheet is void without its pallet");
    if (!palletId) continue;
    check(!taken.has(palletId), "two sheets became one pallet");
    taken.add(palletId);
    const pallet = state.finishedGoodsPallets.find(
      ({ _id }) => _id === palletId,
    )!;
    check(pallet.retirementKind !== "UNDONE", "a sheet went with its pallet");
    check(pallet.packedAt === sheet.createdAt, "a pallet lost its age");
    check(
      state.stockPalletLines.some(
        (line) => line.palletId === palletId && line.jobId === job?._id,
      ),
      "a sheet is a pallet of another job",
    );
    check(!!factoryQuantity, "a sheet lost its pieces");
  }
  return wrong;
}

/**
 * When the pieces of every job on every pallet were packed, followed from
 * change to change. The time goes with the pieces: a part that was split off
 * takes it along, and among pieces of the same job the first one stays.
 */
function packedTimes(start: State) {
  const key = (palletId: string, jobId: string) => `${palletId} ${jobId}`;
  const times = new Map<string, number>();
  /** What the pieces on a pallet had before others were put to them. */
  const old = new Map<string, readonly (readonly [string, number])[]>();
  for (const { palletId, jobId } of start.stockPalletLines)
    times.set(
      key(palletId, jobId),
      start.finishedGoodsPallets.find(({ _id }) => _id === palletId)!.createdAt,
    );
  const isIn = ({ pieces, left }: Doc<"stockPalletLines">) => pieces + left > 0;
  const mistakes = (
    before: State,
    after: State,
    [fn, args]: readonly [unknown, object],
  ): string[] => {
    const { palletId, to, historyId } = args as {
      palletId?: string;
      to?: { palletId?: string };
      historyId?: string;
    };
    const find = (state: State, id: string | undefined) =>
      state.finishedGoodsPallets.find(({ _id }) => _id === id);
    const cameFrom = (jobId: string) => times.get(key(palletId!, jobId))!;
    /** The pallet that a part of came back as this new one. */
    const wasOn = (id: string) =>
      after.stockDispatches
        .flatMap(({ pallets }) => pallets)
        .find(({ short }) => short?.back?.palletId === id)?.palletId;
    for (const line of after.stockPalletLines)
      if (!find(before, line.palletId))
        times.set(
          key(line.palletId, line.jobId),
          fn === arrivals.confirm
            ? times.get(key(wasOn(line.palletId)!, line.jobId))!
            : fn === handling.takePieces
              ? cameFrom(line.jobId)
              : // A pallet that was an old paper sheet is as old as that.
                (after.finishedGoodsJobScans.find(
                  (sheet) => sheet.palletId === line.palletId,
                )?.createdAt ?? Date.now()),
        );
    const merged = after.stockHistory
      .slice(before.stockHistory.length)
      .find(({ text }) => text.key === "pallets.merged");
    if (merged) {
      const target = to!.palletId!;
      const had = partsOn(before, find(before, target)!);
      const came = partsOn(after, find(after, target)!).filter(
        ({ jobId, pieces }) => pieces > piecesIn(had, jobId),
      );
      const there = before.stockPalletLines.filter(
        (line) => line.palletId === target,
      );
      // Also of a part that is empty now: undoing an older change brings its
      // pieces back, with the time they had.
      old.set(
        merged._id,
        there.map(({ jobId }) => {
          const id = key(target, jobId);
          return [id, times.get(id)!];
        }),
      );
      for (const { jobId } of came) {
        const own = there.some((line) => line.jobId === jobId && isIn(line));
        const id = key(target, jobId);
        times.set(
          id,
          Math.min(cameFrom(jobId), own ? times.get(id)! : Infinity),
        );
      }
    }
    const back = after.stockHistory.find(({ _id }) => _id === historyId);
    if (fn === history.undo && back?.undoneAt === Date.now())
      for (const [id, at] of old.get(back._id) ?? []) times.set(id, at);
    return after.stockPackJobs.flatMap((job) => {
      const own = after.stockPalletLines.filter(
        (line) => line.jobId === job._id && isIn(line),
      );
      const first = own.length
        ? Math.min(
            ...own.map((line) => times.get(key(line.palletId, line.jobId))!),
          )
        : undefined;
      return job.firstPackedAt === first
        ? []
        : [
            `${job.number} was packed at ${first}, it says ${job.firstPackedAt}`,
          ];
    });
  };
  /** When the pieces of a job on a pallet were packed, up to the last look. */
  const at = (palletId: string, jobId: string) =>
    times.get(key(palletId, jobId))!;
  return Object.assign(mistakes, { at });
}

/** The list of customers shows the newest open job of each. */
function latestMistakes({
  stockPackJobs,
  customerWarehouseActivity,
}: State): string[] {
  const customers = new Set<string>(
    [...stockPackJobs, ...customerWarehouseActivity].map(
      ({ customerId }) => customerId,
    ),
  );
  return [...customers].flatMap((id) => {
    const newest = stockPackJobs
      .filter(
        ({ customerId, status }) => customerId === id && status === "OPEN",
      )
      .sort((a, b) => a.createdAt - b.createdAt)
      .at(-1);
    const rows = customerWarehouseActivity.filter(
      ({ customerId }) => customerId === id,
    );
    // A row can also be there for their sheets. One that says nothing is not.
    const shown = rows.flatMap(({ latestPalletJob: job, latestJobScanId }) =>
      job ? [job.number] : latestJobScanId ? [] : ["nothing"],
    );
    const wanted = newest ? [newest.number] : [];
    return shown.join() === wanted.join()
      ? []
      : [
          `the latest job is ${wanted.join()}, a customer shows ${shown.join()}`,
        ];
  });
}

const isPacked = ({ packedAt }: Doc<"finishedGoodsPallets">) =>
  packedAt !== undefined;
const isActive = ({ status }: Doc<"finishedGoodsMoves">) =>
  status === "RESERVED" || status === "IN_TRANSIT";
const isHeld = ({ status }: Doc<"finishedGoodsPlacements">) =>
  status !== "RELEASED";

const customerOf = (to: Doc<"stockDispatches">["to"]) =>
  to?.kind === "CUSTOMER" ? to.customerId : undefined;

/** Everything that does not add up, in words. */
function mistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  const byId = <Row extends { readonly _id: string }>(rows: readonly Row[]) =>
    new Map<string, Row>(rows.map((row) => [row._id, row]));
  const pallets = byId(state.finishedGoodsPallets);
  const placements = byId(state.finishedGoodsPlacements);
  const planned = byId(state.stockShipments);
  const active = state.finishedGoodsMoves.filter(isActive);
  const booked = state.stockShipmentPallets.filter((row) => row.active);

  const targets = new Set<string>(active.map((move) => move.targetPlacementId));
  const seats = new Set<string>();
  for (const place of state.finishedGoodsPlacements.filter(isHeld)) {
    const pallet = pallets.get(place.palletId)!;
    check(
      pallet.placementId === place._id || targets.has(place._id),
      "a place is held for nothing",
    );
    check(
      pallet.retiredAt === undefined && pallet.transferId === undefined,
      "a pallet that is not here holds a place",
    );
    const { c, l } = (place as { slot?: { c: number; l: number } }).slot!;
    const seat = [place.locationId, c, l].join("/");
    check(!seats.has(seat), "two pallets have the same position");
    seats.add(seat);
  }

  const book = new Map<string, number>();
  const add = (key: string, amount: number) =>
    book.set(key, (book.get(key) ?? 0) + amount);
  for (const row of state.stockDailyFlow) {
    // Those left the book when they were sent.
    if (row.reason === "LOST_ON_THE_WAY") continue;
    add(`pieces ${row.buildingId} ${row.productId}`, row.pieces);
    add(`pallets ${row.buildingId} ${row.productId}`, row.pallets);
  }

  for (const pallet of pallets.values()) {
    const { _id, quantity, productId, transferId } = pallet;
    const place = placements.get(pallet.placementId ?? "");
    const gone = pallet.retiredAt !== undefined;
    if (pallet.status === "STORED" || pallet.status === "RESERVED")
      check(
        place?.status === pallet.status,
        `a pallet is ${pallet.status}, its place ${place?.status}`,
      );
    else check(!place, "a pallet that waits has a place");
    const buildingId = place?.buildingId ?? pallet.waitingBuildingId;
    if (!gone && !transferId) {
      check(buildingId !== undefined, "a pallet waits nowhere");
      check(quantity > 0, "a pallet has no pieces");
      add(`pieces ${buildingId} ${productId}`, -quantity);
      add(`pallets ${buildingId} ${productId}`, -1);
    }

    const mine = booked.filter((row) => row.palletId === _id);
    check(mine.length < 2, "a pallet is booked twice");
    const [booking] = mine;
    check(
      booking?.shipmentId === pallet.shipmentId,
      "a pallet and its booking disagree",
    );
    if (booking) {
      const shipment = planned.get(booking.shipmentId)!;
      const loading = shipment.status === "LOADING";
      check(
        loading || (shipment.status === "PLANNED" && !shipment.stops),
        "booked for what is not planned",
      );
      check(
        !loading || booking.loadedAt !== undefined,
        "on a truck without a plan, but not loaded",
      );
      check(!gone && !transferId, "a pallet that is not here is booked");
      check(buildingId === shipment.buildingId, "booked in another building");
      check(
        loading || pallet.holdReason === undefined,
        "a pallet on hold is booked for a plan",
      );
      check((booking.pieces ?? 0) <= quantity, "more is booked than there is");
      const goes = booking.pieces ?? quantity;
      if (isShared(pallet) && goes < quantity)
        check(
          loading &&
            goes <=
              (pallet.jobs!.find(({ jobId }) => jobId === booking.jobId)
                ?.pieces ?? 0),
          "a part of a shared pallet is booked, and nobody knows whose",
        );
    }

    const going = active.filter((move) => move.palletId === _id);
    check(going.length < 2, "a pallet has two moves");
    for (const move of going) {
      const from = placements.get(move.sourcePlacementId)!;
      const to = placements.get(move.targetPlacementId)!;
      check(from._id === place?._id, "a move starts where the pallet is not");
      check(
        to.status === "RESERVED",
        "a move goes to a place it does not hold",
      );
      check(from.buildingId === to.buildingId, "a move leaves the building");
    }
  }
  for (const [key, left] of book)
    check(
      Math.abs(left) < 0.001,
      `the book is ${left} ${key.split(" ")[0]} off`,
    );

  for (const { _id, status, lines } of state.stockShipments) {
    if (status !== "PLANNED") continue;
    for (const { productId, unit, quantity } of lines) {
      const own = booked.flatMap(({ shipmentId, palletId, byHand, pieces }) => {
        const pallet = pallets.get(palletId)!;
        return shipmentId === _id && !byHand && pallet.productId === productId
          ? (pieces ?? pallet.quantity)
          : [];
      });
      check(
        (unit === "PIECES"
          ? own.reduce((sum, pieces) => sum + pieces, 0)
          : own.length) <= quantity,
        "a shipment books more than it asks for",
      );
    }
  }
  // A truck without a plan is there exactly as long as something is on it. One
  // with stops waits as long as nothing is.
  const live = state.stockDispatches.filter(
    ({ undoneAt }) => undoneAt === undefined,
  );
  for (const shipment of state.stockShipments) {
    const { _id, status, unplanned, lines, stops } = shipment;
    check(
      !!stops === !!shipment.hasStops && !(stops && unplanned),
      "a truck does not know whether it has stops",
    );
    if (!unplanned && !stops) {
      check(status !== "LOADING", "a plan is a truck without one");
      continue;
    }
    check(
      (status !== "PLANNED" || !!stops) && !lines.length,
      "a truck got a plan",
    );
    const isOn = booked.some(({ shipmentId }) => shipmentId === _id);
    check(status !== "LOADING" || isOn, "an empty truck is still there");
    check(
      status === "LOADING" || !isOn,
      "a truck that is gone still has pallets",
    );
    const sent = live.filter(({ shipmentId }) => shipmentId === _id);
    check(
      (status === "SENT") === sent.length > 0,
      `a truck is ${status} with ${sent.length} delivery notes`,
    );
    check(
      new Set(sent.map(({ to }) => customerOf(to))).size === sent.length,
      "a customer has two delivery notes of one truck",
    );
  }
  check(
    new Set(state.stockDispatches.map(({ number }) => number)).size ===
      state.stockDispatches.length,
    "two delivery notes have one number",
  );
  const onTheWay = new Set<string>(
    state.stockTransfers.flatMap(({ status, palletIds }) =>
      status === "ON_THE_WAY" ? palletIds : [],
    ),
  );
  for (const { _id, transferId } of pallets.values())
    check(
      onTheWay.has(_id) === (transferId !== undefined),
      "a pallet and its transfer disagree",
    );
  const open = new Set<string>(
    state.stockCounts.flatMap(({ _id, status }) =>
      status === "OPEN" || status === "REVIEW" ? _id : [],
    ),
  );
  for (const line of state.stockCountLines)
    check(
      !line.active || open.has(line.countId),
      "an ended count holds a spot",
    );
  return [
    ...new Set([
      ...wrong,
      ...jobMistakes(state),
      ...sheetMistakes(state),
      ...planMistakes(state),
      ...arrivalMistakes(state),
    ]),
  ];
}

type Pallet = Doc<"finishedGoodsPallets">;
type Truck = Doc<"stockShipments">;

/**
 * When each pallet came and went, and so what the charts have to say: once in,
 * and once out if it is gone. It came when it was packed here or first stood
 * on a spot, or at the latest when it left with a truck. One that a customer
 * sent back did leave, and is in once more on the day it came back.
 */
function charts() {
  interface Stay {
    in?: number | undefined;
    out?: number | undefined;
    /** It came back from a customer then. */
    readonly back?: number;
  }
  const stays = new Map<string, Stay[]>();
  const follow = (pallet: Pallet) => {
    const { _id, packedAt, storedAt, retiredAt, retirementKind } = pallet;
    const all = stays.get(_id) ?? [{}];
    stays.set(_id, all);
    const { cameBackAt } = pallet;
    const isIn = retiredAt === undefined;
    if (isIn && cameBackAt !== undefined && cameBackAt !== all.at(-1)!.back)
      all.push({ in: cameBackAt, back: cameBackAt });
    // It did not come back after all.
    if (!isIn && cameBackAt !== all.at(-1)!.back) all.pop();
    let stay = all.at(-1)!;
    if (stay.back !== undefined) {
      stay.out = isIn ? undefined : (stay.out ?? retiredAt);
      return;
    }
    if (retirementKind === "UNDONE") {
      stay.in = stay.out = undefined;
    } else if (retiredAt !== undefined) {
      if (retirementKind === "SHIPPED") stay.in ??= retiredAt;
      if (stay.in !== undefined) stay.out ??= retiredAt;
    } else {
      // Its truck came back, so that is not when it came.
      if (stay.in === stay.out) stay.in = undefined;
      // Found without a place for it: it comes a second time.
      else if (stay.out !== undefined && (packedAt ?? storedAt) === undefined)
        all.push((stay = {}));
      stay.out = undefined;
      stay.in =
        packedAt ??
        (storedAt === undefined ? undefined : (stay.in ?? storedAt));
    }
  };
  return (state: State): string[] => {
    state.finishedGoodsPallets.forEach(follow);
    const days = new Map<string, number>();
    const add = (at: number | undefined, way: string) => {
      if (at === undefined) return;
      const key = `${dates.format(at)} ${way}`;
      days.set(key, (days.get(key) ?? 0) + 1);
    };
    for (const stay of [...stays.values()].flat()) {
      add(stay.in, "in");
      add(stay.out, "out");
    }
    const shown = new Map<string, number>();
    for (const row of state.finishedGoodsDailyStats) {
      if (row.customerId !== undefined) continue;
      shown.set(`${row.businessDate} in`, row.palletsIn ?? 0);
      shown.set(`${row.businessDate} out`, row.palletsOut ?? 0);
    }
    return [...new Set([...days.keys(), ...shown.keys()])].flatMap((key) =>
      (days.get(key) ?? 0) === (shown.get(key) ?? 0)
        ? []
        : [`${key}: ${days.get(key) ?? 0}, the charts say ${shown.get(key)}`],
    );
  };
}

/** What is on a truck: the pallets with their bookings. */
const onTruck = (state: State, id: string) =>
  state.stockShipmentPallets
    .filter((row) => row.active && row.shipmentId === id)
    .map((row) => ({
      row,
      pallet: state.finishedGoodsPallets.find(
        ({ _id }) => _id === row.palletId,
      )!,
    }));
/** Without what every write renews. */
const settled = <Row extends object>(row: Row | undefined) => {
  if (!row) return row;
  const {
    updatedAt: _at,
    updatedByUserId: _by,
    statusChangedAt: _since,
    ...rest
  } = row as Row & Record<string, unknown>;
  return rest;
};

/**
 * What only shows between two moments: how pallets come off a truck, what
 * leaves with it, and that "It has not left" makes it as it was.
 */
function trucksOf() {
  /** Each truck just before it left. */
  const left = new Map<string, State>();
  const madeGone = new Set<string>();
  const isFilled = ({ unplanned, stops, status }: Truck) =>
    (unplanned || stops) && status === "LOADING";
  return (
    before: State,
    after: State,
    [fn, args]: readonly [unknown, object],
  ): string[] => {
    const wrong: string[] = [];
    const check = (right: boolean, text: string) => {
      if (!right) wrong.push(text);
    };
    const { shipmentId, palletIds = [] } = args as {
      shipmentId?: string;
      palletIds?: readonly string[];
    };
    for (const { _id, unplanned, stops, status } of after.stockShipments) {
      const was = before.stockShipments.find((row) => row._id === _id);
      // The evening answer opens a truck for what nobody loaded and sends it
      // at once: there is no filled truck to compare it with.
      if (!was && status === "SENT") madeGone.add(_id);
      if (!(unplanned || stops) || !was) continue;
      // The same with a yes to what a driver said, also on a planned truck.
      if (fn === driverCodes.yes && status === "SENT") {
        if (was.status !== "SENT") left.delete(_id);
        madeGone.add(_id);
        continue;
      }
      if (isFilled(was) && status === "SENT") {
        left.set(_id, before);
        whatLeft(before, after, _id, check);
        continue;
      }
      const seenFilled = left.has(_id) || !madeGone.has(_id);
      if (was.status === "SENT" && status !== "SENT" && seenFilled)
        isAsBefore(left.get(_id)!, after, _id, check);
      if (!isFilled(was)) continue;
      const still = new Set(onTruck(after, _id).map(({ row }) => row._id));
      for (const { row, pallet } of onTruck(before, _id)) {
        if (still.has(row._id)) continue;
        const named =
          fn === loads.takeOff &&
          shipmentId === _id &&
          palletIds.includes(pallet._id);
        // A count that misses it only says that it is on the truck.
        const gone =
          fn !== counts.approve &&
          after.finishedGoodsPallets.find(({ _id }) => _id === pallet._id)!
            .retiredAt !== undefined;
        check(named || gone, "a pallet came off its truck by itself");
      }
    }
    return wrong;
  };
}
type Check = (right: boolean, text: string) => void;

/** One sending for each customer, with what was on the truck for them. */
function whatLeft(before: State, after: State, id: string, check: Check) {
  const expected = new Map<string, string[]>();
  for (const { row, pallet } of onTruck(before, id)) {
    check(pallet.holdReason === undefined, "a pallet on hold left");
    // A job with nothing left on it may have another customer by now.
    const [owner] = withPieces(partsOn(before, pallet));
    const customer =
      before.stockPackJobs.find(({ _id }) => _id === owner?.jobId)
        ?.customerId ?? "";
    const pieces = Math.min(row.pieces ?? pallet.quantity, pallet.quantity);
    const whole = pieces === pallet.quantity;
    const there = withPieces(pallet.jobs ?? []);
    const parts: Parts = whole
      ? there
      : [{ jobId: row.jobId ?? there[0]?.jobId ?? ("" as never), pieces }];
    expected.set(customer, [
      ...(expected.get(customer) ?? []),
      `${pieces} of ${pallet.code} ${pallet.jobs ? inWords(parts) : ""}`,
    ]);
    const now = after.finishedGoodsPallets.find(
      ({ _id }) => _id === pallet._id,
    )!;
    check(
      pieces === pallet.quantity
        ? now.retirementKind === "SHIPPED"
        : now.retiredAt === undefined &&
            now.quantity === roundPieces(pallet.quantity - pieces) &&
            (pallet.jobs ?? []).every(
              ({ jobId, pieces: had }) =>
                now.jobs!.find((part) => part.jobId === jobId)!.pieces ===
                roundPieces(
                  had - (jobId === parts[0]!.jobId ? parts[0]!.pieces : 0),
                ),
            ),
      `${pieces} of ${pallet.quantity} left, ${now.quantity} are here`,
    );
  }
  const sent = after.stockDispatches
    .filter(
      ({ shipmentId, undoneAt }) => shipmentId === id && undoneAt === undefined,
    )
    .map(({ to, pallets }) => [
      customerOf(to) ?? "",
      pallets
        .map(
          ({ pieces, code, jobs }) => `${pieces} of ${code} ${inWords(jobs)}`,
        )
        .sort(),
    ]);
  const inOrder = (rows: unknown[][]) =>
    JSON.stringify(rows.sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)));
  const wanted = [...expected].map(([key, list]) => [key, list.sort()]);
  check(
    inOrder(sent) === inOrder(wanted),
    `the delivery notes are ${inOrder(sent)}, not ${inOrder(wanted)}`,
  );
}

/** The truck did not leave after all. */
function isAsBefore(then: State, now: State, id: string, check: Check) {
  const same = (a: object | undefined, b: object | undefined) =>
    JSON.stringify(Object.entries(settled(a) ?? {}).sort()) ===
    JSON.stringify(Object.entries(settled(b) ?? {}).sort());
  const find = <Row extends { readonly _id: string }>(
    rows: readonly Row[],
    key: string | undefined,
  ) => rows.find(({ _id }) => _id === key);
  // Its plan follows what happened to its jobs meanwhile.
  const truck = ({ stockShipments }: State) => {
    const { stops, no: _no, ...rest } = find(stockShipments, id)!;
    return { ...rest, planned: !!stops };
  };
  check(
    same(truck(then), truck(now)),
    "a truck that came back is not as it was",
  );
  const back = onTruck(now, id);
  for (const { row, pallet } of onTruck(then, id)) {
    const is = back.find((one) => one.row._id === row._id);
    check(same(row, is?.row), "a pallet is not on its truck as before");
    if (!is) continue;
    // Its lot may be on hold since. The rest of a pallet that went in part may
    // stand somewhere else by now.
    const { holdReason: _hold, ...rest } = is.pallet;
    const part = row.pieces !== undefined && row.pieces < pallet.quantity;
    check(
      part
        ? pallet.quantity === rest.quantity &&
            inWords(pallet.jobs) === inWords(rest.jobs)
        : same(pallet, rest),
      "a pallet that came back is not as it was",
    );
    if (!part)
      check(
        same(
          find(then.finishedGoodsPlacements, pallet.placementId),
          find(now.finishedGoodsPlacements, rest.placementId),
        ),
        "a pallet that came back stands somewhere else",
      );
  }
}

/**
 * What only shows between two moments: at a planned truck only its own pallets
 * go on, with "must" the last stop first, and it leaves in the order of its
 * stops.
 */
function planBroken(
  before: State,
  after: State,
  [fn]: readonly [unknown, object],
): string[] {
  const wrong: string[] = [];
  const { plan, order } = flowRules(before.stockSettings[0] ?? null);
  for (const truck of after.stockShipments) {
    const was = before.stockShipments.find(({ _id }) => _id === truck._id);
    if (!truck.stops || !was || plan === "off") continue;
    const going = truck.stops.map(({ jobs }) =>
      jobs.flatMap(({ off, ...job }) => (off ? [] : [job])),
    );
    const stopOf = (pallet: Pallet) =>
      going.findIndex((jobs) =>
        jobs.some(({ jobId }) =>
          withPieces(partsOn(after, pallet)).some((p) => p.jobId === jobId),
        ),
      );
    if (fn === loads.put) {
      const had = new Set(onTruck(before, truck._id).map(({ row }) => row._id));
      const added = onTruck(after, truck._id).filter(
        ({ row }) => !had.has(row._id),
      );
      const stops = added.map(({ pallet }) => stopOf(pallet));
      if (stops.includes(-1)) wrong.push("a pallet of no stop is on a truck");
      const first = stops.length ? Math.min(...stops) : going.length;
      // Of jobs that are all on this truck it is easy to say what is missing.
      const missing = going.slice(first + 1).flatMap((jobs) =>
        jobs.flatMap(({ jobId, pallets }) => {
          const alone = !after.stockShipments.some(
            (other) =>
              other._id !== truck._id &&
              isOpenPlan(other) &&
              goingJobs(other).some((job) => job.jobId === jobId),
          );
          const job = after.stockPackJobs.find(({ _id }) => _id === jobId)!;
          const free = after.finishedGoodsPallets.some(
            (row) =>
              row.retiredAt === undefined &&
              row.holdReason === undefined &&
              row.shipmentId === undefined &&
              withPieces(partsOn(after, row)).some((p) => p.jobId === jobId),
          );
          return alone && pallets === undefined && (free || toMakeOf(job) > 0)
            ? [jobId]
            : [];
        }),
      );
      if (order === "must" && missing.length)
        wrong.push("a pallet went on before one that goes in first");
    }
    if (was.status !== "SENT" && truck.status === "SENT") {
      const had = new Set<string>(before.stockDispatches.map(({ _id }) => _id));
      const visited = after.stockDispatches
        .filter(({ _id }) => !had.has(_id))
        .filter(({ shipmentId }) => shipmentId === truck._id)
        .flatMap(({ to }) =>
          truck.stops!.findIndex(
            ({ customerId, jobs }) =>
              customerId === customerOf(to) && jobs.some(({ off }) => !off),
          ),
        )
        .filter((stop) => stop >= 0);
      if (visited.some((stop, i) => stop < (visited[i - 1] ?? 0)))
        wrong.push("the notes are not in the order of the stops");
    }
  }
  return wrong;
}

/** What has to happen to planned trucks now and then. */
function seenPlans(before: State, after: State): string[] {
  const fresh = after.stockHistory.slice(before.stockHistory.length);
  const undone = after.stockHistory.filter(
    ({ undoneAt }, i) =>
      undoneAt !== undefined &&
      before.stockHistory[i] &&
      before.stockHistory[i].undoneAt === undefined,
  );
  const wrote = (key: string, what?: string) =>
    fresh.some(
      ({ text }) => text.key === key && (!what || text.values["what"] === what),
    );
  const turned = (from: string, to: string) =>
    after.stockShipments.some(
      ({ _id, stops, status }) =>
        stops &&
        status === to &&
        before.stockShipments.find((row) => row._id === _id)?.status === from,
    );
  const open = after.stockShipments.filter(isOpenPlan);
  const planned = open.flatMap((truck) =>
    goingJobs(truck).map(({ jobId }) => jobId),
  );
  return Object.entries({
    "the order of the stops changed": wrote("flows.truckPlanChanged", "ORDER"),
    "the jobs of a truck changed": wrote("flows.truckPlanChanged", "JOBS"),
    "a planned truck got another day": wrote("flows.truckPlanChanged", "DAY"),
    "a planned truck was cancelled": wrote("flows.truckPlanCancelled"),
    "a job left its truck": wrote("flows.planJobOff"),
    "a job came back to its truck": wrote("flows.planJobBack"),
    "a change of a plan was undone": undone.some(
      ({ text }) => text.key === "flows.truckPlanChanged",
    ),
    "a new plan was undone": undone.some(
      ({ text }) => text.key === "flows.truckPlanned",
    ),
    "a cancelled truck goes after all": undone.some(
      ({ text }) => text.key === "flows.truckPlanCancelled",
    ),
    "a planned truck was loaded": turned("PLANNED", "LOADING"),
    "a planned truck was emptied": turned("LOADING", "PLANNED"),
    "a planned truck left": turned("LOADING", "SENT"),
    "a planned truck came back": turned("SENT", "LOADING"),
    "two trucks shared a job": new Set(planned).size < planned.length,
    "a pallet stayed on a truck without its job": open.some((truck) =>
      onTruck(after, truck._id).some(
        ({ pallet }) =>
          !goingJobs(truck).some(({ jobId }) =>
            partsOn(after, pallet).some((part) => part.jobId === jobId),
          ),
      ),
    ),
  }).flatMap(([what, happened]) => (happened ? [what] : []));
}
/** These rules have to say no now and then as well. */
const PLAN_REFUSALS = new Set([
  ...["NOT_THIS_TRUCK", "TOO_EARLY", "JOB_IS_ON", "ON_A_PLAN", "PLAN_FIRST"],
  ...["JOB_ON_OTHER_TRUCK", "TRUCK_HAS_PALLETS", "SHIPMENT_HAS_STOPS"],
]);

/** Only what was finished leaves the business: the rule of the signs is on. */
function unfinishedLeft(before: State, after: State): string[] {
  const had = new Set<string>(before.stockDispatches.map(({ _id }) => _id));
  return after.stockDispatches.flatMap(({ _id, transferId, pallets }) =>
    // To another building of the business it may go: a machine may be there.
    had.has(_id) || transferId
      ? []
      : pallets.flatMap(({ palletId, code }) =>
          before.finishedGoodsPallets.find((row) => row._id === palletId)?.next
            ? [`${code} left, and it was not finished`]
            : [],
        ),
  );
}

/**
 * What only shows between two moments: sheets that become pallets are all of
 * their job, and "undo" makes each of them as it was.
 */
function sheetsOf() {
  const before = new Map<string, Sheet>();
  const plain = (sheet: Sheet) => {
    const { version: _version, ...rest } = settled(sheet) as Sheet;
    return JSON.stringify(Object.entries(rest).sort());
  };
  return (was: State, is: State): string[] =>
    is.finishedGoodsJobScans.flatMap((sheet) => {
      const then = was.finishedGoodsJobScans.find(
        ({ _id }) => _id === sheet._id,
      )!;
      if (sheet.voided && !then.voided) before.set(sheet._id, then);
      return then.voided &&
        !sheet.voided &&
        plain(sheet) !== plain(before.get(sheet._id)!)
        ? ["a sheet that came back is not as it was"]
        : [];
    });
}

/** Only these change how many pieces of a job there are, here and gone. */
const COUNTS_AGAIN = new Set<unknown>([
  ...[packing.full, packing.change, handling.correct, handling.takeOut],
  ...[handling.found, handling.writeOffMissing, counts.approve],
  ...[transfers.arrive, history.undo, packing.machineDone],
]);
/** And taking these back does not either. */
const KEEPS_PIECES = new Set(["pallets.split", "pallets.merged"]);

/** Pieces that change their pallet or leave stay with their job. */
function piecesOfJobs(
  before: State,
  after: State,
  [fn, args]: readonly [unknown, object],
): string[] {
  const { to, historyId } = args as {
    to?: { kind?: string };
    historyId?: string;
  };
  const undone = before.stockHistory.find(({ _id }) => _id === historyId);
  const counted =
    COUNTS_AGAIN.has(fn) &&
    !(
      undone &&
      (undone.kind === "SHIPPED" || KEEPS_PIECES.has(undone.text.key))
    );
  if (counted || (fn === handling.takePieces && to?.kind === "OUT")) return [];
  return after.stockPackJobs.flatMap((job) => {
    const was = before.stockPackJobs.find(({ _id }) => _id === job._id);
    if (!was) {
      const pieces = sum(
        before.finishedGoodsJobScans.filter(
          (sheet) =>
            isHere(sheet) && numberKey(sheet.factoryOrder) === job.numberKey,
        ),
        ({ factoryQuantity }) => factoryQuantity!,
      );
      return fn === jobsFromSheets.convert && packedOf(job) === pieces
        ? []
        : [`${pieces} pieces on sheets became ${packedOf(job)}`];
    }
    // Pieces that did not arrive are still told apart.
    const all = (row: typeof job) =>
      roundPieces(packedOf(row) + (row.missing ?? 0));
    return all(job) === all(was)
      ? []
      : [`${all(was)} pieces of ${job.number} became ${all(job)}`];
  });
}

/**
 * Time only passes between two changes, as in the real database, and for a seed
 * always the same: who is older decides which pallets a truck takes. A run
 * goes on past midnight.
 */
const START = Date.parse("2026-12-28T08:00:00+07:00");
const BETWEEN = 20 * 60_000;
afterEach(() => void vi.useRealTimers());

const day = (days: number) => dates.format(Date.now() + days * DAY);

const ordered = (state: State) =>
  state.stockPackJobs.map((job) => `${job.ordered} ${job.orderedFirst}`);
const revs = (state: State) =>
  state.stockPackJobs.map(({ updatedAt }) => updatedAt);
/** Its sheets came back, so nobody can save it any more. */
const takenBack = (before: State, after: State, at: number) =>
  after.stockPackJobs[at]!.closedBecause === "CANCELLED" &&
  before.stockPackJobs[at]!.closedBecause !== "CANCELLED";

/** What has to happen to jobs now and then, or their rules are not tried. */
function seen(before: State, after: State): string[] {
  const closed = ({ stockPackJobs }: State, why: string) =>
    stockPackJobs.filter(({ closedBecause }) => closedBecause === why).length;
  const left = (state: State) => sum(state.stockPalletLines, (row) => row.left);
  const late = (state: State) =>
    sum(state.finishedGoodsDailyStats, (row) => row.shippedLate);
  const trucks = ({ stockShipments }: State, status: string) =>
    stockShipments.filter((row) => row.unplanned && row.status === status);
  const gone = trucks(after, "SENT").length - trucks(before, "SENT").length;
  const find = (state: State, id: string) =>
    state.finishedGoodsPallets.find(({ _id }) => _id === id);
  /** When it was first packed, as it said before. */
  const packedAt = (id: string) =>
    before.stockPackJobs.find(({ _id }) => _id === id)?.firstPackedAt ?? NaN;
  /** It left at this time, and before it said a later one. */
  const earlier = (
    rows: readonly {
      readonly _id: string;
      readonly lastLeftAt?: number;
      readonly leftAt?: number;
    }[],
    id: string,
    at: number | undefined,
  ) => {
    const was = rows.find(({ _id }) => _id === id);
    return at !== undefined && at < (was?.lastLeftAt ?? was?.leftAt ?? at);
  };
  /** What was on a truck, before and after this. */
  const onIt = trucks(before, "LOADING").flatMap(({ _id }) =>
    onTruck(before, _id).map(({ pallet }) => ({
      was: pallet,
      is: find(after, pallet._id)!,
    })),
  );
  const fresh = after.stockHistory.slice(before.stockHistory.length);
  const undone = after.stockHistory.filter(
    ({ undoneAt }, i) =>
      undoneAt !== undefined &&
      before.stockHistory[i] &&
      before.stockHistory[i].undoneAt === undefined,
  );
  /** The pallets of a change like this that jobs shared, before or after it. */
  const shared = (
    entries: readonly Doc<"stockHistory">[],
    is: (entry: Doc<"stockHistory">) => boolean,
  ) =>
    entries.filter(is).flatMap(({ palletIds }) =>
      palletIds.flatMap((id) => {
        const [was, now] = [find(before, id), find(after, id)];
        return [was, now].some((row) => row && isShared(row))
          ? [{ was, now }]
          : [];
      }),
    );
  const about = (key: string) => (entry: Doc<"stockHistory">) =>
    entry.text.key === key;
  const shipped = ({ kind }: Doc<"stockHistory">) => kind === "SHIPPED";
  return Object.entries({
    "sheets became pallets": fresh.some(({ fromSheets }) => fromSheets),
    "sheets in two buildings became pallets":
      fresh.filter(({ fromSheets }) => fromSheets).length > 1,
    "the rest of a job became pallets":
      fresh.some(({ fromSheets }) => fromSheets) &&
      after.stockPackJobs.some(
        ({ numberKey: key, source }) =>
          source === "SHEET" &&
          after.finishedGoodsJobScans.some(
            ({ factoryOrder, shippedAt }) =>
              shippedAt !== undefined && numberKey(factoryOrder) === key,
          ),
      ),
    "and the sheets came back": undone.some(({ fromSheets }) => fromSheets),
    "jobs were packed on one pallet":
      shared(fresh, about("pallets.packedShared")).length > 0,
    "that was undone": shared(undone, about("pallets.packedShared")).length > 0,
    "four jobs were packed on one pallet": shared(
      fresh,
      about("pallets.packedShared"),
    ).some(({ now }) => now!.jobs!.length === MAX_JOBS),
    "pallets of two jobs were put together": shared(
      fresh,
      about("pallets.merged"),
    ).some(
      ({ was, now }) => (was?.jobs?.length ?? 1) < (now?.jobs?.length ?? 1),
    ),
    "and taken apart again": shared(undone, about("pallets.merged")).some(
      ({ was, now }) => (was?.jobs?.length ?? 1) > (now?.jobs?.length ?? 1),
    ),
    "a shared pallet was split":
      shared(fresh, about("pallets.split")).length > 0,
    "and that was undone": shared(undone, about("pallets.split")).length > 0,
    "a shared pallet was counted again at the bay":
      shared(fresh, about("pallets.recountedShared")).length > 0,
    "a shared pallet was corrected":
      shared(fresh, about("pallets.correctedShared")).length > 0,
    "and the correction was undone":
      shared(undone, about("pallets.correctedShared")).length > 0,
    "a shared pallet left whole": shared(fresh, shipped).some(
      ({ now }) => now!.retirementKind === "SHIPPED",
    ),
    "a shared pallet came back": shared(undone, shipped).some(
      ({ was }) => was!.retirementKind === "SHIPPED",
    ),
    "a part of a shared pallet left": shared(fresh, shipped).some(
      ({ now }) => now!.retiredAt === undefined,
    ),
    "a part of a shared pallet came back": shared(undone, shipped).some(
      ({ was }) => was!.retiredAt === undefined,
    ),
    "one job was done with a pallet, another was not": shared(
      fresh,
      shipped,
    ).some(({ was }) => {
      const states = withPieces(was!.jobs!).map(
        ({ jobId }) =>
          after.stockPackJobs.find(({ _id }) => _id === jobId)!.status,
      );
      return states.includes("OPEN") && states.includes("CLOSED");
    }),
    "a shared pallet was lost": after.finishedGoodsPallets.some(
      (row) =>
        isShared(row) &&
        row.retirementKind === "MISSING" &&
        find(before, row._id)?.retiredAt === undefined,
    ),
    "a shared pallet was found": after.finishedGoodsPallets.some(
      (row) =>
        isShared(row) &&
        row.retiredAt === undefined &&
        find(before, row._id)?.retirementKind === "MISSING",
    ),
    "all of a job left": closed(after, "ALL_LEFT") > closed(before, "ALL_LEFT"),
    "a job was cancelled":
      closed(after, "CANCELLED") > closed(before, "CANCELLED"),
    "a job opened again":
      closed(after, "ALL_LEFT") < closed(before, "ALL_LEFT") &&
      left(after) < left(before),
    "a job that had left got another day": after.stockPackJobs.some(
      ({ _id, deliveryOn, closedBecause }) =>
        closedBecause === "ALL_LEFT" &&
        before.stockPackJobs.some(
          (was) =>
            was._id === _id &&
            was.closedBecause === "ALL_LEFT" &&
            was.deliveryOn !== deliveryOn,
        ),
    ),
    "a job left late": late(after) > late(before),
    "a day that was over was put right": before.finishedGoodsDailyStats.some(
      ({ _id, businessDate, customerId, jobsShipped }) =>
        customerId === undefined &&
        businessDate < day(0) &&
        jobsShipped >
          (after.finishedGoodsDailyStats.find((row) => row._id === _id)
            ?.jobsShipped ?? 0),
    ),
    "a job was first packed with a later pallet": after.stockPackJobs.some(
      ({ _id, firstPackedAt: at }) => at !== undefined && at > packedAt(_id),
    ),
    "a job was first packed with an earlier pallet": after.stockPackJobs.some(
      ({ _id, firstPackedAt: at }) => at !== undefined && at < packedAt(_id),
    ),
    "a job last left with an earlier truck again": after.stockPackJobs.some(
      ({ _id, lastLeftAt }) => earlier(before.stockPackJobs, _id, lastLeftAt),
    ),
    [ONLY_LONG]: after.stockPalletLines.some(({ _id, leftAt }) =>
      earlier(before.stockPalletLines, _id, leftAt),
    ),
    "the evening question sent a truck":
      after.stockDayChecks.some(({ historyIds }) => historyIds.length) &&
      !before.stockDayChecks.length,
    "the evening answer was taken back":
      after.stockDayChecks.length < before.stockDayChecks.length,
    "a part of a pallet left": after.stockPalletLines.some(
      ({ here, left }) => here && left > 0,
    ),
    "a part of a pallet came back": after.stockPalletLines.some(
      ({ _id, here, left }) =>
        here &&
        before.stockPalletLines.some(
          (was) => was._id === _id && was.here && was.left > left,
        ),
    ),
    "jobs that share a pallet got another customer":
      after.stockPalletLines.some(
        ({ jobId, shares }) =>
          shares &&
          after.stockPackJobs.find(({ _id }) => _id === jobId)!.customerId !==
            before.stockPackJobs.find(({ _id }) => _id === jobId)!.customerId,
      ),
    "a job that was done has nothing on a pallet after all": fresh.some(
      ({ openedJobs }) => openedJobs,
    ),
    "and that was undone too": undone.some(({ openedJobs }) => openedJobs),
    "a job of a shared pallet was done with it":
      shared(fresh, ({ endedJob }) => endedJob !== undefined).length > 0,
    "a job was closed short": after.stockPackJobs.some(
      ({ orderedFirst }) => orderedFirst !== undefined,
    ),
    "a job was done with its last pallet": after.stockHistory.some(
      ({ endedJob, undoneAt }) => endedJob && undoneAt === undefined,
    ),
    "a job went on after its last pallet": after.stockHistory.some(
      ({ endedJob, undoneAt }) => endedJob && undoneAt !== undefined,
    ),
    "a pallet was undone": after.stockPalletLines.some(
      ({ palletId }) =>
        after.finishedGoodsPallets.find(({ _id }) => _id === palletId)
          ?.retirementKind === "UNDONE",
    ),
    "a truck without a plan left": gone > 0,
    "a truck without a plan came back": gone < 0,
    "a truck without a plan took a part":
      gone > 0 &&
      after.stockPalletLines.some(
        ({ _id, here, left }) =>
          here &&
          before.stockPalletLines.some(
            (was) => was._id === _id && was.left < left,
          ),
      ),
    "a pallet on a truck was put on hold": onIt.some(
      ({ was, is }) => !was.holdReason && is.holdReason,
    ),
    "a pallet on a truck was released": onIt.some(
      ({ was, is }) => was.holdReason && !is.holdReason,
    ),
    "a pallet on a truck was taken out of the stock": onIt.some(
      ({ is }) => is.retirementKind && is.retirementKind !== "SHIPPED",
    ),
    "a pallet that was taken out is on its truck again": trucks(
      after,
      "LOADING",
    ).some(({ _id }) =>
      onTruck(after, _id).some(({ pallet }) => {
        const was = find(before, pallet._id)?.retirementKind;
        return was !== undefined && was !== "SHIPPED";
      }),
    ),
    "a count missed a pallet on a truck": before.stockCounts.some(
      ({ _id, status }) =>
        status === "REVIEW" &&
        after.stockCounts.find((row) => row._id === _id)?.status === "DONE" &&
        before.stockCountLines.some(
          (line) =>
            line.countId === _id &&
            onIt.some(({ is }) => line.missing.includes(is._id)),
        ),
    ),
    "an empty truck was filled again":
      trucks(after, "CANCELLED").length < trucks(before, "CANCELLED").length,
    "a pallet came back on hold": after.finishedGoodsPallets.some(
      ({ _id, holdReason }) =>
        holdReason && find(before, _id)?.retirementKind === "SHIPPED",
    ),
  }).flatMap(([what, happened]) => (happened ? [what] : []));
}

/** How often it is done, and what. Without the second there is nothing to do. */
type Choice = readonly [
  often: number,
  step: readonly [fn: unknown, args: object] | false | undefined,
];

/**
 * What holds for the waiting area at the door, which takes three pallets in
 * this world: no more stand there, and none that waits for nothing came there.
 */
function waitingBroken(
  before: State,
  after: State,
  [fn, args]: readonly [unknown, object],
  area: string,
  written: boolean,
): string[] {
  const wrong: string[] = [];
  const there = (state: State) =>
    state.finishedGoodsPlacements
      .filter(isHeld)
      .filter(({ locationId }) => locationId === area)
      .map(({ palletId }) => palletId as string);
  const [was, now] = [there(before), there(after)];
  if (now.length > 3) wrong.push("the waiting area holds more than fits");
  for (const pallet of after.finishedGoodsPallets) {
    const { _id, fetched, shipmentId, retiredAt, transferId, status } = pallet;
    if (retiredAt !== undefined || transferId !== undefined) continue;
    if (fetched && (status !== "STORED" || !now.includes(_id)))
      wrong.push("a pallet waits at the door and does not stand there");
    if (now.includes(_id) && !was.includes(_id) && fn !== history.undo)
      if (!fetched && !shipmentId)
        wrong.push("a pallet that waits for nothing came to the door");
  }
  if (fn === fetching.fetch && written) {
    const { palletId } = args as { palletId: string };
    const pallet = after.finishedGoodsPallets.find(
      ({ _id }) => _id === palletId,
    )!;
    const places = after.stockSettings[0]?.waitPlaces ?? 9;
    if (now.length > was.length && now.length > places)
      wrong.push("more was fetched than the setting allows");
    if (!now.includes(palletId) && !pallet.shipmentId)
      wrong.push("a fetched pallet is neither at the door nor on the truck");
    const earlier = before.finishedGoodsPallets.find(
      ({ _id }) => _id === palletId,
    );
    const rules = after.stockSettings[0] as { flow?: { store?: string } };
    if (rules?.flow?.store === "must" && earlier!.status !== "STORED")
      wrong.push("one without a spot was fetched where storing is a must");
  }
  return wrong;
}

/** What happened at the waiting area, so that a run is known to get there. */
function seenFetching(
  before: State,
  after: State,
  [fn, args]: readonly [unknown, object],
  answer: string,
): string[] {
  if (answer !== "written")
    return answer === "FETCH_FIRST" ? ["FETCH_FIRST"] : [];
  const find = (state: State, id: string) =>
    state.finishedGoodsPallets.find(({ _id }) => _id === id);
  const fetched = after.finishedGoodsPallets.filter(({ fetched }) => fetched);
  const left = before.finishedGoodsPallets.filter(
    ({ _id, fetched }) => fetched && !find(after, _id)!.fetched,
  );
  const { palletId } = args as { palletId?: string };
  return [
    ...(fn === fetching.fetch && palletId
      ? find(after, palletId)!.shipmentId
        ? ["a pallet was fetched straight onto the truck"]
        : ["a pallet was fetched"]
      : []),
    ...(fn === problems.report ? ["a pallet was not there"] : []),
    ...(fn === loads.put && left.length
      ? ["a pallet was loaded from the waiting area"]
      : []),
    ...(fn === handling.putAway && left.length
      ? ["a fetched pallet got a spot again"]
      : []),
    ...(fn === history.undo &&
    before.finishedGoodsPallets.some(
      ({ _id, fetched }) => fetched && !find(after, _id)?.fetched,
    )
      ? ["a fetch was undone"]
      : []),
    ...(fetched.length >= 3 ? ["the waiting area was full"] : []),
  ];
}

/** What a truck says when it does not take a pallet. */
const TRUCK_REFUSALS = [
  "TOO_EARLY",
  "JOB_IS_ON",
  "NOT_THIS_TRUCK",
  "PLAN_FIRST",
  "PALLET_NOT_IN_A_SPOT",
  "PALLET_ON_HOLD",
  "PALLET_NOT_FINISHED",
  "PALLET_EXPIRED",
];

/** The first of a fetch list: the page asks for a scan of this one. */
interface First {
  /** What somebody says yes to. Where they are only asked, that is no refusal. */
  readonly anyway?: readonly string[];
  readonly truckId: string;
  readonly buildingId: string;
  readonly palletId: string;
}

/**
 * The first of each truck's list, and what is wrong with it: one that goes
 * straight on the truck must not have pallets of later stops still to go in,
 * where their order is a must, as the loading page itself counts them.
 */
async function firstsOf(
  world: Awaited<ReturnType<typeof createStockWorld>>,
  state: State,
) {
  const { warehouseId } = world;
  const read = async <Page>(fn: unknown, args: object) =>
    (
      (await call(world, fn, { warehouseId, today: day(0), ...args })) as {
        value: Page;
      }
    ).value;
  const firsts: First[] = [];
  const wrong: string[] = [];
  let waits = false;
  for (const truck of state.stockShipments.filter(isOpenPlan)) {
    const page = await read<{
      kind: string;
      order: string;
      truckWaits: object | null;
      list: { id: string; stop: number; straight: boolean }[];
    }>(fetching.screen, { truckId: truck._id });
    if (page.kind !== "ready") continue;
    const [first] = page.list;
    if (page.truckWaits) waits = true;
    if (!first || page.truckWaits) continue;
    firsts.push({
      truckId: truck._id,
      buildingId: truck.buildingId,
      palletId: first.id,
    });
    if (!first.straight || page.order !== "must") continue;
    const { plan } = await read<{ plan: { stops: { waiting: number }[] } }>(
      loads.screen,
      { buildingId: truck.buildingId, shipmentId: truck._id },
    );
    const later = plan.stops.slice(first.stop);
    if (later.some(({ waiting }) => waiting > 0))
      wrong.push("the truck would refuse the first of the fetch list");
  }
  return { firsts, wrong, waits };
}

async function work(
  seed: number,
  happened: Set<string>,
  planning = false,
  atTheDoor = false,
  /** Another system sends jobs too, and takes an import back. */
  importing = false,
  withDrivers = false,
) {
  const chances = chance(seed);
  const { below, likely, one, some } = chances;
  vi.setSystemTime(START);
  const world = await createStockWorld();
  const { warehouseId, buildingId, otherBuildingId, places, products } = world;
  let requests = 0;
  /** "written", or the code of the refusal. */
  const run = async (fn: unknown, args: object): Promise<string> => {
    const all = { warehouseId, requestId: `r-${++requests}`, ...args };
    vi.setSystemTime(START + requests * BETWEEN);
    try {
      const answer = (await call(world, fn, all)) as {
        ok: boolean;
        value: { written: boolean; error: { code: string } };
      };
      if (!answer.ok) return "denied";
      return answer.value.written ? "written" : answer.value.error.code;
    } catch (error) {
      const { data } = error as { data?: { code: string } };
      // Those are faults in the code, not answers somebody can get.
      if (!data || FAULTS.has(data.code)) throw error;
      return data.code;
    }
  };
  for (const [pieces, code] of [
    [100, "F1"],
    [50, "F2"],
  ] as const)
    await run(handling.addPallets, {
      buildingId,
      productId: products.film,
      pieces: pieces * 3,
      piecesPerPallet: pieces,
      lot: { code },
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
    });
  await usualPallet(world, products.film);
  // Several jobs of one product, so that a truck takes pallets of all of them.
  // All but one are of one customer, so they can share a pallet.
  let siam: Doc<"stockPackJobs">["customerId"] | undefined;
  for (const [number, ordered, days] of [
    ["FO-1", 250, 1],
    ["FO-2", 100, 2],
    ["FO-3", 400, 0],
    ["FO-4", 60, 2],
    ["FO-5", 90, -1],
    ["FO-6", 120, 1],
  ] as const) {
    const jobId = await insertPackJob(world, number, {
      ordered,
      perPallet: 100,
      productId: products.film,
      deliveryOn: day(days),
      ...(siam && number !== "FO-3" ? { customerId: siam } : {}),
    });
    siam ??= (await world.get(jobId))!.customerId;
  }
  if (planning) {
    // More customers, so that a truck has several stops.
    let hana: typeof siam;
    for (const [number, ordered, days] of [
      ["FO-31", 200, 0],
      ["FO-32", 150, 1],
      ["FO-33", 200, 0],
    ] as const) {
      const jobId = await insertPackJob(world, number, {
        ...{ ordered, perPallet: 100, productId: products.film },
        deliveryOn: day(days),
        ...(hana && number === "FO-32" ? { customerId: hana } : {}),
      });
      hana ??= (await world.get(jobId))!.customerId;
      for (let i = 0; i < 2; i++)
        if (likely(0.7))
          await run(packing.full, { buildingId, jobId, pieces: ordered / 2 });
    }
    await run(settings.save, {
      set: {
        flow: {
          plan: one(["skip", "skip", "must"]),
          order: one(["off", "skip", "must"]),
        },
      },
    });
  }
  if (atTheDoor) {
    // A small door and a fixed order, so that trucks wait for later stops.
    await run(settings.save, {
      set: {
        flow: {
          fetch: one(["skip", "skip", "must"]),
          store: one(["skip", "skip", "skip", "must"]),
          order: one(["off", "skip", "must", "must"]),
        },
        waitPlaces: one([1, 2, 9]),
      },
    });
  }
  // They were not made by a command, which would have done this.
  const made = await world.rows("stockPackJobs");
  await world.t.run((ctx) =>
    refreshLatestPalletJobs(
      createTenantDocumentAccess(
        { orgId: world.orgA, requestId: "made" },
        createMutationTenantStorage(ctx, "made"),
      ),
      made,
    ),
  );
  // The rest of some jobs stands together, mostly before anything else happens.
  const [first, ...others] = (await world.rows("stockPackJobs")).filter(
    ({ customerId }) => customerId === siam,
  );
  for (const also of [others.slice(0, 1), others.slice(1, MAX_JOBS)])
    if (likely(0.7))
      await run(packing.full, {
        buildingId,
        jobId: first!._id,
        pieces: 40,
        also: also.map(({ _id }) => ({ jobId: _id, pieces: 20 })),
      });
  // Two jobs are still on old sheets, one of them in two buildings.
  const customer = (await world.get(siam!))!.name;
  for (const [number, quantity, stands] of [
    ["FO-7", 120, ["A01", "A02", "SH1"]],
    ["FO-8", 150, ["B01", "A02"]],
  ] as const)
    for (const [i, at] of stands.entries()) {
      vi.setSystemTime(START - (i + 1) * DAY);
      await call(world, jobScans.saveJobScans, {
        ...{ warehouseId, requestId: `${number}-${i}`, locationText: at },
        location: { locationId: places[at].id },
        items: [
          {
            ...{ factoryOrder: number, customer, quantity },
            ...{ productBarcodeText: "FILM", factoryQuantity: 40 },
            deliveryDate: day(i + 2)
              .split("-")
              .reverse()
              .join("/"),
            source: "MANUAL",
          },
        ],
      });
    }
  // Mostly people say what arrived, in some places they must.
  await run(settings.save, {
    set: { flow: { arrive: one(["off", "skip", "skip", "must"]) } },
  });
  // The evening question comes at noon here, so that a run gets to it.
  await run(dayChecks.saveSettings, { set: { hour: 12 } });
  const spots = (["A01", "A02", "SH1", "OUT", "B01"] as const).map(
    (code) => places[code].id,
  );
  // Most work is about pallets that have a place.
  for (const { _id } of await world.rows("finishedGoodsPallets"))
    if (likely(0.8))
      await run(handling.putAway, {
        buildingId,
        locationId: one(spots.slice(0, 3)),
        palletIds: [_id],
        how: "PLACE",
      });

  const drivers = withDrivers ? await driverWork(world, chances, STEPS) : null;
  const lotIds = (await world.rows("stockLots")).map(({ _id }) => _id);
  const actions = (state: State): Choice[] => {
    const here = state.finishedGoodsPallets.filter(
      (row) => row.retiredAt === undefined && row.transferId === undefined,
    );
    const buildingWith = (row: Doc<"finishedGoodsPallets">) =>
      state.finishedGoodsPlacements.find(({ _id }) => _id === row.placementId)
        ?.buildingId ?? row.waitingBuildingId;
    const packed = one(here.filter(isPacked));
    const pallet = (likely(0.4) && packed) || one(here);
    const at = { buildingId: pallet ? buildingWith(pallet)! : buildingId };
    const palletIds = some(
      here.filter((row) => buildingWith(row) === at.buildingId),
      2,
    ).map(({ _id }) => _id);
    const group = { ...at, palletIds };
    const locationId =
      at.buildingId === buildingId ? one(spots.slice(0, 4))! : places.B01.id;
    const move = one(state.finishedGoodsMoves.filter(isActive));
    const moving = move && {
      buildingId: state.finishedGoodsPlacements.find(
        ({ _id }) => _id === move.sourcePlacementId,
      )!.buildingId,
      palletIds: [move.palletId],
    };
    const shipment = one(
      state.stockShipments.filter(({ status }) => status === "PLANNED"),
    );
    const bookings = state.stockShipmentPallets.filter(
      (row) => row.active && row.shipmentId === shipment?._id,
    );
    const transfer = one(
      state.stockTransfers.filter(({ status }) => status === "ON_THE_WAY"),
    );
    const dispatch = one(
      state.stockDispatches.filter(({ transferId }) => !transferId),
    );
    const sent = dispatch && one(dispatch.pallets);
    const line = one(state.stockCountLines.filter((row) => row.active));
    const standsAt = (locationId: string) =>
      state.finishedGoodsPlacements.flatMap((row) =>
        row.status === "STORED" && row.locationId === locationId
          ? [row.palletId]
          : [],
      );
    const count = one(
      state.stockCounts.filter(
        ({ status }) => status === "OPEN" || status === "REVIEW",
      ),
    );
    const lost = state.finishedGoodsPallets.filter(
      ({ retirementKind }) => retirementKind === "MISSING",
    );
    const missing = (likely(0.6) && one(lost.filter(isPacked))) || one(lost);
    const lostShared = one(lost.filter(isShared));
    const undoable = state.stockHistory.filter(
      ({ undoId, undoneAt }) => undoId && undoneAt === undefined,
    );
    // First what kind of change: putting away would hide all others.
    const kind = one([...new Set(undoable.map(({ text }) => text.key))]);
    const change = one(undoable.filter(({ text }) => text.key === kind));
    const sharing = new Set<string>(
      state.finishedGoodsPallets.flatMap(({ _id, jobs }) => (jobs ? _id : [])),
    );
    const aboutShared = undoable.filter(
      ({ kind, palletIds }) =>
        (kind === "CORRECTED" || kind === "SHIPPED" || kind === "RECEIVED") &&
        palletIds.some((id) => sharing.has(id)),
    );
    const sharedKind = one([
      ...new Set(aboutShared.map((row) => row.text.key)),
    ]);
    // Mostly the last one, which nothing else was built on.
    const sharedChange = aboutShared
      .filter(({ text }) => likely(0.6) || text.key === sharedKind)
      .at(-1);
    // Pallets that were put together, before anything else happens to them.
    const merged = aboutShared
      .filter(({ text }) => text.key === "pallets.merged")
      .at(-1);
    const split = aboutShared
      .filter(({ text }) => text.key === "pallets.split")
      .at(-1);
    // Pieces go back to their pallet only before anything else happens.
    const moved = undoable
      .slice(-1)
      .find(
        ({ text, palletIds }) =>
          KEEPS_PIECES.has(text.key) && palletIds.some((id) => sharing.has(id)),
      );
    // The truck comes back, or it was the wrong one.
    const trucks = undoable.filter(({ kind }) => kind === "SHIPPED");
    const truck = trucks.at(-1);
    const parts = new Set(
      state.stockPalletLines
        .filter((row) => row.here && row.left > 0)
        .map(({ palletId }) => palletId),
    );
    const partly = one(
      trucks.filter(({ palletIds }) => palletIds.some((id) => parts.has(id))),
    );
    // Its lot may be on hold since it left.
    const ofLot = new Set(
      state.finishedGoodsPallets.flatMap(({ _id, lotId }) =>
        lotId ? [_id] : [],
      ),
    );
    const lotTruck = trucks
      .filter(({ palletIds }) => palletIds.some((id) => ofLot.has(id)))
      .at(-1);
    const ended = one(undoable.filter(({ endedJob }) => endedJob));
    const opened = undoable.filter(({ openedJobs }) => openedJobs).at(-1);
    const load = one(
      state.stockShipments.filter(({ status }) => status === "LOADING"),
    );
    const loaded = state.stockShipmentPallets
      .filter((row) => row.active && row.shipmentId === load?._id)
      .map(({ palletId }) => palletId);
    const left = one(
      state.stockShipments.filter(
        ({ unplanned, status }) => unplanned && status === "SENT",
      ),
    );
    const emptied = one(
      state.stockShipments.filter(
        ({ unplanned, status }) => unplanned && status === "CANCELLED",
      ),
    );
    // What was done to pallets while they were on a truck, or since.
    const wasOn = new Set<string>(
      state.stockShipmentPallets
        .filter((row) => row.loadedAt !== undefined)
        .map(({ palletId }) => palletId),
    );
    const chained = one(
      undoable
        .filter(
          ({ kind, palletIds }) =>
            kind !== "SHIPPED" && palletIds.some((id) => wasOn.has(id)),
        )
        .slice(-6),
    );
    const heldOn = here.filter(
      (row) => loaded.includes(row._id) && row.holdReason !== undefined,
    );
    /** On this truck, or shared by jobs: those are often not found. */
    const mayMiss = (id: Pallet["_id"]) =>
      loaded.includes(id) || sharing.has(id);
    const standing = state.finishedGoodsPlacements.filter(
      (row) => row.status === "STORED" && mayMiss(row.palletId),
    );
    const looked = one(standing);
    // Whoever counts such a spot finds it empty.
    const missed = one(
      state.stockCountLines.flatMap((row) => {
        const missing = standing.flatMap(({ locationId, palletId }) =>
          locationId === row.locationId ? [palletId] : [],
        );
        return row.active && row.status !== "COUNTED" && missing.length
          ? [{ ...row, missing }]
          : [];
      }),
    );
    const missedIn = state.stockCounts.find(({ _id }) =>
      state.stockCountLines.some(
        (row) => row.active && row.countId === _id && row.missing.some(mayMiss),
      ),
    );
    const approval = (countId: string) => ({
      countId,
      reasons: state.stockCountLines
        .filter((row) => row.countId === countId)
        .map(({ locationId }) => ({ locationId, reason: "NOT_KNOWN" })),
    });
    const sheet = one(state.finishedGoodsJobScans.filter(isHere));
    const sameJob = state.finishedGoodsJobScans.filter(
      ({ factoryOrder, voided }) =>
        factoryOrder === sheet?.factoryOrder && !voided,
    );
    const onPaper = sameJob.filter(isHere);
    const onSheets = (sheets: readonly Sheet[]) =>
      sum(sheets, ({ factoryQuantity }) => factoryQuantity!);
    const fromSheets = one(
      undoable.filter(({ fromSheets }) => fromSheets !== undefined),
    );
    const lot = one(lotIds);
    // Its goods come back on hold, when their truck does.
    const lotAway = one(
      state.finishedGoodsPallets.flatMap(({ retirementKind, lotId }) =>
        retirementKind === "SHIPPED" && lotId ? [lotId] : [],
      ),
    );
    // Any pallet, also one that is taken: then it is refused.
    const toLoad = () => ({
      ...at,
      ...(load && likely(0.8) ? { shipmentId: load._id } : {}),
      anyway: likely(0.9) ? ["SAME_COLOUR", "OTHER_DAY"] : [],
      ...(likely(0.3) ? { scanned: true } : {}),
    });
    const job = one(state.stockPackJobs);
    const imported = importing ? one(state.stockJobImports) : undefined;
    const onJob = job && { jobId: job._id, rev: job.updatedAt };
    const gone = state.stockPackJobs.find(
      ({ closedBecause }) => closedBecause === "ALL_LEFT",
    );
    const begun = one(
      state.stockPackJobs.filter(
        (row) => row.here + row.left > 0 && toMakeOf(row) > 0,
      ),
    );
    // Trucks take the oldest first, and pallets of a job are the newest: one
    // that takes nearly everything takes only a part of the last of them.
    const free = sum(
      here.filter(
        (row) =>
          row.status === "STORED" &&
          !row.shipmentId &&
          row.holdReason === undefined &&
          buildingWith(row) === at.buildingId,
      ),
      ({ quantity }) => quantity,
    );
    const waiting = some(
      here.filter(
        (row) => !row.placementId && row.waitingBuildingId === buildingId,
      ),
      2,
    );
    // A job is only done once its pallets were stored, booked and sent.
    const waits = one(here.filter((row) => isPacked(row) && !row.placementId));
    const stored = some(
      here.filter(
        (row) =>
          isPacked(row) &&
          row.status === "STORED" &&
          !row.shipmentId &&
          buildingWith(row) === at.buildingId,
      ),
      3,
    ).map(({ _id }) => _id);
    const unfinished = one(here.filter(({ next }) => next));
    const signed = () =>
      likely(0.2) ? { next: one(["PRINT", "CUT", "MIX"] as const)! } : {};
    const toPack = () => {
      const left = job ? toMakeOf(job) : 0;
      const pieces = one([100, 50, left, left + 30])!;
      const more = pieces - left;
      return {
        ...signed(),
        buildingId: likely(0.8) ? buildingId : otherBuildingId,
        pieces: more > 0 && likely(0.4) ? left : pieces,
        ...(more > 0 ? (likely(0.5) ? { over: more } : { spare: more }) : {}),
        // "That was the last one": the job is done with fewer.
        ...(more < 0 && job && likely(0.4) ? withLast(job, pieces) : {}),
      };
    };
    const withLast = (
      { ordered, ...row }: Doc<"stockPackJobs">,
      pieces: number,
    ) => ({ last: { ordered, packed: roundPieces(packedOf(row) + pieces) } });
    /** The last pallets of a job, which others can go on. */
    const toFill = (row: Doc<"stockPackJobs">) => {
      const pieces = one([10, 50, toMakeOf(row)])!;
      return { pieces, ...(likely(0.3) ? withLast(row, pieces) : {}) };
    };
    /** The jobs that hang together with this one, by the pallets they share. */
    const together = (jobId: string) => {
      const all = new Set<string>([jobId]);
      const shared = state.finishedGoodsPallets.filter(
        (row) => row.retiredAt === undefined && isShared(row),
      );
      for (const id of all)
        for (const row of shared)
          if (piecesIn(row.jobs!, id) > 0)
            for (const part of withPieces(row.jobs!)) all.add(part.jobId);
      all.delete(jobId);
      return [...all];
    };
    const setTo = one([20, 60, 120])!;
    const mixed = one(here.filter(isShared));
    /** Some of the pieces of one of its jobs, or all of them. */
    const partOf = (row: Pallet) => {
      const part = one(withPieces(partsOn(state, row)));
      return {
        pieces: part ? one([5, 10, 10 + below(part.pieces), part.pieces])! : 10,
        ...(part && likely(0.85) ? { jobId: part.jobId } : {}),
      };
    };
    /** Other pieces of the jobs that share it. */
    const saidOf = (row: Pallet) => {
      const said = row.jobs!.map(({ jobId, pieces }) => ({
        jobId,
        pieces: one([0, 10, pieces, pieces + 10, 40])!,
      }));
      // What is said of the end of a job is about the first of them.
      const [own, now] = [row.jobs![0]!, said[0]!];
      const its = state.stockPackJobs.find(({ _id }) => _id === own.jobId)!;
      return {
        jobs: said,
        pieces: sum(said, ({ pieces }) => pieces),
        ...(likely(0.4)
          ? withLast(its, roundPieces(now.pieces - own.pieces))
          : {}),
      };
    };
    const closedShort = one(
      here.filter(isShared).flatMap((row) =>
        row.jobs!.flatMap(({ jobId, pieces }) => {
          const its = state.stockPackJobs.find(({ _id }) => _id === jobId)!;
          return pieces && its.orderedFirst !== undefined && !toMakeOf(its)
            ? [{ row, jobId }]
            : [];
        }),
      ),
    );
    const onShared = new Set<string>(
      here
        .filter(isShared)
        .flatMap((row) => row.jobs!.map(({ jobId }) => jobId)),
    );
    const sharedJob = one(
      state.stockPackJobs.filter(
        (row) => onShared.has(row._id) && toMakeOf(row) > 0,
      ),
    );
    const ofShared = sharedJob && {
      jobId: sharedJob._id,
      rev: sharedJob.updatedAt,
    };
    const without = ({ row, jobId: gone }: NonNullable<typeof closedShort>) => {
      const said = row.jobs!.map(({ jobId, pieces }) => ({
        jobId,
        pieces: jobId === gone ? 0 : pieces,
      }));
      return { jobs: said, pieces: sum(said, ({ pieces }) => pieces) };
    };
    /** The rest of other jobs on the same pallet, now and then too much. */
    const alsoOn = (jobId: string) => {
      const others = state.stockPackJobs.filter(
        (row) =>
          row._id !== jobId &&
          (likely(0.05) || (row.customerId === siam && toMakeOf(row) > 0)),
      );
      return others.length
        ? {
            also: some(others, likely(0.5) ? 1 : MAX_JOBS).map((row) => ({
              jobId: row._id,
              pieces: one([10, Math.max(1, toMakeOf(row))])!,
            })),
          }
        : {};
    };
    const jobPallets = here.filter(
      (row) =>
        row.ofJob && row.status === "STORED" && row.holdReason === undefined,
    );
    const from = (likely(0.5) && one(jobPallets.filter(isShared))) || packed;
    const beside = jobPallets.filter(
      (row) =>
        row._id !== from?._id &&
        from &&
        buildingWith(row) === buildingWith(from),
    );
    // Mostly of another job, so that they share it after that.
    const jobsOn = (row: Pallet) => partsOn(state, row).map((p) => p.jobId);
    const ofOthers = beside.filter(
      (row) => !jobsOn(row).some((jobId) => jobsOn(from!).includes(jobId)),
    );
    const onto = (likely(0.7) && one(ofOthers)) || one(beside);
    const onIt =
      packed &&
      state.stockPalletLines.find(
        ({ palletId, jobId }) =>
          palletId === packed._id && jobId === partsOn(state, packed)[0]?.jobId,
      );
    const itsJob = state.stockPackJobs.find(({ _id }) => _id === onIt?.jobId);
    const wants = () => ({
      acceptShort: true,
      leavesOn: day(1),
      lines: likely(0.7)
        ? [
            likely(0.5)
              ? { unit: "PALLETS", quantity: 1 + below(3) }
              : { unit: "PIECES", quantity: 10 + below(200) },
          ].map((wanted) => ({ productId: products.film, ...wanted }))
        : [],
      byHand: likely(0.5) ? palletIds : [],
    });
    const elsewhere =
      at.buildingId === buildingId ? otherBuildingId : buildingId;

    /** Everything the office and a loader do with planned trucks. */
    const planned = (): Choice[] => {
      const open = state.stockShipments.filter(isOpenPlan);
      // Its own pallets, mostly those of the last stop that waits.
      const free = (jobId: string) =>
        here.filter(
          (row) =>
            row.shipmentId === undefined &&
            row.holdReason === undefined &&
            withPieces(partsOn(state, row)).some((p) => p.jobId === jobId),
        );
      // Mostly at a truck that has something to load.
      const waiting = open.filter((row) =>
        goingJobs(row).some(({ jobId }) => free(jobId).length),
      );
      const truck = one(waiting.length && likely(0.8) ? waiting : open);
      const onTruckNow = truck ? onTruck(state, truck._id) : [];
      const going = truck ? goingJobs(truck) : [];
      const jobsThere = state.stockPackJobs.filter(
        (row) => row.status === "OPEN" && row.palletsHere + toMakeOf(row) > 0,
      );
      type Stops = { customerId: string; jobs: object[] }[];
      const asStops = (some: readonly Doc<"stockPackJobs">[]): Stops =>
        [...new Set(some.map(({ customerId }) => customerId))].map(
          (customerId) => ({
            customerId,
            jobs: some
              .filter((row) => row.customerId === customerId)
              .map(({ _id }) => ({
                jobId: _id,
                ...(likely(0.4) ? { pallets: 1 + below(2) } : {}),
              })),
          }),
        );
      const now: Stops = (truck?.stops ?? []).flatMap(
        ({ customerId, jobs }) => {
          const some = jobs.flatMap(({ jobId, pallets, off }) =>
            off ? [] : [{ jobId, ...(pallets ? { pallets } : {}) }],
          );
          return some.length ? [{ customerId, jobs: some }] : [];
        },
      );
      const upside = [...now].reverse();
      const more = one(jobsThere);
      const added = more
        ? now.some(({ customerId }) => customerId === more.customerId)
          ? now.map((stop) =>
              stop.customerId === more.customerId
                ? { ...stop, jobs: [...stop.jobs, { jobId: more._id }] }
                : stop,
            )
          : [...now, ...asStops([more])]
        : now;
      const change = truck && {
        ...{ buildingId, shipmentId: truck._id, rev: truck.updatedAt },
      };
      const last = going.filter(({ jobId }) => free(jobId).length).at(-1);
      const next = last && one(free(last.jobId));
      const any = one(going.flatMap(({ jobId }) => free(jobId)));
      const onIt = (row: Pallet | undefined, args: object = {}) =>
        truck &&
        row &&
        ([
          loads.put,
          {
            ...{ buildingId: truck.buildingId, shipmentId: truck._id },
            ...{ palletIds: [row._id], scanned: likely(0.5), ...args },
          },
        ] as const);
      const moved = one(
        state.stockPackJobs.filter(({ _id }) =>
          open.some((one) => jobsOf(one).some(({ jobId }) => jobId === _id)),
        ),
      );
      const was = one(
        open.flatMap((one) => jobsOf(one)).filter((row) => row.off),
      );
      const wasJob = state.stockPackJobs.find(({ _id }) => _id === was?.jobId);
      const gone = one(
        state.stockShipments.filter(
          ({ stops, status }) => stops && status === "SENT",
        ),
      );
      const entry = undoable
        .filter(({ text }) => text.key.startsWith("flows.truckPlan"))
        .at(-1 - below(2));
      return [
        [
          open.length < 3 ? 60 : 4,
          jobsThere.length > 0 && [
            plans.save,
            {
              buildingId: likely(0.9) ? buildingId : otherBuildingId,
              set: {
                stops: asStops(some(jobsThere, 5)),
                leavesOn: day(below(2)),
                ...(likely(0.3) ? { sizeId: one(["4", "6", "10"]) } : {}),
              },
            },
          ],
        ],
        [8, change && [plans.save, { ...change, set: { stops: upside } }]],
        [8, change && [plans.save, { ...change, set: { stops: added } }]],
        [
          4,
          change && [plans.save, { ...change, set: { stops: now.slice(1) } }],
        ],
        [
          4,
          change && [
            plans.save,
            { ...change, set: { leavesOn: day(below(3)) } },
          ],
        ],
        [2, change && [plans.save, { ...change, set: { sizeId: "10" } }]],
        [
          4,
          truck && [
            plans.cancel,
            { shipmentId: truck._id, rev: truck.updatedAt },
          ],
        ],
        [2, truck && [plans.seen, { shipmentId: truck._id }]],
        [
          12,
          moved && [
            jobs.change,
            {
              ...{ jobId: moved._id, rev: moved.updatedAt },
              deliveryOn: day(below(4)),
            },
          ],
        ],
        [
          12,
          was &&
            wasJob && [
              jobs.change,
              {
                ...{ jobId: wasJob._id, rev: wasJob.updatedAt },
                deliveryOn: was.day,
              },
            ],
        ],
        [90, onIt(next)],
        [50, onIt(any, { anyway: likely(0.6) ? ["TOO_EARLY"] : [] })],
        [5, onIt(packed)],
        [5, onIt(any, { pieces: 10 })],
        [
          6,
          packed && [
            loads.put,
            {
              buildingId: buildingWith(packed),
              palletIds: [packed._id],
              anyway: [
                ...["SAME_COLOUR", "OTHER_DAY"],
                ...(likely(0.6) ? ["ON_A_PLAN"] : []),
              ],
            },
          ],
        ],
        [
          5,
          truck &&
            onTruckNow.length > 0 && [
              loads.takeOff,
              {
                shipmentId: truck._id,
                palletIds: some(onTruckNow, 3).map(({ row }) => row.palletId),
              },
            ],
        ],
        [
          20,
          truck &&
            onTruckNow.length > 1 && [loads.leave, { shipmentId: truck._id }],
        ],
        [8, gone && [loads.takeBack, { shipmentId: gone._id }]],
        [12, entry && [history.undo, { historyId: entry._id }]],
        [
          2,
          [
            settings.save,
            {
              set: {
                flow: {
                  plan: one(["off", "skip", "must"]),
                  order: one(["off", "skip", "must"]),
                },
              },
            },
          ],
        ],
      ];
    };

    /** Everything a storekeeper does with the goods of the next truck. */
    const fetches = (): Choice[] => {
      const truck = likely(0.85)
        ? one(state.stockShipments.filter(isOpenPlan))
        : undefined;
      const jobIds = new Set<string>(
        truck
          ? goingJobs(truck).map(({ jobId }) => jobId)
          : state.stockPackJobs.flatMap((job) =>
              job.status === "OPEN" ? [job._id] : [],
            ),
      );
      const pool = here.filter(
        (row) =>
          row.shipmentId === undefined &&
          !row.fetched &&
          withPieces(partsOn(state, row)).some((p) => jobIds.has(p.jobId)),
      );
      const row = one(pool);
      const atDoor = here.filter((row) => row.fetched);
      const waits = one(atDoor);
      const entry = one(
        undoable.filter(({ text }) => text.key === "flows.fetched"),
      );
      const first = one(firsts);
      return [
        [
          60,
          first && [
            fetching.fetch,
            {
              ...first,
              today: day(0),
              scanned: true,
              anyway: ["TOO_EARLY", "SAME_COLOUR", "OTHER_DAY", "ON_A_PLAN"],
            },
          ],
        ],
        [
          90,
          row && [
            fetching.fetch,
            {
              buildingId: truck?.buildingId ?? buildingWith(row),
              ...(truck ? { truckId: truck._id } : {}),
              palletId: row._id,
              today: day(0),
              ...(likely(0.5) ? { scanned: true } : {}),
              anyway: likely(0.6)
                ? ["TOO_EARLY", "SAME_COLOUR", "OTHER_DAY", "ON_A_PLAN"]
                : [],
            },
          ],
        ],
        [
          3,
          row && [
            problems.report,
            {
              buildingId: buildingWith(row),
              palletId: row._id,
              reason: "WRONG_SPOT",
            },
          ],
        ],
        [
          30,
          waits && [
            loads.put,
            {
              buildingId: buildingWith(waits),
              ...(truck
                ? { shipmentId: truck._id }
                : load
                  ? { shipmentId: load._id }
                  : {}),
              palletIds: some(atDoor, 2).map(({ _id }) => _id),
              scanned: true,
              anyway: ["TOO_EARLY", "SAME_COLOUR", "OTHER_DAY", "ON_A_PLAN"],
            },
          ],
        ],
        [
          6,
          waits && [
            handling.putAway,
            {
              buildingId: buildingWith(waits),
              locationId:
                buildingWith(waits) === buildingId
                  ? one(spots.slice(0, 3))
                  : places.B01.id,
              palletIds: [waits._id],
              how: "PLACE",
            },
          ],
        ],
        [10, entry && [history.undo, { historyId: entry._id }]],
        [1, [settings.save, { set: { waitPlaces: one([1, 2, 9]) } }]],
        [
          1,
          [
            settings.save,
            { set: { flow: { fetch: one(["off", "skip", "skip", "must"]) } } },
          ],
        ],
      ];
    };

    return [
      [9, change && [history.undo, { historyId: change._id }]],
      [4, truck && [history.undo, { historyId: truck._id }]],
      [15, partly && [history.undo, { historyId: partly._id }]],
      [5, lotTruck && [history.undo, { historyId: lotTruck._id }]],
      [4, ended && [history.undo, { historyId: ended._id }]],
      [9, opened && [history.undo, { historyId: opened._id }]],
      [9, sharedChange && [history.undo, { historyId: sharedChange._id }]],
      [4, merged && [history.undo, { historyId: merged._id }]],
      [12, split && [history.undo, { historyId: split._id }]],
      [60, moved && [history.undo, { historyId: moved._id }]],
      [
        5,
        [
          handling.putAway,
          { ...group, locationId, how: likely(0.5) ? "PLACE" : "RESERVE" },
        ],
      ],
      [2, [handling.confirm, group]],
      [2, [handling.release, group]],
      [2, [handling.hold, { ...group, reason: "DAMAGED", on: likely(0.5) }]],
      [1, [handling.takeOut, { ...group, reason: "SAMPLE" }]],
      [
        2,
        pallet && [
          handling.takePieces,
          {
            ...at,
            palletId: pallet._id,
            pieces: 10,
            to: likely(0.5)
              ? { kind: "NEW", heightMm: 500 }
              : { kind: "PALLET", palletId: palletIds[0] ?? pallet._id },
          },
        ],
      ],
      [
        2,
        pallet && [
          handling.takePieces,
          {
            ...at,
            palletId: pallet._id,
            pieces: one([5, 10, pallet.quantity])!,
            to: { kind: "OUT", reason: "DAMAGED" },
          },
        ],
      ],
      [
        2,
        waiting.length > 0 && [
          handling.putAwayMany,
          {
            buildingId,
            groups: some(spots.slice(0, 3), 2).flatMap((spot, i) =>
              waiting[i]
                ? [{ locationId: spot, palletIds: [waiting[i]._id] }]
                : [],
            ),
          },
        ],
      ],
      [
        1,
        pallet && [
          handling.correct,
          {
            ...at,
            palletId: pallet._id,
            pieces: 20 + below(100),
            reason: "TYPED_WRONG",
          },
        ],
      ],
      [
        4,
        pallet && [
          moves.plan,
          { ...at, moves: [{ palletId: pallet._id, locationId }] },
        ],
      ],
      [4, [moves.moveNow, { ...group, locationId }]],
      [2, moving && [moves.pickUp, moving]],
      [2, moving && [moves.putBack, moving]],
      [2, moving && [moves.cancel, moving]],
      [3, moving && [moves.arrive, moving]],
      [
        5,
        [
          shipments.save,
          {
            ...at,
            to: likely(0.5)
              ? { kind: "CUSTOMER", name: "Siam" }
              : { kind: "BUILDING", buildingId: elsewhere, name: "" },
            ...wants(),
          },
        ],
      ],
      [
        3,
        shipment && [
          shipments.save,
          {
            buildingId: shipment.buildingId,
            shipmentId: shipment._id,
            to: shipment.to,
            ...wants(),
          },
        ],
      ],
      [2, shipment && [shipments.cancel, { shipmentId: shipment._id }]],
      [1, shipment && [shipments.fill, { shipmentId: shipment._id }]],
      [1, shipment && [shipments.bringOut, { shipmentId: shipment._id }]],
      [
        9,
        shipment &&
          bookings.length > 0 && [
            shipments.send,
            {
              shipmentId: shipment._id,
              palletIds: likely(0.6)
                ? []
                : some(bookings, 2).map(({ palletId }) => palletId),
              rest: likely(0.5) ? "KEEP" : "DROP",
            },
          ],
      ],
      [
        5,
        transfer && [
          transfers.arrive,
          {
            transferId: transfer._id,
            palletIds: some(transfer.palletIds, 2),
            lost: likely(0.2),
          },
        ],
      ],
      [
        2,
        sent && [
          returns.comeBack,
          {
            dispatchId: dispatch._id,
            lines: [{ palletId: sent.palletId, pieces: 5 }],
            reason: "TOO_MANY",
            hold: likely(0.5),
          },
        ],
      ],
      [
        1,
        [
          counts.start,
          {
            ...at,
            scope: { kind: "PICKED" },
            locationIds:
              at.buildingId === buildingId
                ? some(spots.slice(0, 3), 3)
                : [places.B01.id],
            blind: false,
            still: likely(0.3),
          },
        ],
      ],
      [
        4,
        line && [
          counts.mark,
          {
            countId: line.countId,
            locationId: line.locationId,
            missing: likely(0.5) ? some(standsAt(line.locationId), 1) : [],
            found: likely(0.5) ? some(palletIds, 1) : [],
            reason: "NOT_KNOWN",
          },
        ],
      ],
      [2, count && [counts.finish, { countId: count._id }]],
      [2, count && [counts.approve, approval(count._id)]],
      [1, missing && [handling.found, { palletId: missing._id, locationId }]],
      [
        12,
        lostShared && [
          handling.found,
          { palletId: lostShared._id, locationId },
        ],
      ],
      [
        1,
        missing && [
          handling.writeOffMissing,
          { palletIds: [missing._id], reason: "NOT_FOUND" },
        ],
      ],
      [10, job && [packing.full, { jobId: job._id, ...toPack() }]],
      // At a machine: what comes next, and sometimes fewer pieces.
      [
        6,
        unfinished && [
          packing.machineDone,
          {
            palletId: unfinished._id,
            next: one(["READY", "READY", "PRINT", "CUT"] as const),
            rev: unfinished.updatedAt,
            ...(likely(0.2) ? { pieces: 1 + below(unfinished.quantity) } : {}),
          },
        ],
      ],
      [
        7,
        begun && [
          packing.full,
          {
            buildingId,
            jobId: begun._id,
            ...toFill(begun),
            ...alsoOn(begun._id),
          },
        ],
      ],
      [9, mixed && [packing.change, { palletId: mixed._id, ...saidOf(mixed) }]],
      [4, ofShared && [jobs.finish, ofShared]],
      [
        3,
        ofShared && [
          jobs.change,
          {
            ...ofShared,
            customerId: one(state.stockPackJobs)!.customerId,
            together: together(ofShared.jobId),
          },
        ],
      ],
      // A job that was done with fewer never was on this pallet.
      [
        9,
        closedShort && [
          packing.change,
          { palletId: closedShort.row._id, ...without(closedShort) },
        ],
      ],
      [
        3,
        mixed && [
          handling.correct,
          {
            buildingId: buildingWith(mixed),
            palletId: mixed._id,
            pieces: 1 + below(mixed.quantity + 20),
            reason: "TYPED_WRONG",
          },
        ],
      ],
      [
        10,
        from &&
          onto && [
            handling.takePieces,
            {
              buildingId: buildingWith(from),
              palletId: from._id,
              ...(likely(0.4) ? { pieces: from.quantity } : partOf(from)),
              to: { kind: "PALLET", palletId: onto._id },
            },
          ],
      ],
      [
        4,
        from && [
          handling.takePieces,
          {
            buildingId: buildingWith(from),
            palletId: from._id,
            ...partOf(from),
            to: likely(0.8)
              ? { kind: "NEW", heightMm: 500 }
              : { kind: "OUT", reason: "DAMAGED" },
          },
        ],
      ],
      [
        9,
        mixed && [
          loads.put,
          {
            ...toLoad(),
            buildingId: buildingWith(mixed),
            palletIds: [mixed._id],
            ...(likely(0.7) ? partOf(mixed) : {}),
          },
        ],
      ],
      // To its spot, to be put together, planned, counted or lost there.
      [
        5,
        mixed &&
          !mixed.placementId && [
            handling.putAway,
            {
              buildingId: mixed.waitingBuildingId,
              locationId:
                mixed.waitingBuildingId === buildingId
                  ? one(spots.slice(0, 3))
                  : places.B01.id,
              palletIds: [mixed._id],
              how: "PLACE",
            },
          ],
      ],
      [
        2,
        onJob && [
          jobs.change,
          {
            ...onJob,
            deliveryOn: day(below(4)),
            customerId: one(state.stockPackJobs)!.customerId,
            ...(likely(0.7) ? { together: together(onJob.jobId) } : {}),
          },
        ],
      ],
      [
        3,
        packed && [
          packing.change,
          {
            palletId: packed._id,
            pieces: setTo,
            ...(likely(0.7) ? { over: 500 } : {}),
            ...(itsJob && onIt && likely(0.3)
              ? withLast(itsJob, setTo - onIt.pieces)
              : {}),
          },
        ],
      ],
      [
        10,
        waits && [
          handling.putAway,
          {
            buildingId: waits.waitingBuildingId,
            locationId:
              waits.waitingBuildingId === buildingId
                ? one(spots.slice(0, 3))
                : places.B01.id,
            palletIds: [waits._id],
            how: "PLACE",
          },
        ],
      ],
      [
        8,
        stored.length > 0 && [
          shipments.save,
          {
            ...at,
            ...wants(),
            to: { kind: "CUSTOMER", name: "Siam" },
            byHand: stored,
          },
        ],
      ],
      [
        6,
        free > 100 && [
          shipments.save,
          {
            ...at,
            ...wants(),
            to: { kind: "CUSTOMER", name: "Siam" },
            lines: [
              {
                productId: products.film,
                unit: "PIECES",
                quantity: free - 10 - below(40),
              },
            ],
            byHand: [],
          },
        ],
      ],
      [8, [loads.put, { ...toLoad(), palletIds }]],
      [6, stored.length > 0 && [loads.put, { ...toLoad(), palletIds: stored }]],
      [
        6,
        packed && [
          loads.put,
          {
            ...toLoad(),
            buildingId: buildingWith(packed),
            palletIds: [packed._id],
            pieces: 10 + below(packed.quantity),
          },
        ],
      ],
      [
        4,
        load && [
          loads.takeOff,
          {
            shipmentId: load._id,
            // Also one that was put on hold, or that is not on it.
            palletIds:
              loaded.length && likely(0.8) ? some(loaded, 2) : palletIds,
          },
        ],
      ],
      [9, load && [loads.leave, { shipmentId: load._id }]],
      [5, left && [loads.takeBack, { shipmentId: left._id }]],
      [
        2,
        load &&
          loaded.length > 0 && [
            handling.hold,
            {
              buildingId: load.buildingId,
              palletIds: some(loaded, 1),
              reason: "CANCELLED_BLOCK",
              on: true,
            },
          ],
      ],
      [
        3,
        load &&
          heldOn.length > 0 && [
            handling.hold,
            {
              buildingId: load.buildingId,
              palletIds: some(heldOn, 2).map(({ _id }) => _id),
              reason: "The new one is here",
              on: false,
            },
          ],
      ],
      [
        3,
        load &&
          loaded.length > 0 && [
            handling.takeOut,
            {
              buildingId: load.buildingId,
              // Often one that is on hold: that is why it is thrown away.
              palletIds: heldOn.length ? [one(heldOn)!._id] : some(loaded, 1),
              reason: "DAMAGED",
            },
          ],
      ],
      [
        2,
        load &&
          loaded.length > 0 && [
            handling.putAway,
            {
              buildingId: load.buildingId,
              locationId:
                load.buildingId === buildingId
                  ? one(spots.slice(0, 3))
                  : places.B01.id,
              palletIds: some(loaded, 1),
              how: likely(0.6) ? "PLACE" : "RESERVE",
            },
          ],
      ],
      [
        4,
        looked && [
          counts.start,
          {
            buildingId: looked.buildingId,
            scope: { kind: "PICKED" },
            locationIds: [looked.locationId],
            blind: false,
            still: false,
          },
        ],
      ],
      // A count that was begun is mostly finished.
      [
        30,
        missed && [
          counts.mark,
          {
            countId: missed.countId,
            locationId: missed.locationId,
            missing: missed.missing,
            found: [],
            reason: "NOT_KNOWN",
          },
        ],
      ],
      [
        30,
        missedIn?.status === "OPEN" && [
          counts.finish,
          { countId: missedIn._id },
        ],
      ],
      [
        30,
        missedIn?.status === "REVIEW" && [
          counts.approve,
          approval(missedIn._id),
        ],
      ],
      [
        6,
        emptied && [
          loads.put,
          { ...toLoad(), palletIds, shipmentId: emptied._id },
        ],
      ],
      [8, chained && [history.undo, { historyId: chained._id }]],
      [
        7,
        lot && [
          lots.hold,
          {
            lotId: lot,
            buildingId,
            on: likely(0.6),
            reason: likely(0.3) ? "CANCELLED_BLOCK" : "WAITING_FOR_DECISION",
          },
        ],
      ],
      [
        5,
        lotAway && [
          lots.hold,
          {
            lotId: lotAway,
            buildingId,
            on: true,
            reason: "WAITING_FOR_DECISION",
          },
        ],
      ],
      [1, load && [shipments.cancel, { shipmentId: load._id }]],
      // The old sheets of a job become its pallets, or one of them leaves.
      [
        5,
        sheet && [
          jobsFromSheets.convert,
          {
            number: sheet.factoryOrder,
            sheets: (likely(0.9) ? onPaper : onPaper.slice(1)).map(
              ({ _id, version = 1 }) => ({ id: _id, version }),
            ),
            customerId: siam,
            productId: products.film,
            deliveryOn: sheet.deliveryOn,
            // As it was ordered, without what left, or only what is here.
            ordered: likely(0.6)
              ? sheet.quantity! - onSheets(sameJob) + onSheets(onPaper)
              : onSheets(onPaper),
          },
        ],
      ],
      [6, fromSheets && [history.undo, { historyId: fromSheets._id }]],
      [
        1,
        sheet && [
          jobShipments.shipJobScans,
          {
            ids: [sheet._id],
            expectedVersions: [{ id: sheet._id, version: sheet.version ?? 1 }],
          },
        ],
      ],
      // Closing short, or cancelling one that has nothing.
      [2, begun && [jobs.finish, { jobId: begun._id, rev: begun.updatedAt }]],
      [1, onJob && [jobs.finish, onJob]],
      [
        2,
        onJob && [
          jobs.change,
          { ...onJob, ordered: one([100, 150, 250, 400])! },
        ],
      ],
      // Another system orders more or less, and its import is taken back.
      [
        1,
        importing &&
          job && [
            jobsImport.run,
            {
              rows: [
                {
                  ref: 1,
                  number: job.number,
                  ordered: one([100, 150, 250, 400])!,
                },
              ],
            },
          ],
      ],
      [
        1,
        importing &&
          imported && [
            jobsImport.takeBack,
            { importId: imported._id, others: true },
          ],
      ],
      // What left today and nobody said so, and taking that answer back.
      [
        4,
        [
          dayChecks.answer,
          {
            ...at,
            day: day(0),
            truckIds: load && likely(0.5) ? [load._id] : [],
            palletIds:
              stored.length && likely(0.8)
                ? stored.filter((id) => !loaded.includes(id))
                : [],
          },
        ],
      ],
      [
        5,
        state.stockDayChecks.length > 0 && [
          dayChecks.reopen,
          (({ buildingId, day }) => ({ buildingId, day }))(
            one(state.stockDayChecks)!,
          ),
        ],
      ],
      // Its days follow the customer, and not a date that is changed too late.
      [
        1,
        onJob && [
          jobs.change,
          { ...onJob, customerId: state.stockPackJobs[0]!.customerId },
        ],
      ],
      [4, onJob && [jobs.change, { ...onJob, deliveryOn: day(-1) }]],
      [
        4,
        gone && [
          jobs.change,
          { jobId: gone._id, rev: gone.updatedAt, deliveryOn: day(1) },
        ],
      ],
      ...(planning ? planned() : []),
      ...(atTheDoor ? fetches() : []),
      ...(drivers?.choices(state) ?? []),
      ...arrivalChoices(state, chances, (id) =>
        id === buildingId ? one(spots.slice(0, 3))! : places.B01.id,
      ),
    ];
  };

  let before = await stateOf(world);
  const chartMistakes = charts();
  const truckMistakes = trucksOf();
  const changedSheets = sheetsOf();
  const timeMistakes = packedTimes(before);
  const dayMistakes = jobDays(timeMistakes.at);
  expect(chartMistakes(before)).toEqual([]);
  const done: string[] = [];
  /** What the fetch pages ask for now. */
  let firsts: First[] = [];
  for (let step = 0; step < STEPS; step++) {
    const possible = actions(before).flatMap(([often, action], i) =>
      action ? [{ often, action, i }] : [],
    );
    let roll = below(possible.reduce((sum, { often }) => sum + often, 0));
    const { action, i } = possible.find(({ often }) => (roll -= often) < 0)!;
    const asked = action[1] as Partial<First>;
    // With every question answered, only a refusal is left.
    const isFirst =
      action[0] === fetching.fetch &&
      !!asked.anyway?.length &&
      firsts.some(
        (one) =>
          one.palletId === asked.palletId && one.truckId === asked.truckId,
      );
    const answer = await run(...action);
    const after = await stateOf(world);
    done.push(`${i}: ${answer}`);
    const where = `seed ${seed}, after ${done.slice(-6).join(", ")}`;
    expect(
      [
        ...mistakes(after),
        ...chartMistakes(after),
        ...latestMistakes(after),
        ...truckMistakes(before, after, action),
        ...changedSheets(before, after),
        ...timeMistakes(before, after, action),
        // After the times of the pieces, which it asks for.
        ...dayMistakes(after),
        ...piecesOfJobs(before, after, action),
        ...unfinishedLeft(before, after),
        ...planBroken(before, after, action),
        ...waitingBroken(
          ...([before, after, action, places.OUT.id] as const),
          answer === "written",
        ),
      ],
      where,
    ).toEqual([]);
    const atDoors = await drivers?.follow(before, after, action, answer);
    expect(atDoors?.wrong ?? [], where).toEqual([]);
    for (const what of atDoors?.happened ?? []) happened.add(what);
    if (isFirst) expect(TRUCK_REFUSALS, where).not.toContain(answer);
    if (answer !== "written") expect(after, where).toEqual(before);
    if (atTheDoor) {
      const now = await firstsOf(world, after);
      expect(now.wrong, where).toEqual([]);
      firsts = now.firsts;
      if (isFirst && answer === "written")
        happened.add("the first of a fetch list was taken");
      if (now.waits) happened.add("a truck waited for a later stop");
    }
    // An office page that is open can still save after work on the floor,
    // unless that changed what the office sets: how much is ordered.
    const [fn] = action;
    const office: unknown[] = [
      jobs.finish,
      jobs.change,
      jobsImport.run,
      jobsImport.takeBack,
    ];
    if (!office.includes(fn))
      // Sheets that became pallets are one more job.
      expect(revs(after).slice(0, revs(before).length), where).toEqual(
        revs(before).map((rev, at) =>
          ordered(after)[at] === ordered(before)[at] &&
          !takenBack(before, after, at)
            ? rev
            : revs(after)[at]! > rev && revs(after)[at],
        ),
      );
    for (const what of [...seen(before, after), ...arrivalsSeen(before, after)])
      happened.add(what);
    for (const what of planning ? seenPlans(before, after) : [])
      happened.add(what);
    if (planning && PLAN_REFUSALS.has(answer)) happened.add(answer);
    if (atTheDoor)
      for (const what of seenFetching(before, after, action, answer))
        happened.add(what);
    if (answer === "PALLET_NOT_FINISHED")
      happened.add("an unfinished pallet was stopped");
    if (fn === packing.machineDone && answer === "written")
      happened.add("a machine was done with a pallet");
    if (
      fn === history.undo &&
      answer === "CHANGED_SINCE" &&
      olderThanReturn(before).some(
        ({ _id }) => _id === (action[1] as { historyId: string }).historyId,
      )
    )
      happened.add("an older change waited for a return to be undone");
    before = after;
  }
  if (importing)
    for (const {
      added,
      changed,
      same,
      takenBackAt,
    } of before.stockJobImports) {
      if (added + changed + same) happened.add("an import of jobs");
      if (takenBackAt) happened.add("an import was taken back");
    }
  return done.filter((text) => text.endsWith("written")).length;
}

it(
  "keeps the stock whole, whatever people do",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let written = 0;
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      written += await work(seed, happened);
    // Most of it has to be real work, or this proves little.
    expect(written).toBeGreaterThan((SEEDS * STEPS) / 4);
    // Two parts of a pallet on two trucks, and the second one comes back.
    if (USUAL && SEEDS >= 100) expect(happened).toContain(ONLY_LONG);
    happened.delete(ONLY_LONG);
    if (USUAL && SEEDS >= 30)
      expect([...happened].sort()).toEqual([
        "a count missed a pallet on a truck",
        "a day that was over was put right",
        "a job last left with an earlier truck again",
        "a job left late",
        "a job of a shared pallet was done with it",
        "a job opened again",
        "a job that had left got another day",
        "a job that was done has nothing on a pallet after all",
        "a job was cancelled",
        "a job was closed short",
        "a job was done with its last pallet",
        "a job was first packed with a later pallet",
        "a job was first packed with an earlier pallet",
        "a job went on after its last pallet",
        "a machine was done with a pallet",
        "a pallet came back a second time",
        "a pallet came back on hold",
        "a pallet came back weeks later",
        "a pallet left a second time",
        "a pallet on a truck was put on hold",
        "a pallet on a truck was released",
        "a pallet on a truck was taken out of the stock",
        "a pallet that was taken out is on its truck again",
        "a pallet was not taken",
        "a pallet was undone",
        "a part of a pallet came back",
        "a part of a pallet left",
        "a part of a pallet was not taken",
        "a part of a shared pallet came back",
        "a part of a shared pallet left",
        "a shared pallet came back",
        "a shared pallet left whole",
        "a shared pallet was corrected",
        "a shared pallet was counted again at the bay",
        "a shared pallet was found",
        "a shared pallet was lost",
        "a shared pallet was not taken",
        "a shared pallet was split",
        "a truck without a plan came back",
        "a truck without a plan left",
        "a truck without a plan took a part",
        "all of a job left",
        "all of it arrived",
        "an arrival was taken back",
        "an empty truck was filled again",
        "an older change waited for a return to be undone",
        "an unfinished pallet was stopped",
        "and a pallet is at the customer after all",
        "and taken apart again",
        "and that truck came back",
        "and that was not so",
        "and that was undone",
        "and that was undone too",
        "and the correction was undone",
        "and the sheets came back",
        "and what was missing is there",
        "four jobs were packed on one pallet",
        "jobs that share a pallet got another customer",
        "jobs were packed on one pallet",
        "of a shared pallet pieces did not arrive",
        "one job was done with a pallet, another was not",
        "pallets of two jobs were put together",
        "pieces did not arrive",
        "sheets became pallets",
        "sheets in two buildings became pallets",
        "that was undone",
        "the evening answer was taken back",
        "the evening question sent a truck",
        "the rest of a job became pallets",
      ]);
  },
);

it(
  "keeps jobs and their pallets right when another system changes them",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + Math.ceil(SEEDS / 3); seed++)
      await work(seed, happened, false, false, true);
    expect([...happened]).toEqual(
      expect.arrayContaining(["an import of jobs", "an import was taken back"]),
    );
  },
);

it(
  "keeps it whole when the office plans the trucks",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let written = 0;
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      written += await work(seed, happened, true);
    expect(written).toBeGreaterThan((SEEDS * STEPS) / 4);
    if (USUAL && SEEDS >= 30)
      expect([...happened]).toEqual(
        expect.arrayContaining([
          ...PLAN_REFUSALS,
          "the order of the stops changed",
          "the jobs of a truck changed",
          "a planned truck got another day",
          "a planned truck was cancelled",
          "a job left its truck",
          "a job came back to its truck",
          "a change of a plan was undone",
          "a new plan was undone",
          "a cancelled truck goes after all",
          "a planned truck was loaded",
          "a planned truck was emptied",
          "a planned truck left",
          "a planned truck came back",
          "two trucks shared a job",
          "a pallet stayed on a truck without its job",
        ]),
      );
  },
);

it(
  "keeps it whole when the goods are fetched to the door first",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let written = 0;
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      written += await work(seed, happened, true, true);
    expect(written).toBeGreaterThan((SEEDS * STEPS) / 4);
    if (SEEDS >= 30)
      expect([...happened]).toEqual(
        expect.arrayContaining([
          "a pallet was fetched",
          "a pallet was fetched straight onto the truck",
          "a pallet was not there",
          "a pallet was loaded from the waiting area",
          "a fetched pallet got a spot again",
          "a fetch was undone",
          "the waiting area was full",
          "the first of a fetch list was taken",
          "a truck waited for a later stop",
          "FETCH_FIRST",
        ]),
      );
  },
);

it(
  "keeps it whole when drivers say on their own phones what they took",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let written = 0;
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      written += await work(seed, happened, true, false, false, true);
    expect(written).toBeGreaterThan((SEEDS * STEPS) / 4);
    if (USUAL && SEEDS >= 30)
      expect([...happened]).toEqual(
        expect.arrayContaining([
          "a code opened a planned truck",
          "a code opened the next truck",
          "a driver said it",
          "SAID_CHANGED",
          "somebody said yes to a driver",
          "somebody said no to a driver",
          "a code was over with a new one",
          "a code was over at midnight",
          "a code was over with its rule",
          "a code was over as everything is scanned",
          "a code was over as its pallets left",
          "a code was over as its pallets left without a plan",
          "a code was over as trucks need a plan",
          "a code was over with the next truck",
          "a code was over without plans",
          "a code was over with its truck",
          "a code was over with a cancelled plan",
          "a code was over as its truck was moved",
          "a code was over as its truck is empty",
          "a note was taken off by another planned truck",
          "fewer went with a truck than its driver saw",
          "JOB_IS_ON",
          "something was taken back after a code was over",
        ]),
      );
  },
);
