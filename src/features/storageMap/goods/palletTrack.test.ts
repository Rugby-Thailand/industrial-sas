import { describe, expect, it } from "vitest";
import { palletTrack, piecesAt, shareOf, shareOfSlot } from "./palletTrack";

describe("the slider of a delivery", () => {
  it("stops at quarters of a pallet, wherever the finger is", () => {
    const track = palletTrack(1_200, 400);
    const stops = new Set<number>();
    for (let px = 0; px <= 300; px += 1)
      stops.add(piecesAt(track, px / 300, true));
    expect([...stops]).toEqual(
      Array.from({ length: 13 }, (_, quarter) => quarter * 100),
    );
  });

  it("gives a last pallet with a few pieces as much room as the others", () => {
    const track = palletTrack(802, 400);
    expect(track.slots).toBe(3);
    expect(piecesAt(track, 1 / 3, true)).toBe(400);
    expect(piecesAt(track, 2 / 3, true)).toBe(800);
    expect(piecesAt(track, 0.7, true)).toBe(800);
    expect(piecesAt(track, 0.95, true)).toBe(802);
    // Its handle stands at the pallet that is drawn there.
    expect(shareOf(track, 400)).toBeCloseTo(1 / 3);
    expect(shareOf(track, 802)).toBe(1);
    expect(shareOfSlot(track, 2, 801)).toBe(0.5);
  });

  it("goes by whole pallets where several are drawn as one", () => {
    const track = palletTrack(7_950, 400);
    expect(track).toMatchObject({ pallets: 20, group: 3, slots: 7 });
    for (let px = 0; px <= 300; px += 1) {
      const pieces = piecesAt(track, px / 300, true);
      expect(pieces === 7_950 || pieces % 400 === 0).toBe(true);
    }
    expect(piecesAt(track, 1, true)).toBe(7_950);
  });

  it("takes quarters of what is due when that is less than one pallet", () => {
    const track = palletTrack(100, 400);
    expect(piecesAt(track, 0.5, true)).toBe(50);
    expect(piecesAt(track, 0, true)).toBe(0);
    expect(piecesAt(track, 1, true)).toBe(100);
  });

  it("keeps pieces whole, and no finer than a gram", () => {
    expect(piecesAt(palletTrack(50, 50), 0.26, true)).toBe(13);
    expect(piecesAt(palletTrack(12.345, 12.345), 0.26, false)).toBe(3.086);
    expect(piecesAt(palletTrack(12.345, 12.345), 1, false)).toBe(12.345);
  });

  it("counts as many pallets as the line below it", () => {
    // 148.4 / 21.2 is a little over 7 for a computer.
    const track = palletTrack(148.4, 21.2);
    expect(track).toMatchObject({ pallets: 7, slots: 7 });
    expect(shareOf(track, 148.4)).toBe(1);
    expect(piecesAt(track, 1, false)).toBe(148.4);
    const small = palletTrack(2.1, 0.3);
    expect(small.pallets).toBe(7);
    expect(shareOf(small, 2.1)).toBe(1);
  });

  it("never leaves the delivery", () => {
    const track = palletTrack(900, 400);
    expect(piecesAt(track, -3, true)).toBe(0);
    expect(piecesAt(track, 3, true)).toBe(900);
    expect(palletTrack(900, 0).slots).toBe(0);
  });
});
