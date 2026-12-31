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

/** Pallets that a search looks up. Each takes three reads at most. */
const MAX_LOOKED_UP = 300;
/**
 * Goods of a job without a day stand here after all others are gone, so they
 * go behind them. Sorts after every day; nobody ever reads it.
 */
const AFTER_ALL = "~";
/** For a question about one place: more than a place holds. */
export const ALL_OF_ONE_PLACE = 1_000;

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

export function rowOrder(
  ctx: TenantFunctionContext,
  most = MAX_LOOKED_UP,
  arrive?: ReadonlySet<string>,
) {
  const owner = ownerReader(ctx);
  const days = new Map<string, Promise<string | undefined>>();
  /**
   * The first day one of its open jobs leaves, `AFTER_ALL` while none of them
   * has one. Without a job: no day.
   */
  const firstDay = async (pallet: Pallet) =>
    ((await owner(pallet))?.all ?? [])
      .flatMap(({ job }) =>
        job.status === "OPEN" ? [job.deliveryOn ?? AFTER_ALL] : [],
      )
      .sort()[0];
  /** Kept, as the next one may stand in front of it. */
  const dayOf = (pallet: Pallet) => {
    const day = days.get(pallet._id) ?? firstDay(pallet);
    days.set(pallet._id, day);
    return day;
  };
  const dayBehind = (id: string) => {
    const known = days.get(id);
    if (known || days.size >= most) return known;
    const day = ctx.tenantDb
      .get<Pallet>("finishedGoodsPallets", id)
      .then((pallet) => (pallet ? firstDay(pallet) : undefined));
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
        const others = behind(state, seat, arrive).map(({ id }) => id);
        const blocks = soonerThan(
          day,
          await Promise.all(others.map(dayBehind)),
        );
        const unsure = others.some((id) => !days.has(id));
        if (!blocks && !unsure) return { seat, blocks };
        if (!best.seat || blocks < best.blocks) best = { seat, blocks, unsure };
      }
      return best;
    },
  };
}
export type RowOrder = ReturnType<typeof rowOrder>;

/**
 * The positions these pallets take in a place where they fit, so that they are
 * in nobody's way, and the order they go in: the one that leaves last is first,
 * unless somebody named the positions. A refusal where that has to be so and is
 * not. Without the rule nothing changes.
 */
export async function keepRowsFree(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  open: OpenPlace,
  pallets: readonly Pallet[],
  slots: Slots | undefined,
  /** Their place was kept here, and they are put there with the others. */
  kept: readonly Pallet[] = [],
): Promise<{
  readonly pallets: readonly Pallet[];
  readonly slots?: Slots | undefined;
  readonly refusal?: StockRefusal;
}> {
  const asItIs = { pallets, slots };
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.deep === "off") return asItIs;
  const order = rowOrder(
    ctx,
    ALL_OF_ONE_PLACE,
    new Set<string>(kept.map(({ _id }) => _id)),
  );
  const days = await Promise.all(pallets.map(order.dayOf));
  if (days.every((day) => day === undefined)) return asItIs;
  const inOrder = pallets.map((pallet, i) => ({
    ...{ pallet, day: days[i], asked: slots?.[i] },
  }));
  if (!slots) inOrder.sort((a, b) => (b.day ?? "").localeCompare(a.day ?? ""));
  const taken: { column: number; level: number }[] = [];
  let { seats } = open;
  for (const { pallet, day, asked } of inOrder) {
    const { seat, blocks } = await order.seatFor(
      { ...open, seats },
      day,
      asked && { c: asked.column, l: asked.level },
    );
    // `noRoom` said that there is one for each of them.
    if (!seat) return asItIs;
    if (blocks && flow.deep === "must")
      return {
        ...asItIs,
        refusal: blocksSooner(open.place.code, pallet.code, blocks),
      };
    taken.push({ column: seat.c, level: seat.l });
    seats = [...seats, seatAt(palletRowOf(pallet), seat)];
  }
  return { pallets: inOrder.map(({ pallet }) => pallet), slots: taken };
}
