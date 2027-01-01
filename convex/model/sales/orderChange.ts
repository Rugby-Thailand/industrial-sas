/**
 * What a change of a running order does to its jobs, and what is left of an
 * order when its rest is closed. Pure. Amounts are in thousandths, as in
 * `amountOf`; a day of `null` is what has no day yet.
 */

/** Pieces of one item by the day they go. */
export type ByDay = ReadonlyMap<string | null, number>;

/** A job of an item, by what the order last told it. */
export interface ToldJob {
  readonly id: string;
  readonly day: string | null;
  /** Packed on it: here or sent. */
  readonly packed: number;
}
export type JobChange =
  | {
      readonly kind: "CHANGE";
      readonly id: string;
      readonly day: string | null;
      readonly amount: number;
    }
  | {
      readonly kind: "ADD";
      readonly day: string | null;
      readonly amount: number;
    }
  | { readonly kind: "CLOSE"; readonly id: string };
export type JobChanges =
  | { readonly ok: true; readonly changes: readonly JobChange[] }
  /** So many are packed, which is more than there is room for now. */
  | { readonly ok: false; readonly packed: number };

const sum = (all: Iterable<number>) =>
  [...all].reduce((total, one) => total + one, 0);

/**
 * The jobs of one item, from what was agreed before to what is agreed now. A
 * day that stays the same leaves its job alone. A job whose day went takes
 * another day before a new job is made, the ones with most packed first. A job
 * never gets fewer than are packed on it, and one with something packed is
 * never closed here.
 */
export function changeJobs(
  before: ByDay,
  after: ByDay,
  jobs: readonly ToldJob[],
  /** Another product: its jobs cannot be used for the new one. */
  sameProduct: boolean,
): JobChanges {
  const packed = sum(jobs.map((job) => job.packed));
  if (packed > (sameProduct ? sum(after.values()) : 0))
    return { ok: false, packed };
  if (!sameProduct)
    return {
      ok: true,
      changes: [
        ...jobs.map(({ id }) => ({ kind: "CLOSE" as const, id })),
        ...[...after].map(([day, amount]) => ({
          kind: "ADD" as const,
          day,
          amount,
        })),
      ],
    };

  const changes: JobChange[] = [];
  const free: ToldJob[] = [];
  const wanted = new Map(after);
  for (const job of jobs) {
    const amount = wanted.get(job.day);
    if (amount === undefined) {
      free.push(job);
      continue;
    }
    wanted.delete(job.day);
    if (amount === before.get(job.day)) continue;
    if (amount < job.packed) return { ok: false, packed: job.packed };
    changes.push({ kind: "CHANGE", id: job.id, day: job.day, amount });
  }
  // The same number for the same day, and no job of it any more: somebody
  // took it away, and this change does not speak of it.
  for (const [day, amount] of wanted)
    if (before.get(day) === amount) wanted.delete(day);

  const days = [...wanted].sort(([, a], [, b]) => b - a);
  for (const job of free.sort((a, b) => b.packed - a.packed)) {
    const next = days.shift();
    if (next === undefined) {
      if (job.packed > 0) return { ok: false, packed: job.packed };
      changes.push({ kind: "CLOSE", id: job.id });
      continue;
    }
    const [day, amount] = next;
    if (amount < job.packed) return { ok: false, packed: job.packed };
    changes.push({ kind: "CHANGE", id: job.id, day, amount });
  }
  for (const [day, amount] of days) changes.push({ kind: "ADD", day, amount });
  return { ok: true, changes };
}

/** What stays of an item when its rest is closed. */
export interface Rest<Delivery> {
  readonly amount: number;
  readonly deliveries: readonly (Delivery & { readonly amount: number })[];
}
/**
 * `stays` are the pieces that were sent, and those that are kept for them, by
 * the day they were for. The first delivery of a day gets them first. Never
 * more than was ordered, also when more was packed.
 */
export function closeRest<
  Delivery extends {
    readonly amount: number;
    readonly on?: string | undefined;
  },
>(
  ordered: number,
  deliveries: readonly Delivery[],
  stays: ByDay,
): Rest<Delivery> {
  const left = new Map(stays);
  const kept = deliveries.flatMap((delivery) => {
    const day = delivery.on ?? null;
    const amount = Math.min(delivery.amount, left.get(day) ?? 0);
    left.set(day, (left.get(day) ?? 0) - amount);
    return amount > 0 ? [{ ...delivery, amount }] : [];
  });
  const later = Math.min(
    ordered - sum(deliveries.map(({ amount }) => amount)),
    left.get(null) ?? 0,
  );
  return {
    amount: sum(kept.map(({ amount }) => amount)) + Math.max(0, later),
    deliveries: kept,
  };
}
