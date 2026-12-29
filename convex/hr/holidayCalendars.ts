/**
 * Named yearly holiday calendars, and the extra facts of a site's holiday.
 *
 * A calendar is only a list: attendance reads the holidays of a site, so
 * nothing changes until the calendar is applied there. Applying makes the
 * site's dates match the calendar's active days; dates entered by hand or
 * from another calendar stay unless the calendar names the same date.
 *
 * The holidays page does not use named calendars: there a workplace's own dates
 * are the one list, and `holidayYear.ts` sets a year of them for several
 * workplaces.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import {
  FIRST_HOLIDAY_YEAR,
  holidayYearFits,
  LAST_HOLIDAY_YEAR,
} from "../model/hr/thaiHolidays";
import { MINIMUM_OVERTIME_RATES } from "../model/hr/workRuleConfig";
import { holidayFacts, holidayType } from "./schema/holidayCalendars";
import {
  diff,
  fail,
  hrCommand,
  periodLockCode,
  periodLockReader,
  siteAllowed,
  siteOf,
  siteScope,
  type Refusal,
} from "./shared";

type Calendar = Doc<"hrHolidayCalendars">;
export type Day = Calendar["days"][number];
type Holiday = Doc<"hrHolidays">;

const MAX_NAME = 120;
const MAX_CALENDARS_PER_YEAR = 99;
/** A year of public, company and special dates with room to spare. */
export const MAX_CALENDAR_DAYS = 80;
export const MAX_APPLY_SITES = 20;
const MAX_RATE = 100_000;
const MAX_OUTSIDE = 20;

const daySchema = v.object({
  date: v.string(),
  name: v.string(),
  status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
  ...holidayFacts,
});

/** Trimmed facts, or the field that is wrong. Rates never go below the law. */
export function validFacts(
  facts: Pick<
    Day,
    "nameEn" | "type" | "workBasisPoints" | "overtimeBasisPoints"
  >,
):
  | { readonly ok: false; readonly code: string; readonly field: string }
  | {
      readonly ok: true;
      readonly value: Pick<
        Day,
        "nameEn" | "type" | "workBasisPoints" | "overtimeBasisPoints"
      >;
    } {
  const nameEn = facts.nameEn?.trim();
  if (nameEn !== undefined && nameEn.length > MAX_NAME)
    return { ok: false, code: "HOLIDAY_NAME_INVALID", field: "nameEn" };
  const rateOk = (rate: number | undefined, minimum: number) =>
    rate === undefined ||
    (Number.isInteger(rate) && rate >= minimum && rate <= MAX_RATE);
  if (!rateOk(facts.workBasisPoints, MINIMUM_OVERTIME_RATES.holidayWork))
    return {
      ok: false,
      code: "HOLIDAY_RATE_INVALID",
      field: "workBasisPoints",
    };
  if (
    !rateOk(facts.overtimeBasisPoints, MINIMUM_OVERTIME_RATES.holidayOvertime)
  )
    return {
      ok: false,
      code: "HOLIDAY_RATE_INVALID",
      field: "overtimeBasisPoints",
    };
  return {
    ok: true,
    value: {
      ...(nameEn === undefined || nameEn === "" ? {} : { nameEn }),
      ...(facts.type === undefined ? {} : { type: facts.type }),
      ...(facts.workBasisPoints === undefined
        ? {}
        : { workBasisPoints: facts.workBasisPoints }),
      ...(facts.overtimeBasisPoints === undefined
        ? {}
        : { overtimeBasisPoints: facts.overtimeBasisPoints }),
    },
  };
}

export function validDays(year: number, days: readonly Day[]): Refusal | Day[] {
  if (days.length > MAX_CALENDAR_DAYS)
    return fail("HOLIDAY_DAYS_INVALID", "days");
  const seen = new Set<string>();
  const valid: Day[] = [];
  for (const [index, day] of days.entries()) {
    const name = day.name.trim();
    if (
      !isIsoDate(day.date) ||
      Number(day.date.slice(0, 4)) !== year ||
      seen.has(day.date)
    )
      return fail("HOLIDAY_DATE_INVALID", "days", String(index));
    seen.add(day.date);
    if (name.length < 1 || name.length > MAX_NAME)
      return fail("HOLIDAY_NAME_INVALID", "days", String(index));
    const facts = validFacts(day);
    if (!facts.ok) return fail(facts.code, "days", String(index));
    valid.push({ date: day.date, name, status: day.status, ...facts.value });
  }
  return valid.sort((a, b) => (a.date < b.date ? -1 : 1));
}

const yearCalendars = async (ctx: TenantFunctionContext, year: number) =>
  await ctx.tenantDb
    .byIndex<Calendar>("hrHolidayCalendars", "by_orgId_year_nameKey", [
      { field: "year", value: year },
    ])
    .all(MAX_CALENDARS_PER_YEAR);

export const validYear = holidayYearFits;

/** Why a calendar cannot take this name in this year, or its name key. */
async function nameFor(
  ctx: TenantFunctionContext,
  year: number,
  name: string,
  self?: Calendar,
): Promise<Refusal | { readonly name: string; readonly nameKey: string }> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME)
    return fail("CALENDAR_NAME_INVALID", "name");
  const nameKey = trimmed.toLocaleLowerCase("en");
  const rows = await yearCalendars(ctx, year);
  if (rows.some((row) => row.nameKey === nameKey && row._id !== self?._id))
    return fail("CALENDAR_NAME_TAKEN", "name");
  return self === undefined && rows.length >= MAX_CALENDARS_PER_YEAR
    ? fail("LIMIT_EXCEEDED")
    : { name: trimmed, nameKey };
}

export const list = queryWithOrg({
  args: { year: v.number() },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.read,
  target: { table: "hrHolidayCalendars" },
  handler: async (ctx, args) => {
    if (!validYear(args.year))
      return { ok: false as const, code: "YEAR_INVALID" };
    return {
      ok: true as const,
      items: (await yearCalendars(ctx, args.year)).map((calendar) => ({
        id: calendar._id,
        name: calendar.name,
        year: calendar.year,
        status: calendar.status,
        days: calendar.days,
        version: calendar.version,
      })),
    };
  },
});

async function insertCalendar(
  ctx: TenantFunctionContext,
  fields: Pick<Calendar, "name" | "nameKey" | "year" | "status" | "days">,
) {
  const now = Date.now();
  const actor = ctx.tenant.actor._id;
  return await ctx.tenantDb.insert("hrHolidayCalendars", {
    ...fields,
    version: 1,
    createdAt: now,
    createdByUserId: actor,
    updatedAt: now,
    updatedByUserId: actor,
  });
}

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    calendarId: v.optional(v.id("hrHolidayCalendars")),
    expectedVersion: v.number(),
    name: v.string(),
    year: v.number(),
    status: v.union(
      v.literal("DRAFT"),
      v.literal("ACTIVE"),
      v.literal("INACTIVE"),
    ),
    days: v.array(daySchema),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.create,
  permissionOverride: {
    permissionCode: CODE.companyHolidays.update,
    applies: async (_ctx, { calendarId }) => calendarId !== undefined,
  },
  target: { table: "hrHolidayCalendars", id: (args) => args.calendarId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holidayCalendar.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrHolidayCalendars",
      run: async () => {
        if (!validYear(args.year)) return fail("YEAR_INVALID", "year");
        const before =
          args.calendarId === undefined
            ? undefined
            : await ctx.tenantDb.get<Calendar>(
                "hrHolidayCalendars",
                args.calendarId,
              );
        if (before === null) return fail("NOT_FOUND", "calendarId");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("CALENDAR_STALE");
        if (before !== undefined && before.year !== args.year)
          return fail("CALENDAR_YEAR_FIXED", "year");
        const days = validDays(args.year, args.days);
        if (!Array.isArray(days)) return days;
        const name = await nameFor(ctx, args.year, args.name, before);
        if ("error" in name) return name;
        const fields = { ...name, year: args.year, status: args.status, days };
        let id: string;
        if (before === undefined) id = await insertCalendar(ctx, fields);
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrHolidayCalendars", before._id, {
            ...fields,
            version: before.version + 1,
            updatedAt: Date.now(),
            updatedByUserId: ctx.tenant.actor._id,
          });
        }
        return {
          documentId: id,
          changes: diff(
            (before ?? null) as Record<string, unknown> | null,
            fields,
          ),
        };
      },
    }),
});

/**
 * Start next year's calendar from this one. The copy is a draft: Thai
 * lunar holidays and substitute days move every year and must be checked.
 */
export const copyToYear = mutationWithOrg({
  args: {
    requestId: v.string(),
    calendarId: v.id("hrHolidayCalendars"),
    year: v.number(),
    name: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.create,
  target: { table: "hrHolidayCalendars", id: (args) => args.calendarId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holidayCalendar.copy",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrHolidayCalendars",
      run: async () => {
        const source = await ctx.tenantDb.get<Calendar>(
          "hrHolidayCalendars",
          args.calendarId,
        );
        if (source === null) return fail("NOT_FOUND", "calendarId");
        if (!validYear(args.year) || args.year === source.year)
          return fail("YEAR_INVALID", "year");
        const name = await nameFor(ctx, args.year, args.name);
        if ("error" in name) return name;
        // 29 February has no date in most years.
        const days = source.days.flatMap((day) => {
          const date = `${args.year}${day.date.slice(4)}`;
          return isIsoDate(date) ? [{ ...day, date }] : [];
        });
        const id = await insertCalendar(ctx, {
          ...name,
          year: args.year,
          status: "DRAFT",
          days,
        });
        return {
          documentId: id,
          extra: {
            copied: days.length,
            dropped: source.days.length - days.length,
          },
          changes: [
            { field: "from", from: source._id, to: name.name },
            { field: "days", to: String(days.length) },
          ],
        };
      },
    }),
});

/** Make sites observe the calendar's active days. */
export const applyToSites = mutationWithOrg({
  args: {
    requestId: v.string(),
    calendarId: v.id("hrHolidayCalendars"),
    expectedVersion: v.number(),
    warehouseIds: v.array(v.id("warehouses")),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.update,
  target: { table: "hrHolidayCalendars", id: (args) => args.calendarId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holidayCalendar.apply",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrHolidayCalendars",
      run: async () => {
        const calendar = await ctx.tenantDb.get<Calendar>(
          "hrHolidayCalendars",
          args.calendarId,
        );
        if (calendar === null) return fail("NOT_FOUND", "calendarId");
        if (calendar.version !== args.expectedVersion)
          return fail("CALENDAR_STALE");
        if (calendar.status !== "ACTIVE") return fail("CALENDAR_NOT_ACTIVE");
        const ids = new Set(args.warehouseIds);
        if (
          ids.size < 1 ||
          ids.size !== args.warehouseIds.length ||
          ids.size > MAX_APPLY_SITES
        )
          return fail("SITES_INVALID", "warehouseIds");
        const wanted = new Map(
          calendar.days
            .filter((day) => day.status === "ACTIVE")
            .map((day) => [day.date, day]),
        );
        const scope = await siteScope(ctx);
        const changes: {
          siteId: Id<"warehouses">;
          date: string;
          before: Holiday | null;
          day: Day | null;
        }[] = [];
        for (const warehouseId of ids) {
          const site = await siteOf(ctx, scope, warehouseId);
          if (site === null)
            return fail("SITE_UNAVAILABLE", "warehouseIds", warehouseId);
          const rows = await ctx.tenantDb
            .byIndex<Holiday>(
              "hrHolidays",
              "by_orgId_warehouseId_date",
              [{ field: "warehouseId", value: site._id }],
              {
                field: "date",
                lower: { value: `${calendar.year}-01-01`, inclusive: true },
                upper: { value: `${calendar.year}-12-31`, inclusive: true },
              },
            )
            .all(732);
          const byDate = new Map(rows.map((row) => [row.date, row]));
          const of = (date: string, day: Day | null) => ({
            siteId: site._id,
            date,
            before: byDate.get(date) ?? null,
            day,
          });
          const planned = [
            ...[...wanted].map(([date, day]) => of(date, day)),
            // Days this calendar gave before and no longer holds.
            ...rows
              .filter(
                (row) =>
                  row.calendarId === calendar._id && !wanted.has(row.date),
              )
              .map((row) => of(row.date, null)),
          ].filter(
            ({ before, day }) => day === null || !sameHoliday(before, day),
          );
          const lockOn = periodLockReader(
            ctx,
            site._id,
            planned.map(({ date }) => date),
          );
          // Pay already read a closed period's holidays and their rates.
          for (const { date } of planned) {
            const locked = await lockOn(date);
            if (locked !== null)
              return fail(locked, "warehouseIds", `${site._id}:${date}`);
          }
          changes.push(...planned);
        }
        const now = Date.now();
        const count = { added: 0, updated: 0, removed: 0 };
        for (const { siteId, date, before, day } of changes) {
          if (day === null) {
            await ctx.tenantDb.delete("hrHolidays", before!._id);
            count.removed += 1;
            continue;
          }
          const { date: _date, status: _status, ...facts } = day;
          if (before === null) {
            await ctx.tenantDb.insert("hrHolidays", {
              warehouseId: siteId,
              date,
              ...facts,
              calendarId: calendar._id,
              createdAt: now,
              createdByUserId: ctx.tenant.actor._id,
            });
            count.added += 1;
          } else {
            await ctx.tenantDb.patch("hrHolidays", before._id, {
              ...clearedFacts,
              ...facts,
              calendarId: calendar._id,
            });
            count.updated += 1;
          }
        }
        return {
          documentId: calendar._id,
          extra: count,
          changes: [
            { field: "sites", to: [...ids].join(",") },
            ...Object.entries(count).map(([field, value]) => ({
              field,
              to: String(value),
            })),
          ],
        };
      },
    }),
});

const clearedFacts = {
  nameEn: undefined,
  type: undefined,
  workBasisPoints: undefined,
  overtimeBasisPoints: undefined,
};
const sameHoliday = (before: Holiday | null, day: Day) =>
  before !== null &&
  before.name === day.name &&
  (["nameEn", "type", "workBasisPoints", "overtimeBasisPoints"] as const).every(
    (field) => before[field] === day[field],
  );

/** English name, type and agreed rates of one site's holiday. */
export const saveDetails = mutationWithOrg({
  args: {
    requestId: v.string(),
    holidayId: v.id("hrHolidays"),
    nameEn: v.optional(v.string()),
    type: v.optional(holidayType),
    workBasisPoints: v.optional(v.number()),
    overtimeBasisPoints: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.update,
  target: { table: "hrHolidays", id: (args) => args.holidayId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holiday.saveDetails",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrHolidays",
      run: async () => {
        const holiday = await ctx.tenantDb.get<Holiday>(
          "hrHolidays",
          args.holidayId,
        );
        const scope = await siteScope(ctx);
        if (
          holiday === null ||
          !(await siteAllowed(ctx, scope, holiday.warehouseId))
        )
          return fail("NOT_FOUND", "holidayId");
        if ((await siteOf(ctx, scope, holiday.warehouseId)) === null)
          return fail("SITE_UNAVAILABLE", "holidayId");
        const facts = validFacts(args);
        if (!facts.ok) return fail(facts.code, facts.field);
        // A closed period's pay already used these rates.
        const locked = await periodLockCode(
          ctx,
          holiday.warehouseId,
          holiday.date,
        );
        if (locked !== null) return fail(locked, "holidayId");
        const fields = { ...clearedFacts, ...facts.value };
        await ctx.tenantDb.patch("hrHolidays", holiday._id, fields);
        return {
          documentId: holiday._id,
          warehouseId: holiday.warehouseId,
          changes: diff(holiday as Record<string, unknown>, fields),
        };
      },
    }),
});

const detailed = (row: Holiday) => ({
  id: row._id,
  date: row.date,
  name: row.name,
  nameEn: row.nameEn ?? null,
  type: row.type ?? null,
  workBasisPoints: row.workBasisPoints ?? null,
  overtimeBasisPoints: row.overtimeBasisPoints ?? null,
  calendarId: row.calendarId ?? null,
});

/** One site's holidays of a year with their extra facts. */
export const siteHolidays = queryWithOrg({
  args: { warehouseId: v.string(), year: v.number() },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.read,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    if (!validYear(args.year))
      return { ok: false as const, code: "YEAR_INVALID" };
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const between = (range: {
      readonly lower?: { readonly value: string; readonly inclusive: boolean };
      readonly upper?: { readonly value: string; readonly inclusive: boolean };
    }) =>
      ctx.tenantDb.byIndex<Holiday>(
        "hrHolidays",
        "by_orgId_warehouseId_date",
        [{ field: "warehouseId", value: site._id }],
        { field: "date", ...range },
      );
    const rows = await between({
      lower: { value: `${args.year}-01-01`, inclusive: true },
      upper: { value: `${args.year}-12-31`, inclusive: true },
    }).all(732);
    // Saved with a year no page can show, such as 2570, before that was
    // refused. More of them follow as these are removed.
    const outside = [
      ...(await between({
        upper: { value: `${FIRST_HOLIDAY_YEAR}-01-01`, inclusive: false },
      }).take(MAX_OUTSIDE)),
      ...(await between({
        lower: { value: `${LAST_HOLIDAY_YEAR}-12-31`, inclusive: false },
      }).take(MAX_OUTSIDE)),
    ];
    return {
      ok: true as const,
      items: rows.map(detailed),
      ...(outside.length === 0 ? {} : { outside: outside.map(detailed) }),
    };
  },
});
