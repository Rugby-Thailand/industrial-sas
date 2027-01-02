/** What a warehouse chose, as `stockSettings` keeps it. */
import { v } from "convex/values";

import type { PoleHeight } from "../model/stock/areas";
import type { FlowRule } from "../model/stock/flow";
import type { FloorLanguage } from "../model/stock/languages";

const step = v.optional(
  v.union(v.literal("off"), v.literal("skip"), v.literal("must")),
);
export const flow = v.object({
  next: step,
  store: step,
  deep: step,
  label: step,
  count: step,
  height: step,
  plan: step,
  order: step,
  fetch: step,
  scan: step,
  arrive: step,
} satisfies Record<FlowRule, typeof step>);

export const signs = v.object({
  print: v.optional(v.boolean()),
  cut: v.optional(v.boolean()),
  mix: v.optional(v.boolean()),
});

export const languages = v.object({
  lo: v.optional(v.boolean()),
  my: v.optional(v.boolean()),
  km: v.optional(v.boolean()),
} satisfies Record<FloorLanguage, unknown>);

/** Up to where each colour of the painted pole goes, in mm. */
export const pole = v.object({
  low: v.number(),
  middle: v.number(),
  high: v.number(),
} satisfies Record<PoleHeight, unknown>);

export const sticker = v.object({
  customer: v.optional(v.boolean()),
  barcode: v.optional(v.boolean()),
  madeOn: v.optional(v.boolean()),
  copies: v.optional(v.union(v.literal(1), v.literal(2))),
  colour: v.optional(
    v.union(v.literal("hand"), v.literal("printer"), v.literal("none")),
  ),
});

export const poleHeight = v.union(
  v.literal("low"),
  v.literal("middle"),
  v.literal("high"),
);

/** The lines that somebody moves; the others stay. */
export const poleChange = v.object({
  low: v.optional(v.number()),
  middle: v.optional(v.number()),
  high: v.optional(v.number()),
});

/** Rows that are for one customer, for one height, or for both. */
export const areas = v.array(
  v.object({
    buildingId: v.id("storageBuildings"),
    row: v.string(),
    customerId: v.optional(v.id("customers")),
    height: v.optional(poleHeight),
  }),
);

/** A size of truck, see `model/stock/trucks.ts`. */
export const truckSize = v.object({
  id: v.string(),
  name: v.optional(v.string()),
  pallets: v.number(),
  kg: v.optional(v.number()),
});
/** A company that drives trucks, see `model/stock/carriers.ts`. */
export const carrier = v.object({
  id: v.string(),
  name: v.string(),
  page: v.optional(v.string()),
  hours: v.optional(v.number()),
  usual: v.optional(v.literal(true)),
});
export const trucks = v.object({
  evening: v.optional(v.boolean()),
  hour: v.optional(v.number()),
  late: v.optional(v.boolean()),
  undo: v.optional(v.boolean()),
  driver: v.optional(v.boolean()),
  sizes: v.optional(v.array(truckSize)),
  carriers: v.optional(v.array(carrier)),
  /** Since when customers are asked. Missing: they are not. */
  askSince: v.optional(v.number()),
});
