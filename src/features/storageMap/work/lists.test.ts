import { describe, expect, it } from "vitest";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { Board } from "../data/useBoard";
import { freeOf, lotRows, spotRows, totalsOf } from "./stockRows";
import { boardWork } from "./waiting";

const DAY = 86_400_000;
const now = 1_000 * DAY;
const today = "1972-09-27";
const pallet = (id: string, extra: object = {}) =>
  ({
    id,
    productId: "film",
    lot: "L1",
    pieces: 10,
    h: 1_000,
    since: now - 5 * DAY,
    ...extra,
  }) as unknown as BoardPallet;
const state = (id: string, pallets: BoardPallet[], extra: object = {}) => ({
  place: {
    id,
    code: id,
    w: 1_300,
    d: 1_200,
    h: 3_000,
    load: { w: 1_100, d: 1_000, h: 1_000, high: 2 },
  },
  settings: {},
  seats: pallets.map((one, l) => ({ c: 0, l, pallet: one, state: "stored" })),
  ...extra,
});
const boardOf = (
  places: ReturnType<typeof state>[],
  extra: { waiting?: BoardPallet[]; counting?: object[] } = {},
) =>
  ({
    stock: {
      places,
      pallets: new Map(
        places.flatMap((at) =>
          at.seats.map((seat) => [
            seat.pallet.id,
            { pallet: seat.pallet, at, seat },
          ]),
        ),
      ),
    },
    unplaced: { waiting: extra.waiting ?? [], missing: [] },
    marks: { counting: extra.counting ?? [], problems: [], settings: [] },
    rules: { expirySoonDays: 30, countEveryDays: 90, oldDays: 90 },
  }) as unknown as Board;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const workOf = (board: Board) => boardWork(board, { today, now, dayOf });

describe("work the map knows", () => {
  it("splits what waits by whether it was measured", () => {
    const work = workOf(
      boardOf([], { waiting: [pallet("a"), pallet("b", { h: null })] }),
    );
    expect(work.unplaced.map(({ pallets }) => pallets[0]!.id)).toEqual(["a"]);
    expect(work.unmeasured.map(({ pallets }) => pallets[0]!.id)).toEqual(["b"]);
  });
  it("puts the first to expire first, and expired apart", () => {
    const work = workOf(
      boardOf([
        state("A1", [
          pallet("late", { lot: "L3", expires: "1972-10-10" }),
          pallet("soon", { lot: "L2", expires: "1972-10-01" }),
          pallet("gone", { lot: "L1", expires: "1972-09-26" }),
          pallet("far", { lot: "L4", expires: "1973-09-26" }),
        ]),
      ]),
    );
    expect(work.expiring.map(({ key }) => key)).toEqual(["film|L2", "film|L3"]);
    expect(work.expired.map(({ key }) => key)).toEqual(["film|L1"]);
  });
  it("asks for a count where stock was not counted, unless one runs", () => {
    const places = [
      state("never", [pallet("a")]),
      state("fresh", [pallet("b")], { settings: { countedAt: now - DAY } }),
      state("old", [pallet("c")], { settings: { countedAt: now - 95 * DAY } }),
      state("busy", [pallet("d")]),
      state("empty", []),
    ];
    const work = workOf(
      boardOf(places, { counting: [{ placeId: "busy", countId: "1" }] }),
    );
    expect(work.due).toEqual([
      { placeId: "never", days: null },
      { placeId: "old", days: 95 },
    ]);
  });
});

describe("the stock lists", () => {
  it("sorts lots without a date after the ones that expire", () => {
    const rows = lotRows(
      [
        pallet("a", { lot: "none" }),
        pallet("b", { lot: "late", expires: "1980-01-01" }),
        pallet("c", { lot: "early", expires: "1975-01-01" }),
        pallet("d", { lot: "" }),
      ],
      new Map(),
      { now, dayOf },
      "first",
    );
    expect(rows.map(({ lot }) => lot)).toEqual(["early", "late", "none"]);
  });
  it("starts with goods that miss the date or lot they should have", () => {
    const rows = lotRows(
      [
        pallet("a", { lot: "dated", expires: "1975-01-01" }),
        pallet("b", { lot: "undated" }),
        pallet("c", { lot: "", since: now - 9 * DAY }),
        pallet("d", { lot: "", productId: "box" }),
        pallet("e", { lot: "plain", productId: "box" }),
      ],
      new Map([["film", { name: "Film", shelfLifeDays: 90 }]]) as never,
      { now, dayOf },
      "first",
    );
    expect(rows.map(({ lot, undated }) => [lot, undated])).toEqual([
      ["", true],
      ["undated", true],
      ["dated", false],
      ["plain", false],
    ]);
  });
  it("adds up room, and gives none in a closed spot", () => {
    const rows = spotRows(
      [
        state("A1", [pallet("a")]),
        state("A2", [], { settings: { closed: "Wet" } }),
      ] as never,
      now,
      "room",
    );
    expect(rows.map(freeOf)).toEqual([1, 0]);
    expect(totalsOf(rows)).toMatchObject({
      spots: 2,
      pallets: 1,
      room: 4,
      free: 1,
      percent: 25,
    });
  });
});
