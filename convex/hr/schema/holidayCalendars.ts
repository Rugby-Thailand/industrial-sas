import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

export const holidayType = v.union(
  v.literal("PUBLIC"),
  v.literal("COMPANY"),
  v.literal("SPECIAL"),
);
/** Extra facts of a holiday, the same on a calendar and on a site. */
export const holidayFacts = {
  nameEn: v.optional(v.string()),
  type: v.optional(holidayType),
  /** Higher agreed rates for this date, in basis points (20000 = 2×). */
  workBasisPoints: v.optional(v.number()),
  overtimeBasisPoints: v.optional(v.number()),
};

export const hrHolidayCalendarTables = {
  /** A named yearly list; sites use it only once it is applied to them. */
  hrHolidayCalendars: defineTable(
    tenantFields({
      name: v.string(),
      nameKey: v.string(),
      year: v.number(),
      status: v.union(
        v.literal("DRAFT"),
        v.literal("ACTIVE"),
        v.literal("INACTIVE"),
      ),
      days: v.array(
        v.object({
          date: v.string(),
          name: v.string(),
          status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
          ...holidayFacts,
        }),
      ),
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_year_nameKey", byOrg("year", "nameKey")),
};
