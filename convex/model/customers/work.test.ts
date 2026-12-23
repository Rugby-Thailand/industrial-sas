import { describe, expect, it } from "vitest";

import { groupJobs, newestEvents } from "./activity";
import { dueGroupOf, dueKeyOf, mostUrgent, NOTHING_DUE, sumDue } from "./due";
import {
  customerPartKey,
  packQuantityDiffers,
  validateCustomerPart,
} from "./partNumbers";

describe("due groups", () => {
  it.each([
    [undefined, "undated"],
    ["2026-12-09", "late"],
    ["2026-12-10", "today"],
    ["2026-12-11", "soon"],
    ["2026-12-13", "soon"],
    ["2026-12-14", "later"],
  ])("puts %s under %s", (deliveryOn, group) => {
    expect(dueKeyOf(deliveryOn, "2026-12-10", 3)).toBe(group);
  });

  it("counts a customer under its most urgent group only", () => {
    const counts = sumDue([
      { ...NOTHING_DUE, late: 1, soon: 2 },
      { ...NOTHING_DUE, today: 1 },
    ]);
    expect(counts).toEqual({ ...NOTHING_DUE, late: 1, today: 1, soon: 2 });
    expect(dueGroupOf(counts)).toBe("LATE");
    expect(dueGroupOf({ ...counts, late: 0 })).toBe("TODAY");
    expect(dueGroupOf({ ...NOTHING_DUE, later: 4, undated: 2 })).toBeNull();
  });
});

it("keeps the most urgent entries, and every one tied with the last", () => {
  const entries = [
    { id: 1, group: "SOON", earliestOn: "2026-12-11" },
    { id: 2, group: "LATE", earliestOn: "2026-12-05" },
    { id: 3, group: "TODAY", earliestOn: "2026-12-10" },
    { id: 4, group: "LATE", earliestOn: "2026-12-01" },
    { id: 5, group: "TODAY", earliestOn: "2026-12-10" },
  ] as const;
  const ids = (limit: number) => mostUrgent(entries, limit).map(({ id }) => id);
  expect(ids(2)).toEqual([4, 2]);
  expect(ids(3)).toEqual([4, 2, 3, 5]);
  expect(ids(9)).toEqual([4, 2, 3, 5, 1]);
});

describe("recent activity", () => {
  const job = (at: number, on: string, shipmentRef?: string) => ({
    at,
    on,
    factoryOrder: `FO-${at}`,
    shipmentRef,
  });

  it("joins a day's jobs, and keeps each delivery note on its own", () => {
    expect(
      groupJobs([
        job(1, "2026-12-01"),
        job(4, "2026-12-02", "DN-1"),
        job(3, "2026-12-02", "DN-2"),
        job(2, "2026-12-02", "DN-1"),
      ]),
    ).toEqual([
      {
        at: 4,
        jobs: 2,
        factoryOrders: ["FO-4", "FO-2"],
        more: false,
        shipmentRef: "DN-1",
      },
      {
        at: 3,
        jobs: 1,
        factoryOrders: ["FO-3"],
        more: false,
        shipmentRef: "DN-2",
      },
      { at: 1, jobs: 1, factoryOrders: ["FO-1"], more: false },
    ]);
  });

  it("marks only the days on which a read stopped as unfinished", () => {
    const groups = groupJobs(
      [job(1, "2026-12-01"), job(2, "2026-12-02")],
      ["2026-12-01"],
    );
    expect(groups.map(({ more }) => more)).toEqual([false, true]);
  });

  it("shows nothing older than a cut-off list can vouch for", () => {
    const events = newestEvents(
      [
        { events: [{ at: 9 }, { at: 5 }], cutoffAt: 4 },
        { events: [{ at: 7 }, { at: 4 }, { at: 3 }] },
        { events: [] },
      ],
      10,
    );
    expect(events.map(({ at }) => at)).toEqual([9, 7, 5, 4]);
  });

  it("still shows the others when a cut-off list had nothing to show", () => {
    const events = newestEvents(
      [{ events: [], cutoffAt: 5 }, { events: [{ at: 7 }, { at: 3 }] }],
      10,
    );
    expect(events).toEqual([{ at: 7 }]);
  });
});

describe("customer part numbers", () => {
  it("compares without case, spaces or width, but keeps punctuation", () => {
    expect(customerPartKey(" abc 001-ａ ")).toBe("ABC001-A");
    expect(customerPartKey("ABC-001")).not.toBe(customerPartKey("ABC001"));
  });

  it("clears empty text and refuses an impossible quantity", () => {
    expect(
      validateCustomerPart({ customerPartNo: " ", standardPackQty: null }),
    ).toEqual({
      ok: true,
      value: {
        customerPartNo: undefined,
        customerPartKey: undefined,
        customerPartName: undefined,
        standardPackQty: undefined,
      },
    });
    expect(validateCustomerPart({ standardPackQty: 0 })).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field: "standardPackQty" },
    });
  });

  it("warns about a different quantity per box only when both are known", () => {
    expect(packQuantityDiffers(50, 40)).toBe(true);
    expect(packQuantityDiffers(50, 50)).toBe(false);
    expect(packQuantityDiffers(undefined, 40)).toBe(false);
    expect(packQuantityDiffers(50, undefined)).toBe(false);
  });
});
