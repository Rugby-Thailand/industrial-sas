import { describe, expect, it } from "vitest";
import type { StockLayout, StockPart } from "@/lib/convex/stockApi";
import type { BoardPlace } from "../../../../convex/model/stock/board";
import { boardAssembler, partsOf, PART_SIZE } from "./boardStock";

const place = (n: number): BoardPlace => ({
  id: `L${n}`,
  zoneId: `Z${n}`,
  positionId: "",
  code: `A${n}`,
  group: "A",
  floor: 1,
  x: n * 1_500,
  y: 0,
  w: 1_300,
  d: 1_200,
  z: 0,
  h: 4_000,
  level: 0,
  bay: "",
  load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
  condition: "",
});
const layout = (count: number) =>
  ({
    places: Array.from({ length: count }, (_, i) => place(i)),
  }) as unknown as StockLayout;
const pallet = (id: string, extra: object = {}) => ({
  id,
  code: id,
  productId: "film",
  lot: "",
  pieces: 100,
  w: 1_100,
  d: 1_000,
  h: 1_400,
  since: 0,
  rev: 1,
  holdId: `hold-${id}`,
  ...extra,
});
const hold = (id: string, zone: number, l = 0, extra: object = {}) => ({
  id: `hold-${id}`,
  palletId: id,
  zoneId: `Z${zone}`,
  stored: true,
  slot: { c: 0, l },
  ...extra,
});
const part = (holds: object[], pallets: object[]) =>
  ({ holds, pallets }) as unknown as StockPart;
const marks = { settings: [], counting: [] };

describe("the board of a building", () => {
  it("reads the areas in parts", () => {
    const parts = partsOf(layout(PART_SIZE + 3));
    expect(parts.map((zones) => zones.length)).toEqual([PART_SIZE, 3]);
  });

  it("shows the building before its stock is there", () => {
    const read = boardAssembler();
    const empty = read(layout(2), [undefined], undefined);
    expect(empty).toMatchObject({ loading: true });
    expect(empty.places.map((state) => state.seats)).toEqual([[], []]);
  });

  it("keeps places nothing changed on", () => {
    const read = boardAssembler();
    const plan = layout(3);
    const first = part(
      [hold("a", 0), hold("b", 0, 1), hold("c", 1)],
      [pallet("a"), pallet("b"), pallet("c")],
    );
    const before = read(plan, [first], marks);
    expect(before.loading).toBe(false);
    expect(read(plan, [first], marks)).toBe(before);
    expect(before.byCode.get("A0")?.seats.map((s) => s.pallet.id)).toEqual([
      "a",
      "b",
    ]);

    const after = read(
      plan,
      [
        part(
          [hold("a", 0), hold("b", 0, 1), hold("c", 1)],
          [pallet("a"), pallet("b"), pallet("c", { rev: 2, hold: "WET" })],
        ),
      ],
      marks,
    );
    expect(after.places[0]).toBe(before.places[0]);
    expect(after.places[2]).toBe(before.places[2]);
    expect(after.places[1]).not.toBe(before.places[1]);
    expect(after.pallets.get("c")?.pallet.hold).toBe("WET");
  });

  it("follows what was set for one place", () => {
    const read = boardAssembler();
    const plan = layout(2);
    const none = part([], []);
    const before = read(plan, [none], marks);
    const after = read(plan, [none], {
      settings: [{ placeId: "L1", closed: "Wet floor" }],
      counting: [
        { placeId: "L0", countId: "C", status: "WAITING", still: true },
        { placeId: "L1", countId: "C", status: "COUNTED", still: false },
      ],
    } as unknown as typeof marks);
    expect(after.byId.get("L1")).toMatchObject({
      settings: { closed: "Wet floor" },
      counting: false,
    });
    expect(after.byId.get("L0")).toMatchObject({ counting: true });
    expect(before.byId.get("L1")?.settings).toEqual({});
  });

  it("knows where a planned move ends", () => {
    const read = boardAssembler();
    const stock = read(
      layout(2),
      [
        part(
          [hold("a", 0), { ...hold("a", 1), id: "hold-target", stored: false }],
          [pallet("a", { move: "planned" })],
        ),
      ],
      marks,
    );
    expect(stock.pallets.get("a")).toMatchObject({
      at: { place: { code: "A0" } },
      target: { place: { code: "A1" } },
      seat: { move: "planned", state: "stored" },
    });
  });

  it("keeps pallets that were scanned to a whole area with exact positions", () => {
    const exact = { ...place(0), positionId: "P1" };
    const plan = { places: [exact] } as unknown as StockLayout;
    const stock = boardAssembler()(
      plan,
      [
        part(
          [
            hold("seated", 0, 0, { positionId: "P1" }),
            hold("loose", 0),
            // Only the place its move goes to: it stands somewhere else.
            { ...hold("away", 0), id: "hold-target", stored: false },
          ],
          [pallet("seated"), pallet("loose"), pallet("away")],
        ),
      ],
      marks,
    );
    expect([...stock.pallets.keys()]).toEqual(["seated"]);
    expect(stock.loose).toMatchObject([
      { pallet: { id: "loose" }, state: "stored" },
    ]);
  });
});
