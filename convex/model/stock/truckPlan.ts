/**
 * The plan of a truck: which jobs go on it, in the order in which it visits
 * their customers. The office plans jobs, not pallets, so a job can be on a
 * plan before anything of it is packed.
 *
 * The first stop goes in last. A job leaves its plan by itself when its day
 * moves or nothing of it is left to send; it stays in the row where it stood,
 * marked `off`, so that it can come back to the same place.
 */
import type { IsoDate } from "../hr/calendar";
import type { TruckSize } from "./trucks";

/** The most customers and jobs of one truck. Its pallets: `MAX_PALLETS`. */
export const MAX_STOPS = 20;
export const MAX_PLAN_JOBS = 60;

export type OffReason = "DAY" | "DONE" | "CANCELLED" | "CUSTOMER";

export interface PlannedJob<Job extends string = string> {
  readonly jobId: Job;
  /** Only so many of its pallets. Missing: all that no other truck takes. */
  readonly pallets?: number | undefined;
  /** The day the job left on when it was planned. */
  readonly day: IsoDate;
  /** It left the plan by itself. `seen`: somebody read that. */
  readonly off?:
    | {
        readonly why: OffReason;
        readonly at: number;
        readonly seen?: true | undefined;
      }
    | undefined;
}

export interface PlannedStop<
  Job extends string = string,
  Customer extends string = string,
> {
  readonly customerId: Customer;
  readonly jobs: readonly PlannedJob<Job>[];
}

/**
 * Is it filled on the loading page: a truck without a plan, or one with stops?
 * Every other shipment is planned with its pallets on the storage map.
 */
export const isTruck = (shipment: {
  readonly unplanned?: true | undefined;
  readonly stops?: readonly unknown[] | undefined;
}) => shipment.unplanned === true || shipment.stops !== undefined;

/** The stops as the truck visits them, without the jobs that left the plan. */
export const goingStops = <Job extends string, Customer extends string>(
  stops: readonly PlannedStop<Job, Customer>[] | undefined,
): PlannedStop<Job, Customer>[] =>
  (stops ?? []).flatMap((stop) => {
    const jobs = stop.jobs.filter(({ off }) => off === undefined);
    return jobs.length ? [{ ...stop, jobs }] : [];
  });

/** The first stop goes in last. */
export const loadingOrder = <Stop>(stops: readonly Stop[]): Stop[] =>
  [...stops].reverse();

/** This stop is visited one earlier. The first one stays where it is. */
export function oneEarlier<Stop>(stops: readonly Stop[], index: number) {
  const next = [...stops];
  const [stop] = index > 0 ? next.splice(index, 1) : [];
  if (stop !== undefined) next.splice(index - 1, 0, stop);
  return next;
}

/** What a plan has to know about a job to keep it. */
export interface JobFacts {
  readonly status: "OPEN" | "CLOSED";
  readonly closedBecause?: "ALL_LEFT" | "CANCELLED" | undefined;
  readonly customerId: string;
  /** Missing: no day yet, so it is of no truck. */
  readonly deliveryOn?: IsoDate | undefined;
}

/**
 * Why a job is not of this truck any more. Its day may be the one it was
 * planned with, or the day of the truck: a late job goes along as it is.
 */
export function whyOff(
  job: JobFacts,
  planned: {
    readonly customerId: string;
    readonly day: IsoDate;
    readonly leavesOn: IsoDate;
  },
): OffReason | null {
  if (job.status !== "OPEN")
    return job.closedBecause === "CANCELLED" ? "CANCELLED" : "DONE";
  if (job.customerId !== planned.customerId) return "CUSTOMER";
  return job.deliveryOn === planned.day || job.deliveryOn === planned.leavesOn
    ? null
    : "DAY";
}

/**
 * The stops after these jobs changed: a job that does not fit leaves, one that
 * fits again comes back where it stood. Null: nothing changes.
 */
export function followed<Job extends string, Customer extends string>(
  plan: {
    readonly stops: readonly PlannedStop<Job, Customer>[];
    readonly leavesOn: IsoDate;
  },
  /** Only the jobs that changed. */
  jobs: ReadonlyMap<string, JobFacts>,
  /** Another truck may have it by now. */
  mayReturn: (job: PlannedJob<Job>) => boolean,
  at: number,
) {
  const off: { readonly jobId: Job; readonly why: OffReason }[] = [];
  const back: Job[] = [];
  const stops = plan.stops.map((stop) => ({
    ...stop,
    jobs: stop.jobs.map((planned): PlannedJob<Job> => {
      const job = jobs.get(planned.jobId);
      if (!job) return planned;
      const why = whyOff(job, {
        customerId: stop.customerId,
        day: planned.day,
        leavesOn: plan.leavesOn,
      });
      if (!planned.off) {
        if (!why) return planned;
        off.push({ jobId: planned.jobId, why });
        return { ...planned, off: { why, at } };
      }
      if (why || !mayReturn(planned)) return planned;
      back.push(planned.jobId);
      const { off: _, ...again } = planned;
      return again;
    }),
  }));
  return off.length || back.length ? { stops, off, back } : null;
}

/**
 * Would more trucks take of a job than there is? Only one of them can take
 * "all that is left"; it needs at least one pallet.
 */
export function overPlanned(
  /** What each truck takes. Undefined: all that is left. */
  takes: readonly (number | undefined)[],
  /** Pallets that did not leave yet, packed or not. */
  due: number,
) {
  const rests = takes.filter((pallets) => pallets === undefined).length;
  const fixed = takes.reduce<number>((sum, pallets) => sum + (pallets ?? 0), 0);
  return rests > 1 || fixed + rests > due;
}

/** A pallet of a job, as this truck sees it. */
export interface PalletNow {
  readonly id: string;
  /** `held`: it is here but cannot leave. `away`: something else has it. */
  readonly state: "on" | "free" | "held" | "away";
}

export interface JobNow {
  readonly pallets: readonly PalletNow[];
  /** Pallets that are here too, but were not looked at one by one. */
  readonly more?: number;
  /** Pallets that nobody packed yet. */
  readonly toMake: number;
  /** What other trucks with a fixed number still take of it. */
  readonly others: number;
}

export interface JobTally<Job extends string = string> {
  readonly jobId: Job;
  /** So many of its pallets go with this truck. */
  readonly pallets: number;
  /** The most that could. */
  readonly most: number;
  readonly on: readonly string[];
  /** Pallets that are here and go next. */
  readonly next: readonly string[];
  readonly held: readonly string[];
  /** Still to be packed, or not looked at. */
  readonly coming: number;
}
export interface StopTally<
  Job extends string = string,
  Customer extends string = string,
> {
  readonly customerId: Customer;
  /** A pallet that jobs share is counted once. */
  readonly pallets: number;
  readonly on: number;
  /** Those that can still come: a pallet on hold is not waited for. */
  readonly waiting: number;
  readonly jobs: readonly JobTally<Job>[];
}

/** How many pallets a plan is now, stop by stop. */
export function tally<Job extends string, Customer extends string>(
  stops: readonly PlannedStop<Job, Customer>[],
  nowOf: (jobId: Job) => JobNow,
): StopTally<Job, Customer>[] {
  const counted = new Set<string>();
  return stops.map(({ customerId, jobs }) => {
    let [pallets, on, waiting] = [0, 0, 0];
    const count = (id: string) => {
      if (counted.has(id)) return false;
      counted.add(id);
      pallets += 1;
      return true;
    };
    const tallied = jobs.map(({ jobId, pallets: fixed }) => {
      const now = nowOf(jobId);
      const of = (state: PalletNow["state"]) =>
        now.pallets.flatMap((one) => (one.state === state ? [one.id] : []));
      const [mine, free, held] = [of("on"), of("free"), of("held")];
      const unseen = (now.more ?? 0) + now.toMake;
      const toCome = free.length + held.length + unseen;
      const most = mine.length + Math.max(0, toCome - now.others);
      let left =
        fixed === undefined
          ? most - mine.length
          : Math.min(Math.max(0, fixed - mine.length), toCome);
      const take = (some: readonly string[]) => {
        const taken = some.slice(0, left);
        left -= taken.length;
        return taken;
      };
      const go = mine.length + left;
      // One that goes with an earlier job anyway takes no room of its own.
      const next = take([
        ...free.filter((id) => counted.has(id)),
        ...free.filter((id) => !counted.has(id)),
      ]);
      const coming = Math.min(unseen, left);
      left -= coming;
      const stuck = take(held);
      for (const id of mine) if (count(id)) on += 1;
      for (const id of next) if (count(id)) waiting += 1;
      for (const id of stuck) count(id);
      pallets += coming;
      waiting += coming;
      return { jobId, pallets: go, most, on: mine, next, held: stuck, coming };
    });
    return { customerId, pallets, on, waiting, jobs: tallied };
  });
}

export const palletsIn = (stops: readonly Pick<StopTally, "pallets">[]) =>
  stops.reduce((sum, { pallets }) => sum + pallets, 0);

/**
 * So many pallets of later stops still have to go in. They would stand in the
 * way of this stop when its pallets are already on the truck.
 */
export const inTheWay = (
  stops: readonly Pick<StopTally, "waiting">[],
  stop: number,
) => stops.slice(stop + 1).reduce((sum, { waiting }) => sum + waiting, 0);

/**
 * The same plan without what does not fit, from the last stop up. What stands
 * on the truck already stays.
 */
export function withoutSome<Job extends string, Customer extends string>(
  stops: readonly PlannedStop<Job, Customer>[],
  room: number,
  count: (
    stops: readonly PlannedStop<Job, Customer>[],
  ) => readonly StopTally<Job, Customer>[],
): PlannedStop<Job, Customer>[] {
  let plan = [...stops];
  for (;;) {
    const now = count(plan);
    if (palletsIn(now) <= room) return plan;
    const last = now
      .flatMap(({ jobs }, stop) =>
        jobs.flatMap((job, at) =>
          job.pallets > job.on.length ? [{ stop, at, job }] : [],
        ),
      )
      .at(-1);
    if (!last) return plan;
    const pallets = last.job.pallets - 1;
    plan = plan.flatMap((stop, i) => {
      if (i !== last.stop) return [stop];
      const jobs = stop.jobs.flatMap((job, at) =>
        at !== last.at ? [job] : pallets ? [{ ...job, pallets }] : [],
      );
      return jobs.length ? [{ ...stop, jobs }] : [];
    });
  }
}

export interface Weight {
  readonly kg: number;
  /** Some pallets have no weight, or are not packed yet: it is at least this. */
  readonly atLeast: boolean;
}

/** What they weigh, as far as anybody weighed them. Null: nobody did. */
export function weightOf(
  /** Of each pallet that goes. */
  weights: readonly (number | undefined)[],
): Weight | null {
  const known = weights.flatMap((kg) => (kg === undefined ? [] : [kg]));
  return known.length
    ? {
        kg: Math.round(known.reduce((sum, kg) => sum + kg, 0)),
        atLeast: known.length < weights.length,
      }
    : null;
}

/** The smallest truck that takes it all and is not this one. */
export const biggerTruck = (
  sizes: readonly TruckSize[],
  { id }: Pick<TruckSize, "id">,
  pallets: number,
  weight: Weight | null,
): TruckSize | null =>
  sizes
    .filter(
      (size) =>
        size.id !== id &&
        size.pallets >= pallets &&
        (size.kg === undefined || !weight || size.kg >= weight.kg),
    )
    .sort(
      (a, b) =>
        a.pallets - b.pallets || (a.kg ?? Infinity) - (b.kg ?? Infinity),
    )[0] ?? null;
