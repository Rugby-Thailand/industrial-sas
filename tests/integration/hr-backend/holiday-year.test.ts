import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as holidayCalendars from "../../../convex/hr/holidayCalendars";
import * as holidayYear from "../../../convex/hr/holidayYear";
import * as policies from "../../../convex/hr/policies";
import * as setup from "../../../convex/hr/setup";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

type Row = {
  warehouseId: string;
  date: string;
  name: string;
  nameEn?: string;
  workBasisPoints?: number;
};
type Seen = { warehouseId: Id<"warehouses">; fingerprint: string }[];
const NOTHING = { added: 0, moved: 0, renamed: 0, removed: 0 };

async function world() {
  const hr = await timeWorld(
    {
      "hr/holidayCalendars": holidayCalendars,
      "hr/holidayYear": holidayYear,
      "hr/policies": policies,
      "hr/setup": setup,
    },
    { people: 1 },
  );
  const other = (await hr.world.t.run((ctx) =>
    ctx.db.insert("warehouses", {
      ...{ orgId: hr.world.orgA, code: "TWO", name: "Second site" },
      status: "ACTIVE",
    } as never),
  )) as Id<"warehouses">;
  const put = (day: number, name: string, fields: object = {}) =>
    hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: dec(day),
        name,
        createdAt: 0,
        createdByUserId: hr.world.userA,
        ...fields,
      } as never),
    );
  const args = (
    days: { date: string; name: string; nameEn?: string }[],
    warehouseIds = [hr.siteId],
  ) => ({ year: 2026, lists: [{ warehouseIds, days }] });
  const plan = async (list: ReturnType<typeof args>, subject = HR_USER) =>
    ready(await hr.call(subject, holidayYear.plan, list)).sites;
  /** The lists as they are now, as the page is told them. */
  const seenNow = async (list: { lists: unknown }): Promise<Seen> => {
    const answer = await hr.call(
      HR_USER,
      holidayYear.plan,
      list as ReturnType<typeof args>,
    );
    return answer.ok
      ? answer.sites.map(({ warehouseId, fingerprint }) => ({
          warehouseId,
          fingerprint,
        }))
      : [];
  };
  const save = async (
    list: Pick<ReturnType<typeof args>, "year"> & { lists: unknown },
    expected: Partial<typeof NOTHING>,
    subject = HR_USER,
    seen?: Seen,
  ) =>
    (await hr.call(subject, holidayYear.save, {
      requestId: hrRequestId(),
      ...(list as ReturnType<typeof args>),
      expected: { ...NOTHING, ...expected },
      seen: seen ?? (await seenNow(list)),
    })) as { written: boolean; documentId: string; after?: Seen };
  const dates = async (siteId = hr.siteId) =>
    (await hr.rows<Row>("hrHolidays"))
      .filter((row) => row.warehouseId === siteId)
      .map((row) => `${row.date} ${row.name}`)
      .sort();
  return { hr, other, put, args, plan, save, seenNow, dates };
}

describe("a year of holidays", () => {
  it("makes several workplaces equal to one list, hand-made dates included", async () => {
    const { hr, other, put, args, plan, save, dates } = await world();
    await put(5, "Father's Day");
    await put(9, "Constitution Day", { workBasisPoints: 30_000 });
    await put(31, "Old name");
    const list = args(
      [
        { date: dec(10), name: "Constitution Day" },
        { date: dec(30), name: "Factory day" },
        { date: dec(31), name: "Year end" },
      ],
      [hr.siteId, other],
    );
    const [here, there] = await plan(list);
    expect(here).toMatchObject({
      added: [{ date: dec(30) }],
      moved: [{ from: dec(9), date: dec(10) }],
      renamed: [{ from: "Old name", name: "Year end" }],
      removed: [{ date: dec(5) }],
      kept: [],
    });
    expect(there!.added).toHaveLength(3);
    saved(await save(list, { added: 4, moved: 1, renamed: 1, removed: 1 }));
    const all = [
      `${dec(10)} Constitution Day`,
      `${dec(30)} Factory day`,
      `${dec(31)} Year end`,
    ];
    expect(await dates()).toEqual(all);
    expect(await dates(other)).toEqual(all);
    // A date that moved keeps the rate agreed for it.
    expect(
      (await hr.rows<Row>("hrHolidays")).find((row) => row.workBasisPoints),
    ).toMatchObject({ date: dec(10), workBasisPoints: 30_000 });

    // The lists of before put everything back, each workplace its own.
    saved(
      await save(
        {
          year: 2026,
          lists: [here!, there!].map((site) => ({
            warehouseIds: [site.warehouseId],
            days: site.before,
          })),
        },
        { added: 1, moved: 1, renamed: 1, removed: 4 },
      ),
    );
    expect(await dates()).toEqual([
      `${dec(5)} Father's Day`,
      `${dec(9)} Constitution Day`,
      `${dec(31)} Old name`,
    ]);
    expect(await dates(other)).toEqual([]);
  });

  it("leaves a closed month as it is and still saves the rest", async () => {
    const { hr, put, args, plan, save, dates } = await world();
    await put(20, "Factory day");
    await hr.work("E001", at(21, 8), at(21, 17));
    vi.setSystemTime(at(22, 9));
    await hr.close(20, 21);
    const list = args([
      { date: dec(21), name: "Too late" },
      { date: dec(31), name: "Year end" },
    ]);
    const [site] = await plan(list);
    expect(site).toMatchObject({
      added: [{ date: dec(31) }],
      removed: [],
      kept: [
        { date: dec(20), why: "CLOSED" },
        { date: dec(21), why: "CLOSED" },
      ],
    });
    saved(await save(list, { added: 1 }));
    expect(await dates()).toEqual([
      `${dec(20)} Factory day`,
      `${dec(31)} Year end`,
    ]);
    // A holiday cannot leave the closed month: its new date is one more.
    const [move] = await plan(
      args([
        { date: dec(28), name: "Factory day" },
        { date: dec(31), name: "Year end" },
      ]),
    );
    expect(move).toMatchObject({
      added: [{ date: dec(28), name: "Factory day" }],
      moved: [],
      removed: [],
      kept: [{ date: dec(20), why: "CLOSED" }],
    });
    // Nor move into it: it stays where it is.
    const [into] = await plan(
      args([
        { date: dec(20), name: "Factory day" },
        { date: dec(21), name: "Year end" },
      ]),
    );
    expect(into).toMatchObject({
      added: [],
      moved: [],
      removed: [],
      kept: [{ date: dec(21), why: "CLOSED", stays: dec(31) }],
    });
  });

  it("adds a new date on its own for somebody who may not move the old one", async () => {
    const { hr, put, args, plan, save, dates } = await world();
    const officer = await hr.member("officer", "HR_OFFICER");
    await hr.world.t.run(async (ctx) => {
      // The officer adds; changing and removing are other rights.
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode === "hr.holidays.update")
          await ctx.db.delete(row._id);
    });
    await put(5, "Factory day");
    const list = args([{ date: dec(28), name: "Factory day" }]);
    const [site] = await plan(list, officer.subject);
    expect(site).toMatchObject({
      added: [{ date: dec(28) }],
      moved: [],
      kept: [{ date: dec(5), why: "NOT_ALLOWED" }],
    });
    saved(await save(list, { added: 1 }, officer.subject));
    expect(await dates()).toEqual([
      `${dec(5)} Factory day`,
      `${dec(28)} Factory day`,
    ]);
  });

  it("removes nothing for somebody who may not, and lets nobody else save", async () => {
    const { hr, put, args, plan, save, dates } = await world();
    const officer = await hr.member("officer", "HR_OFFICER");
    await put(5, "Father's Day");
    const list = args([{ date: dec(31), name: "Year end" }]);
    const [site] = await plan(list, officer.subject);
    expect(site).toMatchObject({
      added: [{ date: dec(31) }],
      removed: [],
      kept: [{ date: dec(5), why: "NOT_ALLOWED" }],
    });
    saved(await save(list, { added: 1 }, officer.subject));
    expect(await dates()).toHaveLength(2);
    const { subject } = hr.person();
    await expect(plan(list, subject)).rejects.toThrow("DENIED");
    await expect(save(list, { added: 1 }, subject)).rejects.toThrow("DENIED");
  });

  const CHANGED = { written: false, error: { code: "HOLIDAYS_CHANGED" } };

  it("refuses a list that is no longer the one that was shown", async () => {
    const { hr, put, args, save, seenNow, dates } = await world();
    const list = args([{ date: dec(31), name: "Year end" }]);
    const row = await put(5, "Father's Day");
    const seen = await seenNow(list);
    // As many changes as before, but another holiday would go.
    await hr.world.t.run((ctx) =>
      ctx.db.patch(row as Id<"hrHolidays">, { name: "Factory day" }),
    );
    const change = { added: 1, removed: 1 };
    expect(await save(list, change, HR_USER, seen)).toMatchObject(CHANGED);
    expect(await save(list, change, HR_USER, [])).toMatchObject(CHANGED);
    expect(await dates()).toEqual([`${dec(5)} Factory day`]);
    saved(await save(list, change));
  });

  it("never takes back what somebody else did after the save", async () => {
    const { hr, args, save, dates } = await world();
    const done = await save(
      args([
        { date: dec(30), name: "Factory day" },
        { date: dec(31), name: "Year end" },
      ]),
      { added: 2 },
    );
    saved(done);
    const row = (await hr.rows<Row & { _id: string }>("hrHolidays")).find(
      ({ date }) => date === dec(30),
    )!;
    const pay = async (workBasisPoints?: number) =>
      hr.world.t.run((ctx) =>
        ctx.db.patch(row._id as Id<"hrHolidays">, { workBasisPoints }),
      );
    // The same dates and names, with another pay agreed for one.
    await pay(30_000);
    const undo = () => save(args([]), { removed: 2 }, HR_USER, done.after);
    expect(await undo()).toMatchObject(CHANGED);
    expect(await dates()).toHaveLength(2);
    await pay(undefined);
    saved(await undo());
    expect(await dates()).toEqual([]);
  });

  it("refuses two holidays on one date, another year and no workplace", async () => {
    const { hr, args, save } = await world();
    const day = { date: dec(31), name: "Year end" };
    for (const [days, sites, code] of [
      [[day, { ...day, name: "Again" }], [hr.siteId], "HOLIDAY_DATE_INVALID"],
      [[{ ...day, date: "2027-01-01" }], [hr.siteId], "HOLIDAY_DATE_INVALID"],
      [[day], [], "SITES_INVALID"],
      [[day], [hr.siteId, hr.siteId], "SITES_INVALID"],
    ] as const)
      expect(await save(args([...days], [...sites]), {})).toMatchObject({
        written: false,
        error: { code },
      });
  });
});

it("keeps an English name with the name it was written for", async () => {
  const { hr } = await world();
  const name = async (fields: { name: string; nameEn?: string }) => {
    saved(
      await hr.call(HR_USER, setup.saveHoliday, {
        requestId: hrRequestId(),
        warehouseId: hr.siteId,
        date: dec(31),
        ...fields,
      }),
    );
    const [row] = await hr.rows<Row>("hrHolidays");
    return [row!.name, row!.nameEn];
  };
  expect(await name({ name: "วันสิ้นปี", nameEn: "Year end" })).toEqual([
    "วันสิ้นปี",
    "Year end",
  ]);
  expect(await name({ name: "วันสิ้นปี" })).toEqual(["วันสิ้นปี", "Year end"]);
  expect(await name({ name: "ปิดโรงงาน" })).toEqual(["ปิดโรงงาน", undefined]);
});

describe("on which weekdays people work", () => {
  const SIX = {
    ...{ startTime: "08:00", endTime: "17:00", endsNextDay: false },
    ...{ breakMinutes: 60, workDays: [1, 2, 3, 4, 5, 6] },
  };
  const days = async (
    { hr, other }: Awaited<ReturnType<typeof world>>,
    year = 2027,
  ) =>
    ready(
      await hr.call(HR_USER, holidayYear.workdays, {
        year,
        warehouseIds: [hr.siteId, other],
      }),
    );

  it("counts everybody at the chosen workplaces who is still there", async () => {
    const all = await world();
    const { hr, other } = all;
    await hr.employee("S1", { warehouseId: other, schedule: SIX });
    await hr.employee("S2", {
      schedule: { ...SIX, workDays: [0, 6] },
      employmentEndDate: dec(31),
    });
    await hr.employee("S3", { schedule: SIX, status: "INACTIVE" });
    expect(await days(all)).toMatchObject({
      complete: true,
      people: [2, 2, 2, 2, 2, 1, 0],
    });
    // S2 is there until the end of this year, and works Sundays.
    expect((await days(all, 2026)).people).toEqual([2, 2, 2, 2, 2, 2, 1]);
  });

  it("counts shifts on days the weekly schedules leave free", async () => {
    const all = await world();
    const { hr } = all;
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrRosterAssignments", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        employeeId: hr.person().id,
        // A Saturday.
        businessDate: dec(26),
        kind: "SHIFT",
        ...{ revision: 1, createdAt: 0, updatedAt: 0 },
        updatedByUserId: hr.world.userA,
      } as never),
    );
    expect(await days(all)).toMatchObject({
      complete: true,
      people: [1, 1, 1, 1, 1, 1, 0],
    });
  });

  it("does not claim to know when somebody has no schedule", async () => {
    const all = await world();
    await all.hr.employee("S1", { schedule: undefined });
    expect(await days(all)).toMatchObject({ complete: false });
  });
});

it("counts a substitute for Labour Day only where nobody works on 1 May", async () => {
  const { hr, put } = await world();
  // 1 May 2027 is a Saturday; the list has Monday 3 May in its place.
  await put(1, "Labour Day (substitute)", { date: "2027-05-03" });
  for (let month = 1; month <= 12; month += 1)
    await put(1, `Day ${month}`, {
      date: `2027-${String(month).padStart(2, "0")}-15`,
    });
  saved(
    await hr.call(HR_USER, policies.saveDraft, {
      requestId: hrRequestId(),
      capability: "LEAVE",
      expectedVersion: 0,
      effectiveDate: "2027-01-01",
      config: thailandDefaults() as never,
    }),
  );
  const blockers = async () =>
    (
      (await hr.call(HR_USER, policies.current, { capability: "LEAVE" })) as {
        blockers: string[];
      }
    ).blockers;
  const missing = `HOLIDAYS_REQUIRED:${hr.siteId}`;
  expect(await blockers()).not.toContain(missing);
  await hr.employee("SAT", {
    schedule: {
      ...{ startTime: "08:00", endTime: "17:00", endsNextDay: false },
      ...{ breakMinutes: 60, workDays: [1, 2, 3, 4, 5, 6] },
    },
  });
  expect(await blockers()).toContain(missing);
  await put(1, "Labour Day", { date: "2027-05-01" });
  expect(await blockers()).not.toContain(missing);
});

describe("one date", () => {
  const facts = { type: "COMPANY" as const, workBasisPoints: 30_000 };
  const send = async (
    hr: Awaited<ReturnType<typeof world>>["hr"],
    fields: object,
  ) =>
    (await hr.call(HR_USER, setup.saveHoliday, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      date: dec(31),
      name: "Year end",
      ...fields,
    })) as { written: boolean; documentId: string };

  it("comes back from Undo with its type and agreed pay, and never over another", async () => {
    const { hr } = await world();
    saved(await send(hr, { restore: facts }));
    expect(await hr.rows<Row>("hrHolidays")).toMatchObject([facts]);
    expect(await send(hr, { name: "Old", restore: {} })).toMatchObject({
      written: false,
      error: { code: "HOLIDAYS_CHANGED" },
    });
    expect(
      await send(hr, { date: dec(30), restore: { workBasisPoints: 1 } }),
    ).toMatchObject({ error: { code: "HOLIDAY_RATE_INVALID" } });
    expect(await hr.rows<Row>("hrHolidays")).toHaveLength(1);
  });

  it("is refused in a year no page shows; one that is there is listed and goes", async () => {
    const { hr, put } = await world();
    for (const date of ["2570-05-01", "1999-12-31"])
      expect(await send(hr, { date })).toMatchObject({
        written: false,
        error: { code: "HOLIDAY_YEAR_INVALID" },
      });
    const list = async () =>
      (await hr.call(HR_USER, holidayCalendars.siteHolidays, {
        warehouseId: hr.siteId,
        year: 2026,
      })) as { outside?: { id: Id<"hrHolidays">; date: string }[] };
    expect(await list()).not.toHaveProperty("outside");
    await put(1, "Labour Day", { date: "2570-05-01" });
    const { outside } = await list();
    expect(outside).toMatchObject([{ date: "2570-05-01" }]);
    saved(
      await hr.call(HR_USER, setup.deleteHoliday, {
        requestId: hrRequestId(),
        holidayId: outside![0]!.id,
      }),
    );
    expect(await list()).not.toHaveProperty("outside");
  });
});
