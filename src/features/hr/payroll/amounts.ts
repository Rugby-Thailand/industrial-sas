import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";

import type { FreshClient, Shown } from "../useFreshAccess";
import type { PayRow, PayRun } from "./payRun";

type Totals = Extract<RefValue<typeof payrollRefs.totals>, { written: true }>;
type Page = Extract<
  RefValue<typeof payrollRefs.rows | typeof payrollRefs.changes>,
  { written: true }
>;
/** The amounts of one run, as far as they were asked for. */
export interface RunAmounts {
  readonly totals: Totals["totals"];
  /** Who cannot be paid yet, then whose pay changed. */
  readonly looked: readonly PayRow[];
  /** Everybody; null until somebody asks. */
  readonly everybody: readonly PayRow[] | null;
}
/** Pages of 50 people read in one look. */
const MAX_PAGES = 40;

async function everyPage(
  { ask }: FreshClient,
  ref: typeof payrollRefs.rows | typeof payrollRefs.changes,
  runId: string,
) {
  const items: PayRow[] = [];
  let until = Infinity;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer: Page = await ask(ref, {
      runId,
      ...(cursor === null ? {} : { cursor }),
    });
    items.push(...answer.items);
    until = Math.min(until, answer.expiresAt);
    cursor = answer.nextCursor;
    if (cursor === null) break;
  }
  return { items, until };
}

/**
 * What a check looks at. In the first month here nobody can be compared, so
 * it is everybody.
 */
export const openRun =
  (run: Pick<PayRun, "_id" | "changes">) =>
  async (client: FreshClient): Promise<Shown<RunAmounts>> => {
    const { totals, expiresAt } = await client.ask(payrollRefs.totals, {
      runId: run._id,
    });
    const first = run.changes === undefined;
    const { items, until } = await everyPage(
      client,
      first ? payrollRefs.rows : payrollRefs.changes,
      run._id,
    );
    return {
      value: {
        totals,
        looked: first
          ? items.filter((row) => row.attention === "BLOCKED")
          : items,
        everybody: first ? items : null,
      },
      until: Math.min(expiresAt, until),
    };
  };

/** The rest of the people, beside what is already on the page. */
export const openEverybody =
  (runId: string, shown: Shown<RunAmounts>) =>
  async (client: FreshClient): Promise<Shown<RunAmounts>> => {
    const { items, until } = await everyPage(client, payrollRefs.rows, runId);
    return {
      value: { ...shown.value, everybody: items },
      until: Math.min(shown.until, until),
    };
  };
