/**
 * What the layout functions send to the screen: codes and values, never
 * sentences. The screen has the texts.
 */
import { v } from "convex/values";

import type { AreaKind } from "../model/storageMap/language";

const label = v.union(v.string(), v.object({ th: v.string(), en: v.string() }));

const areaKinds = [
  "aisle",
  "closed",
  "platform",
  "stairs",
  "lift",
  "shelf",
  "desk",
  "water",
  "board",
  "door",
  "post",
] as const satisfies readonly AreaKind[];
const area = v.union(...areaKinds.map((kind) => v.literal(kind)));

const problem = v.union(
  v.object({
    kind: v.literal("LIMIT"),
    label: v.string(),
    /** Millimetres. */
    need: v.number(),
    have: v.number(),
  }),
  v.object({ kind: v.literal("CODE_TWICE"), code: v.string() }),
  v.object({ kind: v.literal("PAST_EDGE"), code: v.string() }),
  v.object({ kind: v.literal("TOO_TALL"), code: v.string() }),
  v.object({
    kind: v.literal("OVERLAP"),
    code: v.string(),
    other: v.string(),
  }),
  v.object({ kind: v.literal("ON_AREA"), code: v.string(), area }),
  v.object({ kind: v.literal("AREA_PAST_EDGE"), area }),
);

const doesNotFit = v.union(
  v.object({ code: v.literal("STACKS_TOO_HIGH"), high: v.number() }),
  v.object({
    code: v.literal("TOO_MANY_STACKS"),
    stacks: v.number(),
    fits: v.number(),
  }),
  v.object({
    code: v.literal("PALLET_TOO_HIGH"),
    pallet: v.string(),
    height: v.number(),
    level: v.number(),
  }),
);

/** Why a plan cannot be applied. */
const block = v.union(
  v.object({
    kind: v.literal("HOLDS_PALLETS"),
    code: v.string(),
    pallets: v.number(),
  }),
  v.object({
    kind: v.literal("HOLDS_TICKETS"),
    code: v.string(),
    tickets: v.number(),
  }),
  v.object({
    kind: v.literal("PALLETS_DO_NOT_FIT"),
    code: v.string(),
    pallets: v.number(),
    reason: doesNotFit,
  }),
  /** `apply` with `renameOld` gives that other place `newCode`. */
  v.object({
    kind: v.literal("CODE_USED"),
    code: v.string(),
    building: v.union(v.string(), v.null()),
    newCode: v.string(),
  }),
  v.object({ kind: v.literal("CODE_ON_OLD_SPOT"), code: v.string() }),
  v.object({ kind: v.literal("FLOOR_REMOVED"), floor: v.number() }),
  v.object({ kind: v.literal("LAYOUT_PROBLEM"), problem }),
  v.object({ kind: v.literal("CANNOT_DRAW") }),
);

const blocks = { blocks: v.array(block), blockCount: v.number() };
const counts = {
  added: v.number(),
  /** Another size, height or spot. */
  changed: v.number(),
  /** Only the planned pallet, the use or the order. */
  details: v.number(),
  removed: v.number(),
};

export const planSummary = v.object({
  key: v.string(),
  buildingCode: v.string(),
  name: v.object({ th: v.string(), en: v.string() }),
  buildingId: v.optional(v.id("storageBuildings")),
  /** The building is there and in use, whatever layout it has. */
  inApp: v.boolean(),
  upToDate: v.boolean(),
  /** Absent when the plan cannot be drawn. */
  revision: v.optional(v.string()),
  appliedAt: v.optional(v.number()),
  places: v.number(),
  ...counts,
  ...blocks,
  /** Metres. Without `measured` nobody has checked the size on site. */
  measures: v.array(
    v.object({
      id: v.string(),
      label,
      value: v.number(),
      from: label,
      no: v.optional(v.number()),
      measured: v.optional(v.number()),
      measuredAt: v.optional(v.number()),
    }),
  ),
});

export const applyOutcome = v.union(
  v.object({
    written: v.literal(true),
    done: v.boolean(),
    /** Places still to write. */
    left: v.number(),
  }),
  v.object({
    written: v.literal(false),
    error: v.object({ code: v.string() }),
    ...blocks,
  }),
);

export const measureValues = v.array(
  v.object({
    measureId: v.string(),
    /** Metres; null goes back to the plan's value. */
    value: v.union(v.number(), v.null()),
  }),
);

export const triedSizes = v.union(
  v.object({
    drawn: v.literal(false),
    code: v.union(
      v.literal("NOT_FOUND"),
      v.literal("CANNOT_DRAW"),
      v.literal("SIZE_INVALID"),
    ),
    measureId: v.optional(v.string()),
  }),
  v.object({
    drawn: v.literal(true),
    /** The building as the map would draw it. */
    layout: v.any(),
    /** False when the stock would not fit. Other conflicts may be saved. */
    canSave: v.boolean(),
    ...counts,
    ...blocks,
    problems: v.array(problem),
    problemCount: v.number(),
  }),
);

export const measuredOutcome = v.union(
  v.object({ written: v.literal(true), replayed: v.boolean() }),
  v.object({
    written: v.literal(false),
    error: v.object({ code: v.string(), field: v.optional(v.string()) }),
    ...blocks,
  }),
);
