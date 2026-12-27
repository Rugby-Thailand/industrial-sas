/** `truckWorld` with a third customer, and an office that plans trucks. */
import type { Id } from "../../convex/_generated/dataModel";
import type { ChosenFlow } from "../../convex/model/stock/flow";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as plans from "../../convex/stock/plans";
import * as settings from "../../convex/stock/settings";
import { expectAllowed, expectWritten } from "./stock-world";
import { truckWorld, type LoadId, type Values } from "./truck-world";

export type JobId = Id<"stockPackJobs">;
export type Stops = readonly (readonly (
  JobId | readonly [JobId, number | undefined]
)[])[];

export interface PlanView {
  readonly plan: string;
  readonly gone: boolean;
  readonly trucks: readonly {
    readonly id: LoadId;
    readonly no: number;
    readonly day: string;
    readonly status: string;
    readonly moved: number;
    readonly customers: readonly { readonly name: string }[];
  }[];
  readonly truck: {
    readonly rev: number;
    readonly no: number;
    readonly pallets: number;
    readonly on: number;
    readonly over: number;
    readonly heavy: number;
    readonly weight: { readonly kg: number; readonly atLeast: boolean } | null;
    readonly size: { readonly id: string; readonly pallets: number };
    readonly fewer: { readonly pallets: number; readonly stops: [] } | null;
    readonly bigger: { readonly id: string } | null;
    readonly stops: readonly {
      readonly customer: { readonly name: string };
      readonly pallets: number;
      readonly on: number;
      readonly jobs: readonly {
        readonly id: JobId;
        readonly number: string;
        readonly pallets: number;
        readonly most: number;
        readonly coming: number;
        readonly fixed: number | null;
      }[];
    }[];
    readonly moved: readonly {
      readonly number: string;
      readonly why: string;
    }[];
  } | null;
}

/** Siam has three pallets, Hana two, and Mali three of which one is packed. */
export async function planWorld(
  flow: ChosenFlow = { plan: "skip" },
  options?: Parameters<typeof truckWorld>[0],
) {
  const own = await truckWorld(options);
  const { world, ask, done, read, newJob, pack, buildingId, siam, hana } = own;
  // As many as are packed, so that this job is done once they left.
  await world.t.run((ctx) => ctx.db.patch(hana, { ordered: 800 }));
  const mali = await newJob("FO-3", "Mali", { ordered: 1_200 });
  const m = [await pack(mali, 400)];
  const steps = (next: ChosenFlow) =>
    done(settings.save, { set: { flow: next } });
  if (Object.keys(flow).length) await steps(flow);

  const stopsOf = async (stops: Stops) =>
    Promise.all(
      stops.map(async (stop) => {
        const some = stop.map((job) =>
          typeof job === "string"
            ? { jobId: job }
            : {
                jobId: job[0],
                ...(job[1] === undefined ? {} : { pallets: job[1] }),
              },
        );
        const first = await world.get(some[0]!.jobId);
        return { customerId: first!.customerId, jobs: some };
      }),
    );
  const saving = async (
    set: { readonly stops?: Stops } & Values,
    shipmentId?: LoadId,
    rev?: number,
  ) =>
    ask(plans.save, {
      buildingId,
      set: {
        ...set,
        ...(set.stops ? { stops: await stopsOf(set.stops) } : {}),
      },
      ...(shipmentId
        ? { shipmentId, rev: rev ?? (await world.get(shipmentId))!.updatedAt }
        : {}),
    });
  /** Saves it, on a new truck unless one is given. */
  const save = async (...args: Parameters<typeof saving>) => {
    const answer = await saving(...args);
    expectWritten(answer);
    return expectAllowed(answer) as Values & { readonly documentId: LoadId };
  };
  const plan = async (stops: Stops, more: Values = {}) =>
    (await save({ stops, ...more })).documentId;
  const view = (shipmentId?: string) =>
    read<PlanView>(plans.screen, shipmentId ? { shipmentId } : {});
  const truckOf = async (shipmentId: string) => (await view(shipmentId)).truck!;
  /** "Siam 3, Hana 2" */
  const told = async (shipmentId: string) =>
    (await truckOf(shipmentId)).stops
      .map(({ customer, pallets }) => `${customer.name} ${pallets}`)
      .join(", ");
  const changeJob = async (jobId: JobId, fields: Values) =>
    done(jobs.change, {
      jobId,
      rev: (await world.get(jobId))!.updatedAt,
      ...fields,
    });
  const scan = (shipmentId: string | undefined, palletId: string, more = {}) =>
    own.putting([palletId as never], {
      ...(shipmentId ? { shipmentId } : {}),
      scanned: true,
      ...more,
    });
  const book = async () =>
    (await world.rows("stockHistory")).map(({ text }) => text.key);
  const lastEntry = async () => (await world.rows("stockHistory")).at(-1)!;
  const undoLast = async (key: string) => {
    const entry = (await world.rows("stockHistory"))
      .filter(({ text, undoneAt }) => text.key === key && !undoneAt)
      .at(-1)!;
    return ask(history.undo, { historyId: entry._id });
  };
  const open = () =>
    read<{
      filling: Values[];
      left: Values[];
      planned: Values[];
      planning: string;
    }>(loads.open);
  return {
    ...own,
    ...{ mali, m, siam, hana, steps, saving, save, plan, view, truckOf, told },
    ...{ changeJob, scan, book, lastEntry, undoLast, open, stopsOf },
  };
}
export type PlanWorld = Awaited<ReturnType<typeof planWorld>>;
