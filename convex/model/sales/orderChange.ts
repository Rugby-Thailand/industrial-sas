/**
 * What a change of a running order does to its jobs, and what is left of an
 * order when its rest is closed. Pure. Amounts are in thousandths, as in
 * `amountOf`; a day of `null` is what has no day yet.
 */
import { sum } from "./orders";

type Day = string | null;
/** Pieces of one item by the day they go. */
export type ByDay = ReadonlyMap<Day, number>;

/** A job of an item. `day` is the one the order last told it. */
export interface ToldJob {
  readonly id: string;
  readonly day: Day;
  /** What it is to make in all; 0 once it was cancelled. */
  readonly ordered: number;
  /** Packed on it: here or sent. */
  readonly packed: number;
  /** Of what is packed: still here. */
  readonly here: number;
}
/** In the order they are to be done. A `CHANGE` may be what the job is already. */
export type JobChange =
  | {
      readonly kind: "CHANGE";
      readonly id: string;
      readonly day: Day;
      readonly amount: number;
    }
  | { readonly kind: "ADD"; readonly day: Day; readonly amount: number }
  /**
   * A job gives so much of its own (`gives`) to a job for another day, which
   * makes `amount` in all. So many boxes that are packed go along (`moves`).
   * `needed`: without that the job has too many packed.
   */
  | {
      readonly kind: "SPLIT";
      readonly id: string;
      readonly day: Day;
      readonly amount: number;
      readonly gives: number;
      readonly moves: number;
      readonly needed: boolean;
    }
  | { readonly kind: "CLOSE"; readonly id: string };
export type JobChanges =
  | { readonly ok: true; readonly changes: readonly JobChange[] }
  /** So many are packed, which is more than there is room for now. */
  | { readonly ok: false; readonly packed: number };

const packedOf = (jobs: readonly ToldJob[]) =>
  sum(jobs.map(({ packed }) => packed));

/**
 * The jobs of one item, from what was agreed before to what is agreed now. A
 * day that stays the same leaves its jobs alone. A job whose day went takes
 * another day before a new job is made, the ones with most packed first. Of
 * what waited without a day, boxes that are packed go along to a new day. A
 * job never gets fewer than are packed on it, and one with something packed is
 * never closed here.
 */
export function changeJobs(
  before: ByDay,
  after: ByDay,
  jobs: readonly ToldJob[],
  /** Another product: its jobs cannot be used for the new one. */
  sameProduct: boolean,
  /** A job gives boxes away also when it has room for them. */
  mayShare = true,
): JobChanges {
  const target = new Map([...after].filter(([, amount]) => amount > 0));
  const packed = packedOf(jobs);
  if (packed > (sameProduct ? sum(target.values()) : 0))
    return { ok: false, packed };
  if (!sameProduct)
    return {
      ok: true,
      changes: [
        ...jobs.map(({ id }) => ({ kind: "CLOSE" as const, id })),
        ...[...target].map(([day, amount]) => ({
          kind: "ADD" as const,
          day,
          amount,
        })),
      ],
    };

  const own = new Map<Day, ToldJob[]>();
  const free: ToldJob[] = [];
  const touched = new Set<Day>();
  for (const job of jobs) {
    // A removed day's departures have no new delivery. Leave them on the
    // original job and give only the pieces still here to the new days.
    const sent = !target.has(job.day) && job.packed > job.here;
    const day = sent ? null : job.day;
    if (target.has(day)) {
      own.set(day, [...(own.get(day) ?? []), job]);
      if (sent) touched.add(day);
    } else free.push(job);
  }
  for (const [day, amount] of target)
    if (amount !== (before.get(day) ?? 0)) touched.add(day);

  // More is packed for a day than it has now: a whole job goes elsewhere.
  for (const day of touched) {
    const group = own.get(day) ?? [];
    for (;;) {
      const over = packedOf(group) - target.get(day)!;
      if (over <= 0 || group.length < 2) break;
      const byPacked = group
        .filter((job) => job.packed === job.here)
        .sort((a, b) => a.packed - b.packed);
      if (!byPacked.length) break;
      const goes =
        byPacked.find((job) => job.packed >= over) ?? byPacked.at(-1)!;
      group.splice(group.indexOf(goes), 1);
      free.push(goes);
    }
  }

  // The same number for a day without a job: somebody took it away, and this
  // change does not speak of it.
  const empty = [...target]
    .filter(([day]) => !own.has(day) && touched.has(day))
    .sort(([, a], [, b]) => b - a);
  const closes: JobChange[] = [];
  const joined = new Set<string>();
  const room = (day: Day) => target.get(day)! - packedOf(own.get(day) ?? []);
  for (const job of free.sort((a, b) => b.packed - a.packed)) {
    if (empty.length > 0 && empty[0]![1] >= job.packed) {
      own.set(empty.shift()![0], [job]);
      continue;
    }
    if (job.packed === 0) {
      closes.push({ kind: "CLOSE", id: job.id });
      continue;
    }
    const [day] = [...own.keys()].sort((a, b) => room(b) - room(a));
    // No single day fits. Anchor the job where it has the most room and
    // split the excess below, just like a day that became smaller.
    if (day === undefined || room(day) < job.packed) {
      if (empty.length && (day === undefined || empty[0]![1] >= room(day))) {
        // Give packed pieces to the earlier of two equal deliveries first.
        let last = 0;
        while (empty[last + 1]?.[1] === empty[0]![1]) last++;
        const [anchor] = empty.splice(last, 1);
        own.set(anchor![0], [job]);
        continue;
      }
      if (day === undefined || room(day) <= 0)
        return { ok: false, packed: job.packed };
    }
    own.get(day)!.push(job);
    joined.add(job.id);
    touched.add(day);
  }

  const splits: JobChange[] = [];
  const adds: JobChange[] = [];
  const take = (day: Day, amount: number, joining = false) => {
    const split = splitFor(own, target, touched, splits, {
      day,
      amount,
      joining,
      mayShare,
    });
    if (!split) return false;
    splits.push(split.change);
    const group = own.get(split.from)!;
    group[group.findIndex((job) => job.id === split.change.id)] = split.rest;
    if (joining) {
      target.set(day, target.get(day)! - split.change.amount);
      touched.add(day);
    }
    return true;
  };
  for (const [day, amount] of empty)
    if (!take(day, amount)) adds.push({ kind: "ADD", day, amount });

  // A day that gave pieces away must keep the rest of its job. Other
  // occupied days can take packed pieces instead of making more.
  for (const [day, group] of own) {
    if (
      group.some((job) =>
        splits.some((one) => one.kind === "SPLIT" && one.id === job.id),
      )
    )
      continue;
    while (room(day) > 0) {
      if (!take(day, room(day), true)) break;
    }
  }

  const changes: JobChange[] = [];
  for (const day of touched) {
    const group = own.get(day);
    if (group === undefined) continue;
    const amount = target.get(day)!;
    if (packedOf(group) > amount) return { ok: false, packed: packedOf(group) };
    for (const [job, gets] of share(group, amount, joined)) {
      if (gets > 0) {
        changes.push({ kind: "CHANGE", id: job.id, day, amount: gets });
        continue;
      }
      // Nothing stays of a job that gave its boxes away: then it goes itself.
      const last = splits
        .map((one) => one.kind === "SPLIT" && one.id === job.id)
        .lastIndexOf(true);
      const split = splits[last];
      if (split?.kind === "SPLIT")
        splits[last] = {
          kind: "CHANGE",
          id: job.id,
          day: split.day,
          amount: split.amount,
        };
      else changes.push({ kind: "CLOSE", id: job.id });
    }
  }
  return { ok: true, changes: [...splits, ...changes, ...closes, ...adds] };
}

/**
 * The job that gives some of its own to a day without one: of what waited,
 * when something of it is packed, or of a day with more packed than it has.
 * A necessary split may take several days. The next one sees only the rest.
 */
function splitFor(
  own: ReadonlyMap<Day, readonly ToldJob[]>,
  target: ByDay,
  touched: ReadonlySet<Day>,
  splits: readonly JobChange[],
  {
    day,
    amount,
    joining,
    mayShare,
  }: {
    readonly day: Day;
    readonly amount: number;
    readonly joining: boolean;
    readonly mayShare: boolean;
  },
) {
  for (const from of [...touched].sort((a) => (a === null ? -1 : 1))) {
    const group = own.get(from) ?? [];
    const has = target.get(from) ?? 0;
    const needed = packedOf(group) > has;
    if (
      from === day ||
      (!needed &&
        (!mayShare || joining || from !== null || packedOf(group) === 0))
    )
      continue;
    const less = sum(group.map(({ ordered }) => ordered)) - has;
    const gives = Math.min(
      amount,
      less,
      joining && day !== null ? packedOf(group) - has : amount,
    );
    if (gives <= 0) continue;
    const job = group.find(
      ({ id, ordered, packed, here }) =>
        here > 0 &&
        // Something of it still has to go on its own day.
        ordered > gives &&
        ordered - (packed - here) >= gives &&
        (needed || !splits.some((one) => "id" in one && one.id === id)),
    );
    if (job === undefined) continue;
    const gone = job.packed - job.here;
    const stays = job.ordered - gone - gives;
    // What is packed goes with the part that has a day, as far as that day has
    // room for it.
    const room = Math.max(0, has - (packedOf(group) - job.here));
    const moves =
      day === null
        ? Math.max(
            job.here - Math.min(stays, job.here),
            Math.min(gives, job.here - Math.min(room, job.here)),
          )
        : Math.min(gives, job.here);
    return {
      from,
      change: {
        kind: "SPLIT" as const,
        id: job.id,
        day,
        amount: joining ? gives : amount,
        gives,
        moves,
        needed,
      },
      rest: {
        ...job,
        ordered: job.ordered - gives,
        packed: job.packed - moves,
        here: job.here - moves,
      },
    };
  }
  return undefined;
}

/** So much over the jobs of one day, and never fewer than are packed. */
function share(
  group: readonly ToldJob[],
  amount: number,
  joined: ReadonlySet<string>,
): (readonly [ToldJob, number])[] {
  const has = new Map(
    group.map((job) => [
      job,
      joined.has(job.id) ? job.packed : Math.max(job.ordered, job.packed),
    ]),
  );
  let rest = amount - sum(has.values());
  const first =
    group.find(({ id, ordered }) => ordered > 0 && !joined.has(id)) ??
    group[0]!;
  if (rest > 0) has.set(first, has.get(first)! + rest);
  for (const job of [...group].sort(
    (a, b) => b.ordered - b.packed - (a.ordered - a.packed),
  )) {
    if (rest >= 0) break;
    const gives = Math.min(-rest, has.get(job)! - job.packed);
    has.set(job, has.get(job)! - gives);
    rest += gives;
  }
  return [...has];
}

/** What stays of one delivery when the rest of its item is closed. */
export interface RestOf<Delivery> {
  readonly of: Delivery;
  readonly amount: number;
  /** Of that: from stock. */
  readonly fromStock: number;
}
/**
 * What was sent of an item, and what is kept for them, over its deliveries.
 * `booked` is of one delivery, by its number, and `byDay` is what the jobs of a
 * day have: the first delivery of that day gets it first. Never more than was
 * ordered, also when more was packed.
 */
export function closeRest<
  Delivery extends {
    readonly no: number;
    readonly amount: number;
    readonly fromStock?: number | undefined;
    readonly on?: string | undefined;
  },
>(
  ordered: number,
  deliveries: readonly Delivery[],
  byDay: ByDay,
  booked: ReadonlyMap<number, number>,
  /** Of what waited, sent later: these have pieces of their own. */
  sent = 0,
): { readonly amount: number; readonly deliveries: RestOf<Delivery>[] } {
  const left = new Map(byDay);
  const stays = deliveries.map((of) => {
    const day = of.on ?? null;
    const stock = Math.min(of.amount, booked.get(of.no) ?? 0);
    const made = Math.min(of.amount - stock, left.get(day) ?? 0);
    left.set(day, (left.get(day) ?? 0) - made);
    return {
      of,
      amount: stock + made,
      // Without a day they are kept with the job, whatever they came from.
      fromStock: day === null ? Math.min(made, of.fromStock ?? 0) : stock,
    };
  });
  const own = sum(deliveries.map(({ amount }) => amount));
  const later = Math.min(
    Math.max(0, ordered - own - sent),
    left.get(null) ?? 0,
  );
  return {
    amount: sum(stays.map(({ amount }) => amount)) + sent + later,
    deliveries: stays.filter(({ amount }) => amount > 0),
  };
}
