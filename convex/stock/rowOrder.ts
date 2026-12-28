/**
 * The rule "keep rows free": no pallet in front of one that leaves sooner.
 * Registers no functions: storing asks before it offers a spot and before it
 * writes.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { PlaceState, Seat } from "../model/stock/board";
import { behind, nextSeats, soonerThan } from "../model/stock/inFront";
import { seatAt, type Slots } from "./handlingPallets";
import { ownerReader } from "./palletJobs";
import { palletRowOf, type OpenPlace } from "./places";
import { stockRules } from "./rules";
import { refused, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;

/** Pallets that one question looks up. Each takes three reads at most. */
const MAX_LOOKED_UP = 300;

export const blocksSooner = (
  place: string,
  pallet: string,
  count: number,
): StockRefusal => refused("BLOCKS_SOONER", { place, pallet, count });

export interface NextSeat {
  /** Null: there is no free one. */
  readonly seat: Seat | null;
  /** So many that leave sooner stand behind it. */
  readonly blocks: number;
  /** Too many were looked up before, so there can be more. */
  readonly unsure?: boolean;
}

export function rowOrder(ctx: TenantFunctionContext) {
  const owner = ownerReader(ctx);
  /** The first day one of its open jobs leaves. Without a job: no day. */
  const dayOf = async (pallet: Pallet) =>
    ((await owner(pallet))?.all ?? [])
      .flatMap(({ job }) => (job.status === "OPEN" ? [job.deliveryOn] : []))
      .sort()[0];
  const days = new Map<string, Promise<string | undefined>>();
  const dayBehind = (id: string) => {
    const known = days.get(id);
    if (known || days.size >= MAX_LOOKED_UP) return known;
    const day = ctx.tenantDb
      .get<Pallet>("finishedGoodsPallets", id)
      .then((pallet) => pallet && dayOf(pallet))
      .then((found) => found ?? undefined);
    days.set(id, day);
    return day;
  };
  return {
    dayOf,
    /**
     * Where a pallet that leaves on this day goes in a place: the first
     * position that is in nobody's way, else the one that is in the way of
     * the fewest. `asked`: only this one.
     */
    async seatFor(
      state: PlaceState,
      day: string | undefined,
      asked?: Seat,
    ): Promise<NextSeat> {
      const seats = asked ? [asked] : nextSeats(state);
      if (day === undefined) return { seat: seats[0] ?? null, blocks: 0 };
      let best: NextSeat = { seat: null, blocks: 0 };
      for (const seat of seats) {
        const others = behind(state, seat).map(({ id }) => id);
        const blocks = soonerThan(
          day,
          await Promise.all(others.map(dayBehind)),
        );
        const unsure = others.some((id) => !days.has(id));
        if (!best.seat || blocks < best.blocks) best = { seat, blocks, unsure };
        if (!blocks) break;
      }
      return best;
    },
  };
}
export type RowOrder = ReturnType<typeof rowOrder>;

/**
 * The positions these pallets take in a place where they fit, one after the
 * other, so that they are in nobody's way. A refusal where that has to be so
 * and is not. Without the rule nothing changes.
 */
export async function keepRowsFree(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  open: OpenPlace,
  pallets: readonly Pallet[],
  slots: Slots | undefined,
): Promise<{
  readonly slots?: Slots | undefined;
  readonly refusal?: StockRefusal;
}> {
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.deep === "off") return { slots };
  const order = rowOrder(ctx);
  const days = await Promise.all(pallets.map(order.dayOf));
  if (days.every((day) => day === undefined)) return { slots };
  const taken: { column: number; level: number }[] = [];
  let { seats } = open;
  for (const [i, pallet] of pallets.entries()) {
    const asked = slots?.[i];
    const { seat, blocks } = await order.seatFor(
      { ...open, seats },
      days[i],
      asked && { c: asked.column, l: asked.level },
    );
    // `noRoom` said that there is one for each of them.
    if (!seat) return { slots };
    if (blocks && flow.deep === "must")
      return {
        refusal: blocksSooner(open.place.code, pallet.code, blocks),
      };
    taken.push({ column: seat.c, level: seat.l });
    seats = [...seats, seatAt(palletRowOf(pallet), seat)];
  }
  return { slots: taken };
}
