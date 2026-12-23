/**
 * A customer's recent activity: one line per thing that happened. Jobs are
 * joined by day, so a morning of scanning is one line. Pure.
 */
export interface JobMoment {
  readonly at: number;
  /** The business date it happened on. */
  readonly on: string;
  readonly factoryOrder: string;
  readonly shipmentRef?: string | undefined;
  readonly siteName?: string | undefined;
}
export interface JobGroup {
  readonly at: number;
  readonly jobs: number;
  /** The first few job numbers, newest first. */
  readonly factoryOrders: readonly string[];
  /** The day held more jobs than were read. */
  readonly more: boolean;
  readonly shipmentRef?: string | undefined;
  readonly siteName?: string | undefined;
}

const NAMED = 3;

/**
 * Jobs joined by day and shipment. `unfinished` names the business dates on
 * which a read stopped at its limit, so those days may be missing jobs.
 */
export function groupJobs(
  moments: readonly JobMoment[],
  unfinished: readonly string[] = [],
): readonly JobGroup[] {
  const sorted = [...moments].sort((a, b) => b.at - a.at);
  const groups = new Map<string, JobMoment[]>();
  for (const moment of sorted) {
    const key = JSON.stringify([
      moment.on,
      moment.shipmentRef ?? null,
      moment.siteName ?? null,
    ]);
    const group = groups.get(key);
    if (group) group.push(moment);
    else groups.set(key, [moment]);
  }
  return [...groups.values()].map((group) => {
    const { at, on, shipmentRef, siteName } = group[0]!;
    return {
      at,
      jobs: group.length,
      factoryOrders: group.slice(0, NAMED).map((job) => job.factoryOrder),
      more: unfinished.includes(on),
      ...(shipmentRef === undefined ? {} : { shipmentRef }),
      ...(siteName === undefined ? {} : { siteName }),
    };
  });
}

export interface ActivitySource<Event> {
  readonly events: readonly Event[];
  /**
   * When the read stopped at its limit: the time of the oldest row it read,
   * before any row was left out or joined with others. The source knows
   * nothing about what came before.
   */
  readonly cutoffAt?: number | undefined;
}

/** The newest events, none older than every source can vouch for. */
export function newestEvents<Event extends { readonly at: number }>(
  sources: readonly ActivitySource<Event>[],
  limit: number,
): readonly Event[] {
  const horizon = Math.max(0, ...sources.map(({ cutoffAt }) => cutoffAt ?? 0));
  return sources
    .flatMap((source) => source.events)
    .filter((event) => event.at >= horizon)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}
