import type {
  JobToPlan,
  PlannedStop,
  PlannedTruck,
} from "@/lib/convex/stockApi";

/** The stops as `plans.save` takes them. */
export type SavedStops = readonly {
  readonly customerId: PlannedStop["customer"]["id"];
  readonly jobs: readonly {
    readonly jobId: PlannedStop["jobs"][number]["id"];
    readonly pallets?: number;
  }[];
}[];

export const asSaved = (stops: readonly PlannedStop[]): SavedStops =>
  stops.map(({ customer, jobs }) => ({
    customerId: customer.id,
    jobs: jobs.map(({ id, fixed }) => ({
      jobId: id,
      ...(fixed === null ? {} : { pallets: fixed }),
    })),
  }));

/**
 * The stops as somebody just changed them, until the server has counted them
 * again. Pallets that jobs share are counted only there.
 */
export function stopsShown(
  stops: PlannedTruck["stops"],
  saved: SavedStops | undefined,
): readonly PlannedStop[] {
  if (!saved) return stops;
  return saved.flatMap(({ customerId, jobs }) => {
    const stop = stops.find(({ customer }) => customer.id === customerId);
    if (!stop) return [];
    const kept = jobs.flatMap(({ jobId, pallets }) => {
      const job = stop.jobs.find(({ id }) => id === jobId);
      return job
        ? [
            {
              ...job,
              fixed: pallets ?? null,
              pallets: Math.min(job.most, pallets ?? job.most),
            },
          ]
        : [];
    });
    if (!kept.length) return [];
    const sum = (some: PlannedStop["jobs"]) =>
      some.reduce((all, { pallets }) => all + pallets, 0);
    const pallets = Math.max(0, stop.pallets + sum(kept) - sum(stop.jobs));
    return [{ ...stop, jobs: kept, pallets, on: Math.min(stop.on, pallets) }];
  });
}

/** More jobs on the truck: at the stop of their customer, or at a new one. */
export function withJobs(
  stops: SavedStops,
  jobs: readonly Pick<JobToPlan, "id" | "customer">[],
): SavedStops {
  const next = stops.map((stop) => ({ ...stop, jobs: [...stop.jobs] }));
  for (const { id, customer } of jobs) {
    const stop = next.find(({ customerId }) => customerId === customer.id);
    if (stop) stop.jobs.push({ jobId: id });
    else next.push({ customerId: customer.id, jobs: [{ jobId: id }] });
  }
  return next;
}

/**
 * Jobs that were put on a moment ago are not on the screen until the server
 * has counted them. What somebody changes meanwhile keeps them.
 */
export function withUncounted(
  next: SavedStops,
  saved: SavedStops | undefined,
  counted: PlannedTruck["stops"],
): SavedStops {
  const known = new Set(
    counted.flatMap(({ jobs }) => jobs.map(({ id }) => id)),
  );
  return (saved ?? []).reduce<SavedStops>((stops, { customerId, jobs }) => {
    const fresh = jobs.filter(({ jobId }) => !known.has(jobId));
    if (!fresh.length) return stops;
    return stops.some((stop) => stop.customerId === customerId)
      ? stops.map((stop) =>
          stop.customerId === customerId
            ? { ...stop, jobs: [...stop.jobs, ...fresh] }
            : stop,
        )
      : [...stops, { customerId, jobs: fresh }];
  }, next);
}
