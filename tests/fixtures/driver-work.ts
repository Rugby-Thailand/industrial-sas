/**
 * Codes at the door among everything else that happens at random. It works out
 * by itself which codes a change has to end and which notes it takes off, from
 * what happened and not from what the server keeps, and compares that in both
 * directions with the rows, with the list of our people and with the page of
 * every driver. A code has to be over when:
 * - its day or its rule is, or everything is scanned;
 * - it is of a planned truck that left, was cancelled, is on another day or at
 *   another building, or has nothing left to take;
 * - a truck left with a pallet of its note. Only when both trucks are planned
 *   it is the truck of another driver: then the note goes, and the code stays;
 * - it is for the next truck, says nothing, and one left that was begun since.
 */
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { sha256Hex } from "../../convex/lib/idempotency";
import { flowRules } from "../../convex/model/stock/flow";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as driver from "../../convex/stock/driver";
import * as driverCodes from "../../convex/stock/driverCodes";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as planning from "../../convex/stock/plans";
import * as settings from "../../convex/stock/settings";
import type { chance } from "./chance";
import { call, type StockWorld } from "./stock-world";

type Truck = Doc<"stockShipments">;
interface State {
  readonly finishedGoodsPallets: readonly Doc<"finishedGoodsPallets">[];
  readonly finishedGoodsPlacements: readonly Doc<"finishedGoodsPlacements">[];
  readonly stockShipments: readonly Truck[];
  readonly stockDispatches: readonly Doc<"stockDispatches">[];
  readonly stockPalletLines: readonly Doc<"stockPalletLines">[];
  readonly stockSettings: readonly Doc<"stockSettings">[];
}
type Action = readonly [fn: unknown, args: object];
type Choice = readonly [often: number, step: Action | false | undefined];
interface Seen {
  readonly rev: number;
  readonly said: readonly string[] | null;
  readonly customers: readonly {
    readonly pallets: readonly {
      readonly number: string;
      readonly state: string;
    }[];
    readonly goes: number;
  }[];
}
interface Door {
  readonly code: string;
  readonly row: Doc<"stockDriverCodes">;
  readonly seen: Seen;
}
/** What a change does to a code, or nothing. */
type Fate = { readonly over: string } | { readonly noteOff: string };

const handlerOf = (fn: unknown) =>
  (fn as { _handler: (ctx: unknown, args: object) => Promise<unknown> })
    ._handler;
const ANYWAY = ["TOO_EARLY", "SAME_COLOUR", "OTHER_DAY", "ON_A_PLAN"];

/** What `make` runs, with a code that is the same for the same seed. */
const make = {
  _handler: (ctx: unknown, args: Record<string, unknown>) => {
    const { requestId: _none, ...own } = args;
    return handlerOf(driverCodes.keep)(ctx, own);
  },
};
/** A phone has no request id, and its answer is not that of a command. */
const say = {
  _handler: async (ctx: unknown, args: Record<string, unknown>) => {
    const { code, pallets, rev } = args;
    const answer = (await handlerOf(driver.say)(ctx, {
      ...{ code, pallets, rev },
    })) as { said: boolean; why?: string };
    return {
      ok: true,
      value: { written: answer.said, error: { code: `SAID_${answer.why}` } },
    };
  },
};

const isOpen = (truck: Truck | undefined) =>
  truck?.status === "PLANNED" || truck?.status === "LOADING";
/** What it takes: the jobs that did not leave its plan. */
const goingOf = ({ stops = [] }: Truck) =>
  stops.flatMap(({ jobs }) => jobs.filter(({ off }) => !off));
const freeIn = ({ pallets }: Seen["customers"][number]) =>
  pallets.flatMap(({ number, state }) => (state === "free" ? [number] : []));
const isFewer = (row: Seen["customers"][number]) =>
  row.goes < freeIn(row).length;
/** The jobs with pieces on a pallet that is here. */
const jobsOn = (state: State, palletId: string) =>
  state.stockPalletLines.flatMap((line) =>
    line.palletId === palletId && line.here ? [line.jobId as string] : [],
  );

export async function driverWork(
  world: StockWorld,
  { likely, one, some }: ReturnType<typeof chance>,
  steps: number,
) {
  const { warehouseId, buildingId, otherBuildingId } = world;
  const codes = await Promise.all(
    Array.from({ length: steps }, async (_, i) => {
      const code = String(i).padStart(43, "A");
      return [code, await sha256Hex(code)] as const;
    }),
  );
  let made = 0;
  let doors: readonly Door[] = [];
  /** What is on the truck of each code, as our people read it. */
  const trucks = new Map<string, string>();
  const over = new Set<string>();
  const today = () =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
      Date.now(),
    );

  /** What drivers do, and our people about it. */
  const choices = (state: State): Choice[] => {
    const plans = state.stockShipments.filter(
      (row) => row.stops && isOpen(row),
    );
    const isOpened = (id?: string) =>
      doors.some(({ row }) => row.shipmentId === id);
    // Mostly for a truck that has none yet: a new one ends the one before.
    const without = plans.filter(({ _id }) => !isOpened(_id) || likely(0.1));
    // And for one with goods to load, not for one whose goods are not made.
    const goodsFor = (truck: Truck) =>
      state.finishedGoodsPallets.filter(
        (pallet) =>
          !pallet.shipmentId &&
          (pallet.placementId ?? pallet.waitingBuildingId) &&
          jobsOn(state, pallet._id).some((id) =>
            goingOf(truck).some(({ jobId }) => jobId === id),
          ),
      ).length;
    const full = likely(0.8)
      ? without.filter((truck) => goodsFor(truck) > 1)
      : [];
    const truck = likely(0.7) ? one(full.length ? full : without) : undefined;
    const door = one(doors);
    const freeAt = (door: Door | undefined) =>
      (door?.seen.customers ?? []).flatMap(freeIn);
    const free = freeAt(door);
    // As many as go, of each customer, or whatever.
    const fitting = (door?.seen.customers ?? []).flatMap((row) =>
      row.goes && likely(0.7) ? some(freeIn(row), row.goes) : [],
    );
    // Goods of a planned truck, which left with another one. Often those that
    // its driver named.
    const waits = one(doors.filter(({ row }) => row.shipmentId));
    const gone = one(
      (likely(0.7) && waits?.row.note?.numbers) || freeAt(waits),
    );
    const goods = state.finishedGoodsPallets.find(({ code }) => code === gone);
    const noted = one(doors.filter(({ row }) => row.note));
    const answered = noted && { codeId: noted.row._id, rev: noted.row.rev };
    // Another planned truck shares a job with the one of a note, and takes a
    // pallet that this driver named.
    const mine = one(doors.filter(({ row }) => row.note && row.shipmentId));
    const others = plans.filter(({ _id }) => _id !== mine?.row.shipmentId);
    const named = state.finishedGoodsPallets.filter(({ _id }) =>
      mine?.row.note?.palletIds.includes(_id),
    );
    const takes = named.flatMap((pallet) => {
      const jobs = jobsOn(state, pallet._id);
      const other = others.find((one) =>
        goingOf(one).some(({ jobId }) => jobs.includes(jobId)),
      );
      return other && !pallet.shipmentId ? [{ other, pallet }] : [];
    })[0];
    const taken = state.stockShipments.find(
      (truck) =>
        isOpen(truck) &&
        truck._id !== mine?.row.shipmentId &&
        named.some(({ shipmentId }) => shipmentId === truck._id),
    );
    // Or somebody puts it on a truck that has no plan.
    const byHand = one(named.filter(({ shipmentId }) => !shipmentId));
    const planOf = plans.find(({ _id }) => _id === mine?.row.shipmentId);
    const shared = one(named.flatMap(({ _id }) => jobsOn(state, _id)));
    const stop = planOf?.stops!.find(({ jobs }) =>
      jobs.some(({ jobId, off }) => jobId === shared && !off),
    );
    // The office takes fewer of a job than the driver sees here.
    const many = one(
      doors.filter(({ seen }) =>
        seen.customers.some((row) => row.goes > 1 && !isFewer(row)),
      ),
    );
    const lots = plans.find(({ _id }) => _id === many?.row.shipmentId);
    // The next truck, begun since its code, while the driver says nothing.
    const nextOnes = doors.filter(({ row }) => !row.shipmentId && !row.note);
    const next = state.stockShipments.find(
      (truck) =>
        truck.unplanned &&
        isOpen(truck) &&
        nextOnes.some(
          ({ row }) =>
            row.buildingId === truck.buildingId &&
            row.createdAt <= truck.createdAt,
        ),
    );
    const own = state.stockSettings[0];
    const { plan, scan } = flowRules(own ?? null);
    const on = own?.trucks?.driver === true;
    return [
      [
        doors.length < 3 && (truck || !isOpened() || likely(0.1)) ? 70 : 3,
        [
          make,
          {
            buildingId: likely(0.9) ? buildingId : otherBuildingId,
            ...(truck ? { shipmentId: truck._id } : {}),
            codeHash: codes[made]![1],
          },
        ],
      ],
      [
        140,
        door &&
          free.length > 0 && [
            say,
            {
              code: door.code,
              pallets: likely(0.6) ? fitting : likely(0.8) ? some(free, 4) : [],
              rev: door.row.rev - (likely(0.1) ? 1 : 0),
            },
          ],
      ],
      [
        25,
        answered && [
          driverCodes.yes,
          {
            ...{ ...answered, truck: trucks.get(answered.codeId) ?? "" },
            ...(likely(0.8) ? { anyway: ANYWAY } : {}),
          },
        ],
      ],
      [10, answered && [driverCodes.no, answered]],
      [
        60,
        waits &&
          goods && [
            dayChecks.answer,
            {
              ...{ buildingId: waits.row.buildingId, day: today() },
              ...{ truckIds: [], palletIds: [goods._id] },
            },
          ],
      ],
      [
        500,
        !taken &&
          !takes &&
          stop && [
            planning.save,
            {
              buildingId: planOf!.buildingId,
              set: {
                leavesOn: today(),
                stops: [
                  {
                    customerId: stop.customerId,
                    jobs: [{ jobId: shared!, pallets: 1 }],
                  },
                ],
              },
            },
          ],
      ],
      [
        300,
        takes && [
          loads.put,
          {
            buildingId: takes.other.buildingId,
            shipmentId: takes.other._id,
            ...{ palletIds: [takes.pallet._id], anyway: ANYWAY },
          },
        ],
      ],
      [
        !taken && !takes && byHand ? 30 : 0,
        byHand && [
          loads.put,
          {
            buildingId: mine!.row.buildingId,
            ...{ palletIds: [byHand._id], anyway: ANYWAY },
          },
        ],
      ],
      [300, taken && [loads.leave, { shipmentId: taken._id }]],
      [40, next && [loads.leave, { shipmentId: next._id }]],
      [
        120,
        lots && [
          planning.save,
          {
            ...{ buildingId: lots.buildingId, shipmentId: lots._id },
            rev: lots.updatedAt,
            set: {
              stops: lots.stops!.flatMap(({ customerId, jobs }) => {
                const kept = jobs.filter(({ off }) => !off);
                return kept.length
                  ? [
                      {
                        customerId,
                        jobs: kept.map(({ jobId }) => ({ jobId, pallets: 1 })),
                      },
                    ]
                  : [];
              }),
            },
          },
        ],
      ],
      // Switched off, or useless, for a while only.
      [on ? 1 : 80, [dayChecks.saveSettings, { set: { driver: !on } }]],
      [
        plan === "off" ? 40 : 2,
        [
          settings.save,
          { set: { flow: { plan: plan === "off" ? "skip" : "off" } } },
        ],
      ],
      [
        plan === "must" ? 40 : 3,
        [
          settings.save,
          { set: { flow: { plan: plan === "must" ? "skip" : "must" } } },
        ],
      ],
      [
        scan === "must" ? 80 : 2,
        [
          settings.save,
          { set: { flow: { scan: scan === "must" ? "off" : "must" } } },
        ],
      ],
    ];
  };

  /** What this change has to do to a code. */
  const fateOf = (
    { row }: Door,
    before: State,
    after: State,
    /** What left with it. */
    fresh: State["stockDispatches"],
  ): Fate | undefined => {
    const own = after.stockSettings[0];
    const { plan, scan } = flowRules(own ?? null);
    const truckOf = (id: string) =>
      after.stockShipments.find(({ _id }) => _id === id)!;
    if (row.day !== today()) return { over: "at midnight" };
    if (!own?.trucks?.driver) return { over: "with its rule" };
    if (scan === "must") return { over: "as everything is scanned" };
    if (row.shipmentId) {
      const was = before.stockShipments.find(
        ({ _id }) => _id === row.shipmentId,
      )!;
      const now = truckOf(row.shipmentId);
      if (plan === "off") return { over: "without plans" };
      if (now.status === "SENT") return { over: "with its truck" };
      if (!isOpen(now)) return { over: "with a cancelled plan" };
      if (now.leavesOn !== was.leavesOn || now.buildingId !== was.buildingId)
        return { over: "as its truck was moved" };
      if (!goingOf(now).length) return { over: "as its truck is empty" };
    } else if (plan === "must") return { over: "as trucks need a plan" };
    const named = fresh.filter(({ pallets }) =>
      pallets.some(({ palletId }) => row.note?.palletIds.includes(palletId)),
    );
    if (named.length)
      return row.shipmentId &&
        named.every(({ shipmentId }) => truckOf(shipmentId).stops)
        ? { noteOff: "a note was taken off by another planned truck" }
        : {
            over: row.shipmentId
              ? "as its pallets left without a plan"
              : "as its pallets left",
          };
    const isNext =
      !row.shipmentId &&
      !row.note &&
      fresh.some(({ shipmentId, buildingId: at }) => {
        const { unplanned, createdAt } = truckOf(shipmentId);
        return at === row.buildingId && unplanned && createdAt >= row.createdAt;
      });
    return isNext ? { over: "with the next truck" } : undefined;
  };

  /**
   * What the phone of a planned truck shows, against what is here: every
   * pallet of its jobs that stands in the building and is on no other truck.
   */
  const phoneBroken = ({ row, seen }: Door, state: State): string[] => {
    const truck = state.stockShipments.find(
      ({ _id }) => _id === row.shipmentId,
    );
    if (!truck) return [];
    const wrong: string[] = [];
    const going = goingOf(truck);
    const othersTake = (job: string) =>
      state.stockShipments.some(
        (one) =>
          one !== truck &&
          isOpen(one) &&
          goingOf(one).some(({ jobId }) => jobId === job),
      );
    const isHere = (pallet: Doc<"finishedGoodsPallets">) => {
      const at =
        state.finishedGoodsPlacements.find(
          ({ _id }) => _id === pallet.placementId,
        )?.buildingId ?? pallet.waitingBuildingId;
      return (
        at === row.buildingId &&
        (!pallet.shipmentId || pallet.shipmentId === truck._id) &&
        jobsOn(state, pallet._id).some((id) =>
          going.some(({ jobId }) => jobId === id),
        )
      );
    };
    const here = state.finishedGoodsPallets.filter(isHere);
    const listed = seen.customers.flatMap(({ pallets }) => pallets);
    const numbers = (some: readonly { number: string }[]) =>
      some.map(({ number }) => number).sort();
    if (
      numbers(listed).join() !==
      numbers(here.map(({ code }) => ({ number: code }))).join()
    )
      wrong.push("a phone lists other pallets than are here for its truck");
    for (const one of seen.customers) {
      const free = freeIn(one).length;
      if (one.goes > free || (free && !one.goes))
        wrong.push(`${one.goes} of ${free} go`);
      // The office said how many of a job go. Those on the truck are of them.
      const jobs = one.pallets.map(({ number }) => jobsNumbered(state, number));
      if (jobs.some(({ length }) => length !== 1)) continue;
      // Without a number a plan takes what the other plans leave.
      const isOpenEnded = jobs.flat().some((job) => {
        const { pallets } = going.find(({ jobId }) => jobId === job)!;
        return !pallets && othersTake(job);
      });
      if (isOpenEnded) continue;
      let go = 0;
      for (const job of new Set(jobs.flat())) {
        const states = one.pallets.flatMap(({ state }, i) =>
          jobs[i]![0] === job ? [state] : [],
        );
        const can = states.filter((state) => state === "free").length;
        const on = state.finishedGoodsPallets.filter(
          ({ _id, shipmentId }) =>
            shipmentId === truck._id && jobsOn(state, _id).includes(job),
        ).length;
        const fixed = going.find(({ jobId }) => jobId === job)?.pallets;
        go += Math.min(can, Math.max(0, (fixed ?? Infinity) - on));
      }
      if (one.goes !== go) wrong.push(`${one.goes} of ${free} go, not ${go}`);
    }
    return wrong;
  };
  const jobsNumbered = (state: State, number: string) =>
    jobsOn(
      state,
      state.finishedGoodsPallets.find(({ code }) => code === number)!._id,
    );
  const jobsListed = (state: State, { pallets }: Seen["customers"][number]) => [
    ...new Set(pallets.flatMap(({ number }) => jobsNumbered(state, number))),
  ];
  /** The driver said what can still go, and no more than the phone says. */
  const saidWhatGoes = ({ row, seen }: Door, state: State) =>
    row.note!.numbers.every((number) =>
      seen.customers.flatMap(freeIn).includes(number),
    ) &&
    seen.customers.every((one) => {
      const free = freeIn(one);
      const said = free.filter((number) => row.note?.numbers.includes(number));
      return (
        one.goes === free.length ||
        !said.length ||
        (said.length <= one.goes && jobsListed(state, one).length === 1)
      );
    });

  /** What is wrong with the codes after a step, and what happened to them. */
  const follow = async (
    before: State,
    after: State,
    [fn, args]: Action,
    answer: string,
  ) => {
    const wrong: string[] = [];
    const happened: string[] = [];
    const written = answer === "written";
    const rows = (await world.rows(
      "stockDriverCodes",
    )) as Doc<"stockDriverCodes">[];
    const routes = await world.rows("stockDriverRoutes");
    const codeOf = (id: Id<"stockDriverCodes">) => {
      const route = routes.find(({ codeId }) => codeId === id);
      return codes.find(([, hash]) => hash === route?.codeHash)![0];
    };
    const had = new Set<string>(before.stockDispatches.map(({ _id }) => _id));
    const fresh = after.stockDispatches.filter(({ _id }) => !had.has(_id));
    const { shipmentId } = args as { shipmentId?: string };
    const isMade = fn === make && written;
    if (fn === driverCodes.yes && answer === "JOB_IS_ON") {
      const { codeId } = args as { codeId?: string };
      const door = doors.find(({ row }) => row._id === codeId)!;
      happened.push(answer);
      if (saidWhatGoes(door, before))
        wrong.push("a driver said what goes, and it is too many");
    }
    const next: Omit<Door, "seen">[] = [];
    for (const door of doors) {
      const isReplaced =
        isMade &&
        (shipmentId
          ? door.row.shipmentId === shipmentId
          : !door.row.shipmentId &&
            door.row.buildingId ===
              (args as { buildingId: string }).buildingId);
      const fate = isReplaced
        ? { over: "with a new one" }
        : fateOf(door, before, after, fresh);
      const row = rows.find(({ _id }) => _id === door.row._id);
      if (fate && "over" in fate) {
        const why = `a code was over ${fate.over}`;
        happened.push(why);
        over.add(door.code);
        // Midnight has a clock of its own, which does not run here.
        if (row && row.day === today()) wrong.push(`${why}, and is kept`);
        continue;
      }
      if (!row) {
        wrong.push("a code is over, and nothing ended it");
        continue;
      }
      next.push({ ...door, row });
      if (fate) {
        happened.push(fate.noteOff);
        if (row.note || row.rev !== door.row.rev + 1)
          wrong.push(`${fate.noteOff}, and is kept`);
      } else if (
        row.rev !== door.row.rev &&
        !(written && (fn === say || fn === driverCodes.no))
      )
        wrong.push("a note changed, and nobody did that");
    }
    for (const row of rows)
      if (isMade && !doors.some((door) => door.row._id === row._id)) {
        const code = codeOf(row._id);
        if (over.has(code)) continue;
        made += 1;
        happened.push(
          row.shipmentId
            ? "a code opened a planned truck"
            : "a code opened the next truck",
        );
        next.push({ code, row });
      }
    const look = async (code: string) =>
      (await call(world, driver.look, { code })) as unknown as Seen | null;
    const looked: Door[] = [];
    for (const door of next) {
      const seen = await look(door.code);
      if (!seen) {
        wrong.push("a code that is open opens nothing");
        continue;
      }
      if ((seen.said ?? []).join() !== (door.row.note?.numbers ?? []).join())
        wrong.push("a phone shows another note than there is");
      looked.push({ ...door, seen });
      wrong.push(...phoneBroken({ ...door, seen }, after));
      if (seen.customers.some(isFewer))
        happened.push("fewer went with a truck than its driver saw");
    }
    doors = looked;
    for (const code of over)
      if (await look(code)) wrong.push("a code that is over opens again");
    const listed = await Promise.all(
      [buildingId, otherBuildingId].map(async (id) => {
        const { value } = (await call(world, driverCodes.open, {
          ...{ warehouseId, buildingId: id },
        })) as unknown as {
          value: { codes: { id: string; note: { truck: string } | null }[] };
        };
        for (const { id, note } of value.codes)
          trucks.set(id, note?.truck ?? "");
        return value.codes.map((code) => code.id);
      }),
    );
    const open = doors.map(({ row }) => row._id as string).sort();
    if (listed.flat().sort().join() !== open.join())
      wrong.push("our people see other codes than there are");
    if (
      written &&
      over.size &&
      (fn === history.undo || fn === loads.takeBack || fn === dayChecks.reopen)
    )
      happened.push("something was taken back after a code was over");
    if (fn === say) happened.push(written ? "a driver said it" : answer);
    if (fn === driverCodes.yes && written)
      happened.push("somebody said yes to a driver");
    if (fn === driverCodes.no && written)
      happened.push("somebody said no to a driver");
    return { wrong, happened };
  };
  return { choices, follow };
}
