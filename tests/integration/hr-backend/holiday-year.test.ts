import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as holidayYear from "../../../convex/hr/holidayYear";
import * as setup from "../../../convex/hr/setup";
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
const NOTHING = { added: 0, moved: 0, renamed: 0, removed: 0 };

async function world() {
  const hr = await timeWorld(
    { "hr/holidayYear": holidayYear, "hr/setup": setup },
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
  const save = (
    list: Pick<ReturnType<typeof args>, "year"> & { lists: unknown },
    expected: Partial<typeof NOTHING>,
    subject = HR_USER,
  ) =>
    hr.call(subject, holidayYear.save, {
      requestId: hrRequestId(),
      ...(list as ReturnType<typeof args>),
      expected: { ...NOTHING, ...expected },
    });
  const dates = async (siteId = hr.siteId) =>
    (await hr.rows<Row>("hrHolidays"))
      .filter((row) => row.warehouseId === siteId)
      .map((row) => `${row.date} ${row.name}`)
      .sort();
  return { hr, other, put, args, plan, save, dates };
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
    // A holiday cannot move out of the closed month either.
    const [move] = await plan(
      args([
        { date: dec(28), name: "Factory day" },
        { date: dec(31), name: "Year end" },
      ]),
    );
    expect(move).toMatchObject({
      moved: [],
      kept: [{ date: dec(20), why: "CLOSED" }],
    });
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

  it("refuses a list that is no longer the one that was shown", async () => {
    const { put, args, save, dates } = await world();
    const list = args([{ date: dec(31), name: "Year end" }]);
    await put(5, "Father's Day");
    expect(await save(list, { added: 1 })).toMatchObject({
      written: false,
      error: { code: "HOLIDAYS_CHANGED" },
    });
    expect(await dates()).toHaveLength(1);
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
