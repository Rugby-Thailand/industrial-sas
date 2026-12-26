/**
 * The six buildings with made-up stock. The same building always gets the
 * same stock, so two pictures of it can be compared.
 */
import type {
  BoardPallet,
  PlaceSettings,
  PlaceState,
  SeatedPallet,
} from "../../convex/model/stock/board";
import {
  fitOf,
  isStaging,
  levelHeight,
  loadOf,
  positionsOf,
  roomFor,
} from "../../convex/model/stock/fit";
import {
  compileLayout,
  type CompiledLayout,
  type LayoutPlace,
} from "../../convex/model/storageMap/language";
import { fg1 } from "../../convex/model/storageMap/layouts/fg1";
import { loadTest } from "../../convex/model/storageMap/layouts/loadTest";
import { mainHall } from "../../convex/model/storageMap/layouts/mainHall";
import { pd } from "../../convex/model/storageMap/layouts/pd";
import { sampleOdd } from "../../convex/model/storageMap/layouts/sampleOdd";
import { sampleRacks } from "../../convex/model/storageMap/layouts/sampleRacks";
import { sb } from "../../convex/model/storageMap/layouts/sb";

const DAY_MS = 86_400_000;
/** A fixed day keeps the ages the same. */
export const NOW = Date.UTC(2026, 11, 25, 5);
export const TODAY = "2026-12-25";

const LAYOUTS = {
  hall: { define: mainHall, salt: "", closed: { "F1-L9-7": "Floor repair" } },
  fg1: { define: fg1, salt: "s53", closed: { "FG1-R09": "Floor repair" } },
  pd: { define: pd, salt: "", closed: { "PD-L9-4": "Damaged marking" } },
  sb: { define: sb, salt: "", closed: {} },
  racks: { define: sampleRacks, salt: "", closed: {} },
  odd: { define: sampleOdd, salt: "", closed: {} },
  big: { define: loadTest, salt: "", closed: {} },
} as const;
export type BuildingKey = keyof typeof LAYOUTS;
export const BUILDINGS = Object.keys(LAYOUTS) as BuildingKey[];

export interface Building {
  readonly key: BuildingKey;
  readonly layout: CompiledLayout;
  readonly states: ReadonlyMap<string, PlaceState>;
}

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return (h ^ (h >>> 13)) >>> 0;
}
const randomFrom = (start: number) => {
  let seed = start;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const placeOf = (place: LayoutPlace): PlaceState["place"] => ({
  ...place,
  id: `location-${place.code}`,
  zoneId: `zone-${place.group}`,
  positionId: `position-${place.code}`,
  condition: "",
});

function stockOf(
  place: PlaceState["place"],
  settings: PlaceSettings,
  salt: string,
): SeatedPallet[] {
  if (settings.closed || isStaging(place)) return [];
  const random = randomFrom(hash(place.code + salt));
  const fit = fitOf(place);
  const room = roomFor(fit);
  const roll = random();
  let count = 0;
  if (place.rack) count = roll < 0.3 ? 0 : roll < 0.42 && room > 1 ? 1 : room;
  else if (roll > 0.26)
    count =
      roll > 0.9
        ? room
        : Math.max(1, Math.round(room * (0.25 + random() * 0.7)));
  const tallest = Math.min(loadOf(place).h, levelHeight(place, fit));
  const product = Math.floor(random() * 7);
  const age = Math.floor(random() ** 1.7 * 128) + 1;
  const special = random();
  return Array.from({ length: count }, (_, i): SeatedPallet => {
    const share = 0.66 + Math.floor(random() * 6) * 0.06;
    const pallet: BoardPallet = {
      id: `${place.code}#${i}`,
      code: `P-${10000 + (hash(place.code + i) % 89999)}`,
      productId: `product-${product}`,
      lot: "A",
      pieces: 100,
      w: Math.max(fit.pw, fit.pd),
      d: Math.min(fit.pw, fit.pd),
      h: Math.round((tallest * share) / 10) * 10,
      since: NOW - age * DAY_MS,
      ...(product % 3 === 0
        ? {
            expires: new Date(NOW + (90 - age) * DAY_MS)
              .toISOString()
              .slice(0, 10),
          }
        : {}),
      ...(special < 0.04 && i < 2 ? { hold: "Quality check" } : {}),
      ...(special > 0.9 && i >= count - 2 ? { shipmentId: "shipment-1" } : {}),
      rev: 1,
    };
    return {
      pallet,
      state:
        special > 0.8 && special < 0.86 && i >= count - 2
          ? "reserved"
          : "stored",
      c: i % positionsOf(fit),
      l: Math.floor(i / positionsOf(fit)),
    };
  });
}

export function buildingOf(key: BuildingKey): Building {
  const { define, salt, closed } = LAYOUTS[key];
  const layout = compileLayout(define);
  const reasons: Readonly<Record<string, string>> = closed;
  const states = new Map<string, PlaceState>();
  for (const planned of layout.places) {
    const place = placeOf(planned);
    const reason = reasons[place.code];
    const settings = reason ? { closed: reason } : {};
    states.set(place.code, {
      place,
      settings,
      seats: stockOf(place, settings, salt),
    });
  }
  return { key, layout, states };
}
