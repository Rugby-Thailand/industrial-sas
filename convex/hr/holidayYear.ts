/**
 * A whole year of holidays for several workplaces at once.
 *
 * A workplace's own holidays (`hrHolidays`) are the one list: attendance
 * reads them, employees see them, and single dates are added to them in
 * `setup.ts`. `save` makes a year of them equal to a list, `plan` says
 * beforehand what that changes. Both use `planSite`, and `save` is given the
 * fingerprint of every list that was shown, so what was shown is what happens.
 * `workdays` says on which weekdays people work, for the substitute days. Dates
 * in a closed month stay as they are, and so does what the person may not
 * change: adding, changing and removing are separate rights.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { sha256Hex } from "../lib/idempotency";
import { CODE } from "../model/authorization/featureRegistry";
import { addDays, datesInRange } from "../model/hr/calendar";
import {
  MAX_APPLY_SITES,
  validDays,
  validYear,
  type Day,
} from "./holidayCalendars";
import { holidayFacts } from "./schema/holidayCalendars";
import {
  fail,
  hrCommand,
  isRefusal,
  orgClock,
  periodLockReader,
  siteOf,
  siteScope,
  type Refusal,
} from "./shared";
import { workWeek } from "./workWeek";
import { yearHolidays } from "./yearHolidays";

type Holiday = Doc<"hrHolidays">;
type Site = Doc<"warehouses">;
type Cell = "create" | "update" | "delete";
type Cells = Readonly<Record<Cell, boolean>>;

const daySchema = v.object({
  date: v.string(),
  name: v.string(),
  ...holidayFacts,
});
const lists = v.array(
  v.object({
    warehouseIds: v.array(v.id("warehouses")),
    days: v.array(daySchema),
  }),
);
const named = {
  date: v.string(),
  name: v.string(),
  nameEn: v.optional(v.string()),
};
const planReturns = v.union(
  v.object({
    ok: v.literal(false),
    code: v.string(),
    reason: v.optional(v.string()),
  }),
  v.object({
    ok: v.literal(true),
    sites: v.array(
      v.object({
        warehouseId: v.id("warehouses"),
        name: v.string(),
        added: v.array(v.object(named)),
        moved: v.array(v.object({ ...named, from: v.string() })),
        renamed: v.array(v.object({ ...named, from: v.string() })),
        removed: v.array(v.object(named)),
        /** What stays as it is although the list says otherwise. */
        kept: v.array(
          v.object({
            ...named,
            why: v.union(v.literal("CLOSED"), v.literal("NOT_ALLOWED")),
            /** The day it stays on, when it could not move to `date`. */
            stays: v.optional(v.string()),
          }),
        ),
        /** The list as it is now, to go back to. */
        before: v.array(daySchema),
        /** What that list is, to be told back when saving. */
        fingerprint: v.string(),
      }),
    ),
  }),
);

interface SitePlan {
  readonly site: Site;
  readonly before: readonly Holiday[];
  readonly fingerprint: string;
  readonly added: readonly Day[];
  readonly moved: readonly { readonly before: Holiday; readonly day: Day }[];
  readonly renamed: readonly { readonly before: Holiday; readonly day: Day }[];
  readonly removed: readonly Holiday[];
  readonly kept: readonly {
    readonly date: string;
    readonly name: string;
    readonly nameEn?: string;
    readonly why: "CLOSED" | "NOT_ALLOWED";
    readonly stays?: string;
  }[];
}

const byDate = <Row extends { readonly date: string }>(rows: Row[]) =>
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));

/** Everything a list says, so any change of it by anybody shows. */
const fingerprintOf = async (rows: readonly Holiday[]) =>
  await sha256Hex(
    JSON.stringify(
      rows.map((row) => [
        row.date,
        row.name,
        row.nameEn ?? null,
        row.type ?? null,
        row.workBasisPoints ?? null,
        row.overtimeBasisPoints ?? null,
        row.calendarId ?? null,
      ]),
    ),
  );

async function planSite(
  ctx: TenantFunctionContext,
  site: Site,
  year: number,
  days: readonly Day[],
  cells: Cells,
): Promise<SitePlan> {
  const before = await yearHolidays(ctx, site._id, year);
  const wanted = new Map(days.map((day) => [day.date, day]));
  const there = new Set(before.map((row) => row.date));
  const gone = before.filter((row) => !wanted.has(row.date));
  const fresh = days.filter((day) => !there.has(day.date));
  const renames = before.flatMap((row) => {
    const day = wanted.get(row.date);
    return day !== undefined &&
      (day.name !== row.name || day.nameEn !== row.nameEn)
      ? [{ before: row, day }]
      : [];
  });

  const lockOn = periodLockReader(
    ctx,
    site._id,
    [...gone, ...fresh, ...renames.map(({ day }) => day)].map(
      ({ date }) => date,
    ),
  );
  const locked = new Set<string>();
  for (const { date } of [...gone, ...fresh, ...renames.map(({ day }) => day)])
    if ((await lockOn(date)) !== null) locked.add(date);

  const kept: SitePlan["kept"][number][] = [];
  /** Whether this may happen; if not, it is named as staying. */
  const may = (one: Pick<Day, "date" | "name" | "nameEn">, cell: Cell) => {
    const closed = locked.has(one.date);
    if (!closed && cells[cell]) return true;
    kept.push({ ...plain(one), why: closed ? "CLOSED" : "NOT_ALLOWED" });
    return false;
  };

  // The same holiday on another date moved: it is neither new nor gone. One
  // that cannot leave its day stays there, and the new date is one of its own.
  const moved: { readonly before: Holiday; readonly day: Day }[] = [];
  const left: Holiday[] = [];
  for (const row of gone) {
    const same = fresh.filter((day) => day.name === row.name);
    const day = same.find(({ date }) => !locked.has(date)) ?? same[0];
    if (day === undefined || locked.has(row.date) || !cells.update) {
      left.push(row);
      continue;
    }
    fresh.splice(fresh.indexOf(day), 1);
    if (locked.has(day.date))
      kept.push({ ...plain(day), why: "CLOSED", stays: row.date });
    else moved.push({ before: row, day });
  }
  const removed = left.filter((row) => may(row, "delete"));
  return {
    site,
    before,
    fingerprint: await fingerprintOf(before),
    added: fresh
      .filter((day) => may(day, "create"))
      // Without the right to move, a date is replaced: its rates come along.
      .map((day) => {
        const row = removed.find(({ name }) => name === day.name);
        return row === undefined ? day : { ...ratesOf(row), ...day };
      }),
    moved,
    renamed: renames.filter(({ before: row }) => may(row, "update")),
    removed,
    kept: byDate(kept),
  };
}

/** Every workplace of the lists with what changes there, or why not. */
async function planLists(
  ctx: TenantFunctionContext,
  args: {
    readonly year: number;
    readonly lists: readonly {
      readonly warehouseIds: readonly string[];
      readonly days: readonly Omit<Day, "status">[];
    }[];
  },
): Promise<Refusal | readonly SitePlan[]> {
  if (!validYear(args.year)) return fail("YEAR_INVALID", "year");
  const ids = args.lists.flatMap((list) => list.warehouseIds);
  if (
    ids.length < 1 ||
    ids.length > MAX_APPLY_SITES ||
    new Set(ids).size !== ids.length
  )
    return fail("SITES_INVALID", "lists");
  const held = new Set(
    await grantedPermissionsAmong(ctx, [
      CODE.companyHolidays.create,
      CODE.companyHolidays.update,
      CODE.companyHolidays.delete,
    ]),
  );
  const cells: Cells = {
    create: held.has(CODE.companyHolidays.create),
    update: held.has(CODE.companyHolidays.update),
    delete: held.has(CODE.companyHolidays.delete),
  };
  const scope = await siteScope(ctx);
  const plans: SitePlan[] = [];
  for (const list of args.lists) {
    const days = validDays(
      args.year,
      list.days.map((day) => ({ ...day, status: "ACTIVE" as const })),
    );
    if (!Array.isArray(days)) return days;
    for (const id of list.warehouseIds) {
      const site = await siteOf(ctx, scope, id);
      if (site === null) return fail("SITE_UNAVAILABLE", "lists", id);
      plans.push(await planSite(ctx, site, args.year, days, cells));
    }
  }
  return plans;
}

const ratesOf = (row: Holiday | Day) => ({
  ...(row.type === undefined ? {} : { type: row.type }),
  ...(row.workBasisPoints === undefined
    ? {}
    : { workBasisPoints: row.workBasisPoints }),
  ...(row.overtimeBasisPoints === undefined
    ? {}
    : { overtimeBasisPoints: row.overtimeBasisPoints }),
});

const plain = ({
  date,
  name,
  nameEn,
}: Pick<Day, "date" | "name" | "nameEn">) => ({
  date,
  name,
  ...(nameEn === undefined ? {} : { nameEn }),
});

/**
 * On which weekdays people work at these workplaces, for the rest of the year:
 * a holiday moves by itself only when nobody works on its day. The shifts of
 * two weeks before and after today count too.
 */
export const workdays = queryWithOrg({
  args: { year: v.number(), warehouseIds: v.array(v.id("warehouses")) },
  returns: v.union(
    v.object({ ok: v.literal(false), code: v.string() }),
    v.object({
      ok: v.literal(true),
      complete: v.boolean(),
      people: v.array(v.number()),
    }),
  ),
  permissionCode: CODE.companyHolidays.read,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    if (!validYear(args.year))
      return { ok: false as const, code: "YEAR_INVALID" };
    const ids = new Set<string>(args.warehouseIds);
    if (ids.size < 1 || ids.size > MAX_APPLY_SITES)
      return { ok: false as const, code: "SITES_INVALID" };
    const scope = await siteScope(ctx);
    for (const id of ids)
      if ((await siteOf(ctx, scope, id)) === null)
        return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const today = orgClock(ctx)?.today;
    if (today === undefined)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const first = `${args.year}-01-01`;
    const to = `${args.year}-12-31`;
    const week = await workWeek(ctx, {
      warehouseIds: [...ids],
      from: today > first && today <= to ? today : first,
      to,
      today,
      rosterDates: datesInRange(addDays(today, -14), addDays(today, 14)),
    });
    return {
      ok: true as const,
      complete: week.complete,
      people: [...week.people],
    };
  },
});

/** What `save` would do with this list, workplace by workplace. */
export const plan = queryWithOrg({
  args: { year: v.number(), lists },
  returns: planReturns,
  permissionCode: CODE.companyHolidays.read,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    const plans = await planLists(ctx, args);
    if (isRefusal(plans))
      return {
        ok: false as const,
        code: plans.error.code,
        ...(plans.error.reason === undefined
          ? {}
          : { reason: plans.error.reason }),
      };
    return {
      ok: true as const,
      sites: plans.map((one) => ({
        warehouseId: one.site._id,
        name: one.site.name,
        added: one.added.map(plain),
        moved: one.moved.map(({ before, day }) => ({
          ...plain(day),
          from: before.date,
        })),
        renamed: one.renamed.map(({ before, day }) => ({
          ...plain(day),
          from: before.name,
        })),
        removed: one.removed.map(plain),
        kept: [...one.kept],
        before: one.before.map((row) => ({ ...plain(row), ...ratesOf(row) })),
        fingerprint: one.fingerprint,
      })),
    };
  },
});

const KINDS = ["added", "moved", "renamed", "removed"] as const;

/** Make a year of these workplaces equal to their list. */
export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    year: v.number(),
    lists,
    /** How many changes the person was shown; anything else is refused. */
    expected: v.object({
      added: v.number(),
      moved: v.number(),
      renamed: v.number(),
      removed: v.number(),
    }),
    /** The lists the person was shown, each workplace its fingerprint. */
    seen: v.array(
      v.object({ warehouseId: v.id("warehouses"), fingerprint: v.string() }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.create,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holidayYear.save",
      requestId: args.requestId,
      payload: {
        year: args.year,
        lists: args.lists,
        expected: args.expected,
        seen: args.seen,
      },
      table: "warehouses",
      run: async () => {
        const plans = await planLists(ctx, args);
        if (isRefusal(plans)) return plans;
        // Somebody else changed a list between the preview and the tap, or
        // closed a month.
        const seen = new Map(
          args.seen.map((one) => [one.warehouseId, one.fingerprint]),
        );
        if (
          plans.some((one) => seen.get(one.site._id) !== one.fingerprint) ||
          KINDS.some(
            (kind) =>
              plans.reduce((sum, one) => sum + one[kind].length, 0) !==
              args.expected[kind],
          )
        )
          return fail("HOLIDAYS_CHANGED");
        const now = Date.now();
        for (const one of plans) {
          for (const row of one.removed)
            await ctx.tenantDb.delete("hrHolidays", row._id);
          for (const { before, day } of [...one.moved, ...one.renamed])
            await ctx.tenantDb.patch("hrHolidays", before._id, {
              date: day.date,
              name: day.name,
              nameEn: day.nameEn,
            });
          for (const day of one.added)
            await ctx.tenantDb.insert("hrHolidays", {
              warehouseId: one.site._id,
              ...plain(day),
              ...ratesOf(day),
              createdAt: now,
              createdByUserId: ctx.tenant.actor._id,
            });
        }
        // Undo tells these back: it may only take away what was saved here. A
        // repeated request gets none, as the lists may be others by then.
        const after = [];
        for (const { site } of plans)
          after.push({
            warehouseId: site._id,
            fingerprint: await fingerprintOf(
              await yearHolidays(ctx, site._id, args.year),
            ),
          });
        return {
          documentId: plans[0]!.site._id,
          extra: { after },
          changes: [
            { field: "year", to: String(args.year) },
            ...plans.flatMap((one) => [
              { field: "site", to: one.site._id },
              ...one.added.map((day) => ({
                field: "added",
                to: `${day.date} ${day.name}`,
              })),
              ...one.moved.map(({ before, day }) => ({
                field: "moved",
                from: before.date,
                to: `${day.date} ${day.name}`,
              })),
              ...one.renamed.map(({ before, day }) => ({
                field: "renamed",
                from: before.name,
                to: `${day.date} ${day.name}`,
              })),
              ...one.removed.map((row) => ({
                field: "removed",
                from: `${row.date} ${row.name}`,
              })),
            ]),
          ],
        };
      },
    }),
});
