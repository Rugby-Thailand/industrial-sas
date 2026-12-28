/** Trucks at their customers: what arrived is said, and goods come back. */
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { ChosenFlow } from "../../convex/model/stock/flow";
import * as arrivals from "../../convex/stock/arrivals";
import * as handling from "../../convex/stock/handling";
import * as returns from "../../convex/stock/returns";
import * as settings from "../../convex/stock/settings";
import { sharedWorld, written } from "./shared-world";
import { expectAllowed, type StockWorldOptions } from "./stock-world";
import { day, type LoadId, type PalletId, type Values } from "./truck-world";

type JobId = Id<"stockPackJobs">;
type Dispatch = Doc<"stockDispatches">;

export interface NotAll {
  readonly palletId: PalletId;
  readonly arrived: number;
  readonly jobs?: readonly { readonly jobId: JobId; readonly pieces: number }[];
  readonly back?: string;
}

/** The world of trucks with the step "what arrived" switched as asked. */
export async function arrivalWorld(
  arrive: ChosenFlow["arrive"] = "must",
  options: StockWorldOptions = {},
) {
  const at = await sharedWorld(options);
  const { world, ask, read, siam, hana } = at;
  const rule = async (flow: ChosenFlow) => {
    const { version } = await read<{ version: number }>(settings.get, {
      today: undefined,
    });
    return written(
      await ask(settings.save, { expectedVersion: version, set: { flow } }),
    );
  };
  if (arrive && arrive !== "off") await rule({ arrive });
  const customerOf = async (jobId: JobId) =>
    (await world.get(jobId))!.customerId;
  /** What the floor does for one customer only. */
  const only = async (jobId: JobId, set: object) =>
    ask(settings.saveCustomer, { customerId: await customerOf(jobId), set });
  /** Every sending of a truck that counts, the last one first. */
  const sendingsOf = async (truck: LoadId) =>
    (await world.rows("stockDispatches"))
      .filter(
        ({ shipmentId, undoneAt }) =>
          shipmentId === truck && undoneAt === undefined,
      )
      .reverse();
  /** The sending of a truck for the customer of this job. */
  const sendingOf = async (truck: LoadId, jobId: JobId = siam) => {
    const customerId = await customerOf(jobId);
    return (await sendingsOf(truck)).find(
      ({ to }) => to?.kind === "CUSTOMER" && to.customerId === customerId,
    )!;
  };
  /** Puts them on a truck that leaves at once. */
  const sent = async (palletIds: readonly PalletId[], more?: object) => {
    const truck = await at.put(palletIds, more);
    await at.goes(truck);
    return truck;
  };
  const saying = (dispatch: Dispatch, notAll: readonly NotAll[] = []) =>
    ask(arrivals.confirm, { dispatchId: dispatch._id, notAll });
  const arrived = async (dispatch: Dispatch, notAll?: readonly NotAll[]) =>
    written(await saying(dispatch, notAll));
  const unsaying = (dispatch: Dispatch) =>
    ask(arrivals.takeBack, { dispatchId: dispatch._id });
  /** The trucks that wait to be confirmed. */
  const waiting = async () =>
    (
      await read<{
        items: readonly {
          id: LoadId;
          must: boolean;
          waiting: number;
          pallets: number;
          customers: readonly { name: string }[];
        }[];
      }>(arrivals.open)
    ).items;
  const page = (truck: LoadId) =>
    read<{ sendings: readonly Values[] } | null>(arrivals.truck, {
      shipmentId: truck,
      today: undefined,
    });
  /** Weeks later, on the page for goods that come back. */
  const returning = (
    dispatch: Dispatch,
    lines: readonly { palletId: PalletId; pieces: number }[],
    hold = true,
  ) =>
    ask(returns.comeBack, {
      ...{ dispatchId: dispatch._id, lines, hold },
      reason: "WRONG_PRODUCT",
    });
  const release = (palletIds: readonly PalletId[]) =>
    ask(handling.hold, {
      ...{ buildingId: at.buildingId, palletIds, on: false },
    });
  const job = async (jobId: JobId = siam) => {
    const { here, left, missing, status, lastLeftAt } =
      (await world.get(jobId))!;
    return { here, left, missing, status, lastLeftAt };
  };
  /** Pallets in and out of each day, as the charts count them. */
  const charts = async () => {
    const all: Record<string, { in: number; out: number }> = {};
    for (const row of await world.rows("finishedGoodsDailyStats")) {
      if (row.customerId !== undefined) continue;
      const one = (all[row.businessDate] ??= { in: 0, out: 0 });
      one.in += row.palletsIn ?? 0;
      one.out += row.palletsOut ?? 0;
    }
    return all;
  };
  /** Pieces in and out of each day, as the report of in and out has them. */
  const flow = async () => {
    const all: Record<string, Record<string, number>> = {};
    for (const { day, kind, pieces } of await world.rows("stockDailyFlow")) {
      const one = (all[day] ??= {});
      one[kind] = (one[kind] ?? 0) + pieces;
    }
    return all;
  };
  return {
    ...at,
    ...{ rule, only, customerOf, sendingsOf, sendingOf, sent, saying },
    ...{ arrived, unsaying, waiting, page, returning, release, job, charts },
    ...{ flow, siam, hana, day, expectAllowed },
  };
}
