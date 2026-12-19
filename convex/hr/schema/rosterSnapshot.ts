import { v } from "convex/values";
import { shiftOptions } from "./roster";

/** The same snapshot `hrRosterAssignments.shift` stores. */
export const rosterShiftSnapshot = v.object({
  shiftId: v.id("hrShifts"),
  code: v.string(),
  name: v.string(),
  color: v.union(
    v.literal("sky"),
    v.literal("teal"),
    v.literal("green"),
    v.literal("amber"),
    v.literal("rose"),
    v.literal("violet"),
    v.literal("slate"),
  ),
  version: v.number(),
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
  breakMinutes: v.number(),
  options: v.optional(shiftOptions),
});
