/** `planWorld` with its goods on the rows, and the storekeeper who fetches. */
import type { ChosenFlow } from "../../convex/model/stock/flow";
import * as fetching from "../../convex/stock/fetching";
import * as floor from "../../convex/stock/floor";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import { planWorld } from "./plan-world";
import { expectAllowed, type StockWorldOptions } from "./stock-world";
import { day, type LoadId, type PalletId, type Values } from "./truck-world";

export interface FetchView {
  readonly kind: string;
  readonly places: number;
  readonly truck: { readonly id: LoadId; readonly no: number | null } | null;
  readonly fetched: number;
  readonly total: number;
  readonly coming: number;
  readonly truckWaits: {
    readonly pallets: number;
    readonly atDoor: number;
  } | null;
  readonly waiting: readonly {
    readonly id: PalletId;
    readonly ours: boolean;
    readonly stop: number | null;
  }[];
  readonly onTruck: readonly { readonly id: PalletId }[];
  readonly list: readonly {
    readonly id: PalletId;
    readonly place: string | null;
    readonly stop: number | null;
    readonly straight: boolean;
    readonly under: number;
    readonly behind: readonly {
      readonly id: PalletId;
      readonly ofTruck: boolean;
    }[];
    readonly instead: { readonly id: PalletId } | null;
  }[];
  readonly cannot: readonly { readonly id: PalletId; readonly why: string }[];
}

/** Siam's three stand on A01, Hana's two on A02, Mali's one on DRY. */
export async function fetchWorld(
  flow: ChosenFlow = { plan: "skip", fetch: "skip" },
  options?: StockWorldOptions,
) {
  const own = await planWorld(flow, options);
  const { s, h, m, store, read, done, ask, world, buildingId } = own;
  await store(s);
  // Nothing of one customer stands on another's.
  await store(h, "A02");
  await store(m, "DRY");
  const screen = (truckId?: string, args: Values = {}) =>
    read<FetchView>(fetching.screen, {
      ...(truckId ? { truckId } : {}),
      ...args,
    });
  const request = (palletId: PalletId, truckId?: string, more = {}) =>
    ask(fetching.fetch, {
      ...{ buildingId, palletId, today: day() },
      ...(truckId ? { truckId } : {}),
      ...more,
    });
  const fetch = async (
    palletId: PalletId,
    truckId?: string,
    more: Values = {},
  ) => {
    const answer = expectAllowed(await request(palletId, truckId, more));
    if (answer.written !== true)
      throw new Error(JSON.stringify(answer.error ?? answer));
    return answer;
  };
  const codeOf = async (palletId: PalletId) =>
    (await world.get(palletId))!.code;
  /** Where it stands: the code of its place, or nowhere. */
  const standsOn = async (palletId: PalletId) => {
    const pallet = (await world.get(palletId))!;
    if (pallet.status !== "STORED" || !pallet.placementId) return null;
    const placement = await world.get(pallet.placementId);
    return (await world.get(placement!.locationId))!.code;
  };
  const storePage = (palletId?: PalletId) =>
    read<{
      waiting: { count: number };
      pallet: { state: string } | null;
    }>(storing.spotFor, {
      buildingId,
      ...(palletId ? { palletId } : {}),
    });
  const floorToday = () =>
    read<{
      store: { pallets: number } | null;
      fetch: { truck: { id: string } | null } | null;
    }>(floor.today);
  const rule = (next: ChosenFlow) =>
    done(settings.save, { set: { flow: next } });
  /** The page where trucks are loaded. */
  const loading = (shipmentId: string) =>
    own.screen(shipmentId) as Promise<
      Awaited<ReturnType<typeof own.screen>> & { readonly fetch: boolean }
    >;
  return {
    ...own,
    ...{ screen, request, fetch, codeOf, standsOn },
    ...{ storePage, floorToday, rule, loading },
  };
}
