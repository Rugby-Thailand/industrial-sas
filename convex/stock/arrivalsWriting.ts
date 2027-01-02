/**
 * Saying what arrived at a customer, and taking that back. Whoever calls it
 * has checked who may say it: today a person with a login, later also the
 * driver's page. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessClock } from "../model/finishedGoods/dailyHistory";
import {
  ARRIVED,
  ARRIVED_SHORT,
  arrivedOf,
  isArrival,
} from "../model/stock/arrivals";
import {
  holding,
  partsWithout,
  piecesOf,
  totalOf,
} from "../model/stock/palletParts";
import { RETURN_REASONS } from "../model/stock/reasons";
import { roundPieces } from "../model/stock/shipping";
import { bringBack, type Left } from "./comingBack";
import { byWhom, whoReader } from "./byWhom";
import type { StockChange } from "./command";
import { floorReader } from "./customerFloor";
import { piecesOk } from "./handlingPallets";
import { whyNotUndo } from "./historyUndo";
import { jobLinesOf, type Part } from "./palletJobs";
import { productReader, unitOf } from "./rules";
import { MAX_PALLETS, refused, rowOf, type StockRefusal } from "./shared";
import { undoChange } from "./undoing";

type Dispatch = Doc<"stockDispatches">;
type PalletId = Id<"finishedGoodsPallets">;

/** A pallet that did not arrive as it left. */
export interface NotAll {
  readonly palletId: PalletId;
  /** Pieces the customer has of it now. */
  readonly arrived: number;
  /** The same of each job that shares it. */
  readonly jobs?: readonly Part[] | undefined;
  /** The others came back on the truck, for this reason. Without: missing. */
  readonly back?: string | undefined;
}

export interface ArrivedArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly dispatchId: string;
  /** Empty: all of it arrived. */
  readonly notAll: readonly NotAll[];
}

/** One sending to a customer that was not taken back. */
export async function sentTo(
  ctx: TenantFunctionContext,
  args: Pick<ArrivedArgs, "warehouseId" | "dispatchId">,
): Promise<Dispatch | null> {
  const row = await rowOf<Dispatch>(
    ctx,
    "stockDispatches",
    args.warehouseId,
    args.dispatchId,
  );
  return row && row.undoneAt === undefined && row.to?.kind !== "BUILDING"
    ? row
    : null;
}

/** Somebody else was faster, and this is what they said. */
export async function saidAlready(
  ctx: TenantFunctionContext,
  { to }: Pick<Dispatch, "to">,
  arrival: NonNullable<Dispatch["arrival"]>,
) {
  const { timezone } = ctx.tenant.organization.settings;
  return refused("ARRIVED_ALREADY", {
    name: (await whoReader(ctx)(arrival, to?.name)).name,
    time: businessClock(timezone, arrival.at).time,
  });
}

/** What of each job did not arrive. Undefined: the pallet left without one. */
async function jobsShort(
  ctx: TenantFunctionContext,
  left: Left,
  said: NotAll,
  unit: string | undefined,
): Promise<readonly Part[] | undefined | StockRefusal> {
  const pieces = roundPieces(left.pieces - said.arrived);
  if (!left.jobs) {
    // It was of one job then, even when others share what stayed of it.
    const [first] = await jobLinesOf(ctx, left.palletId);
    return first && first.left >= pieces
      ? [{ jobId: first.jobId, pieces }]
      : undefined;
  }
  const sent = holding(left.jobs);
  const [only] = sent;
  if (!only) return [];
  if (sent.length === 1) return [{ jobId: only.jobId, pieces }];
  if (!said.arrived) return sent;
  // Nobody can guess of which job they are.
  if (!said.jobs)
    return refused("SAY_WHICH_JOB", { pallet: left.code }, "notAll");
  const right =
    said.jobs.every(
      (part, i) =>
        (part.pieces === 0 || piecesOk(part.pieces, unit)) &&
        part.pieces <= piecesOf(sent, part.jobId) &&
        said.jobs!.findIndex(({ jobId }) => jobId === part.jobId) === i,
    ) && totalOf(said.jobs) === said.arrived;
  return right
    ? holding(partsWithout(sent, said.jobs))
    : refused("PIECES_INVALID", undefined, "notAll");
}

interface Short {
  readonly left: Left;
  readonly pieces: number;
  readonly jobs: readonly Part[] | undefined;
  readonly back: string | undefined;
}

async function shortOnes(
  ctx: TenantFunctionContext,
  dispatch: Dispatch,
  notAll: readonly NotAll[],
): Promise<readonly Short[] | StockRefusal> {
  const product = productReader(ctx, dispatch.warehouseId);
  const all: Short[] = [];
  for (const said of notAll) {
    const left = dispatch.pallets.find((p) => p.palletId === said.palletId);
    if (!left)
      return refused("PALLET_NOT_IN_SHIPMENT", { pallet: "" }, "notAll");
    const unit = (await product(left.productId))?.unit;
    const { arrived, back } = said;
    if (
      (arrived !== 0 && !piecesOk(arrived, unit)) ||
      arrived > left.pieces ||
      all.some((one) => one.left === left)
    )
      return refused("PIECES_INVALID", undefined, "notAll");
    if (back !== undefined && !RETURN_REASONS.some((code) => code === back))
      return refused("REASON_NEEDED", undefined, "reason");
    // What the customer sent back since had arrived there first.
    if (arrived < left.returned)
      return refused("MORE_CAME_BACK", {
        pallet: left.code,
        pieces: left.returned,
      });
    const pieces = roundPieces(left.pieces - arrived);
    if (!pieces) continue;
    const jobs = await jobsShort(ctx, left, said, unit);
    if (jobs && "written" in jobs) return jobs;
    all.push({ left, pieces, jobs, back });
  }
  return all;
}

/**
 * What a customer got of a truck: all of it, but for `notAll`. Pieces that are
 * missing or came back on the truck are of their job again, so it is open and
 * due until they are made up or the office says that it is done.
 */
export async function sayArrived(
  ctx: TenantFunctionContext,
  args: ArrivedArgs,
): Promise<StockRefusal | StockChange> {
  const dispatch = await sentTo(ctx, args);
  if (!dispatch) return refused("DISPATCH_NOT_FOUND");
  if (dispatch.arrival) return saidAlready(ctx, dispatch, dispatch.arrival);
  const { warehouseId, to } = dispatch;
  if ((await floorReader(ctx, warehouseId).arrival(to)) === "off")
    return refused("ARRIVAL_NOT_ASKED");
  const short = await shortOnes(ctx, dispatch, args.notAll);
  if ("written" in short) return short;
  const coming = short.filter(({ back }) => back !== undefined);
  if (coming.length > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS }, "notAll");

  const palletIds = await bringBack(
    ctx,
    dispatch,
    coming.map(({ jobs = [], ...one }) => ({ ...one, jobs })),
    true,
  );
  const pallets = dispatch.pallets.map((left): Left => {
    const one = short.find((some) => some.left === left);
    if (!one) return left;
    const { pieces, jobs, back } = one;
    return {
      ...left,
      ...(back === undefined
        ? {}
        : { returned: roundPieces(left.returned + pieces) }),
      short: {
        pieces,
        ...(jobs ? { jobs: [...jobs] } : {}),
        ...(back === undefined
          ? {}
          : {
              back: { palletId: palletIds[coming.indexOf(one)]!, reason: back },
            }),
      },
    };
  });
  await ctx.tenantDb.patch("stockDispatches", dispatch._id, {
    arrival: { at: Date.now(), ...byWhom(ctx) },
    awaits: undefined,
    // One that all arrived is as it was: a return from before stays apart.
    ...(short.length ? { pallets } : {}),
  });
  const sum = (some: readonly Short[]) =>
    roundPieces(some.reduce((all, { pieces }) => all + pieces, 0));
  const got = pallets.filter((one) => arrivedOf(one) > 0);
  const reasons = RETURN_REASONS.filter((code) =>
    coming.some(({ back }) => back === code),
  );
  return {
    documentId: dispatch._id,
    answer: { palletIds },
    event: {
      buildingId: dispatch.buildingId,
      // Goods that come back count as in again on this day.
      kind: coming.length ? "CUSTOMER_RETURN" : "ARRIVED",
      key: short.length ? ARRIVED_SHORT : ARRIVED,
      values: {
        number: dispatch.number,
        to: to?.name ?? "",
        customers: to ? 1 : 0,
        pallets: got.length,
        pieces: roundPieces(got.reduce((all, one) => all + arrivedOf(one), 0)),
        unit: await unitOf(
          ctx,
          warehouseId,
          pallets.map(({ productId }) => productId),
        ),
        ...(short.length
          ? {
              missing: roundPieces(sum(short) - sum(coming)),
              back: sum(coming),
            }
          : {}),
      },
      ...(reasons.length ? { reason: reasons.join(",") } : {}),
      ...(reasons.length > 1
        ? {
            reasonOf: new Map(
              coming.map(({ back }, i) => [palletIds[i]!, back!]),
            ),
          }
        : {}),
      ...(to ? { party: to.name } : {}),
      about: pallets.map(({ palletId }) => palletId),
    },
  };
}

/** Changes of one sending that were made at the same moment. */
const MAX_AT_ONCE = 20;

/** The change in which somebody said it, however many came after it. */
async function saidIn(ctx: TenantFunctionContext, { _id, arrival }: Dispatch) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"stockHistorySubjects">>(
      "stockHistorySubjects",
      "by_orgId_subject_at",
      [{ field: "subject", value: _id }],
      { field: "at", lower: { value: arrival!.at, inclusive: true } },
    )
    .take(MAX_AT_ONCE);
  for (const { historyId } of rows) {
    const entry = await ctx.tenantDb.get<Doc<"stockHistory">>(
      "stockHistory",
      historyId,
    );
    if (entry && isArrival(entry.text.key) && entry.undoneAt === undefined)
      return entry;
  }
  return null;
}

/** Nobody said it after all: the sending waits for it again. */
export async function takeArrivalBack(
  ctx: TenantFunctionContext,
  args: Pick<ArrivedArgs, "warehouseId" | "dispatchId">,
): Promise<StockRefusal | { readonly documentId: string }> {
  const dispatch = await sentTo(ctx, args);
  if (!dispatch) return refused("DISPATCH_NOT_FOUND");
  // Somebody else, or a second tap, was faster.
  if (!dispatch.arrival) return { documentId: dispatch._id };
  const entry = await saidIn(ctx, dispatch);
  if (!entry) return refused("ARRIVAL_CHANGED_SINCE");
  const problem = await whyNotUndo(ctx, entry);
  if (problem)
    return refused(
      problem.code === "CHANGED_SINCE" ? "ARRIVAL_CHANGED_SINCE" : problem.code,
    );
  await undoChange(ctx, entry);
  return { documentId: dispatch._id };
}
