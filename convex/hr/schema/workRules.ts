import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";
import type { WorkRuleConfig } from "../../model/hr/workRuleConfig";

const minutes = v.optional(v.number());
/** Active time rules; the LEAVE policy's older `workRules` stay inert. */
export const workRuleConfig = v.object({
  attendance: v.object({
    lateAfterMinutes: v.number(),
    veryLateAfterMinutes: minutes,
    absentAfterMinutes: minutes,
    excludeGraceMinutesFromLate: v.optional(v.boolean()),
    mobileOnly: v.optional(v.boolean()),
    repeatScanSeconds: v.optional(v.number()),
  }),
  /** Signed points, up to two decimals. */
  points: v.optional(
    v.object({
      late: v.number(),
      veryLate: v.number(),
      absent: v.number(),
      earlyLeave: v.number(),
    }),
  ),
  probationDays: v.optional(v.number()),
  retirementAges: v.optional(
    v.object({
      male: v.number(),
      female: v.number(),
      socialSecurity: v.number(),
    }),
  ),
  /** Minutes after the planned start or end before a reminder; off if absent. */
  reminders: v.optional(
    v.object({ missingClockIn: minutes, forgottenClockOut: minutes }),
  ),
  overtime: v.optional(
    v.object({
      automaticCalculation: v.optional(v.boolean()),
      beforeShiftStartMinutes: minutes,
      afterShiftEndMinutes: minutes,
      minimumMinutes: minutes,
      maximumOutsideShiftMinutes: minutes,
      rounding: v.optional(
        v.object({ direction: v.literal("DOWN"), intervalMinutes: v.number() }),
      ),
      eligibility: v.optional(
        v.object({
          requirePassedProbation: v.optional(v.boolean()),
          minimumTenureDays: v.optional(v.number()),
          /** `department:<id>`, `position:<id>` or `level:<id>`. */
          excludedGroupKeys: v.optional(v.array(v.string())),
        }),
      ),
      /** Multipliers in basis points: 15000 = 1.5×. */
      rates: v.optional(
        v.object({
          workday: v.number(),
          holidayWork: v.number(),
          /** For staff whose pay does not already cover the day off. */
          holidayWorkUnpaidDay: v.number(),
          holidayOvertime: v.number(),
        }),
      ),
    }),
  ),
});
type Assert<Condition extends true> = Condition;
export type WorkRuleConfigMatches = Assert<
  Infer<typeof workRuleConfig> extends WorkRuleConfig ? true : false
>;

export const hrWorkRuleTables = {
  /** Rules from one date until the next active version; one row per date. */
  hrWorkRuleVersions: defineTable(
    tenantFields({
      effectiveFrom: v.string(),
      status: v.union(v.literal("ACTIVE"), v.literal("VOID")),
      rules: workRuleConfig,
      reason: v.optional(v.string()),
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_effectiveFrom", byOrg("effectiveFrom")),
};
