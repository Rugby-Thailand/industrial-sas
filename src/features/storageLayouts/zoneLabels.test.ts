// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DISC_PX,
  NAME_PX,
  VALUE_PX,
  labelLayout,
  textWidth,
  type ZoneLabels,
} from "./zoneLabels";

const CAP = 0.72;
type Box = readonly [left: number, top: number, right: number, bottom: number];

/** The boxes a layout's labels cover, in px from the zone's corner. */
function boxes(labels: ZoneLabels, code: string, value: string) {
  const found: { part: string; box: Box }[] = [];
  if (labels.name) {
    const { x, y } = labels.name;
    const width = textWidth(code, NAME_PX);
    found.push({ part: "name", box: [x, y - NAME_PX * CAP, x + width, y] });
  }
  if (labels.value) {
    const { x, y } = labels.value;
    const half = textWidth(value, VALUE_PX) / 2;
    found.push({
      part: "value",
      box: [x - half, y - VALUE_PX * CAP, x + half, y],
    });
  }
  if (labels.disc) {
    const { x, y } = labels.disc;
    const r = DISC_PX / 2;
    found.push({ part: "disc", box: [x - r, y - r, x + r, y + r] });
  }
  return found;
}

const overlaps = (a: Box, b: Box) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

describe("zone label layout", () => {
  it("estimates text a little wider than Geist draws it", () => {
    // Measured with canvas from Geist 600 at 11px and 700 at 13px.
    for (const [text, px, measured] of [
      ["A-01", NAME_PX, 24.5],
      ["A-02", NAME_PX, 27],
      ["B-06", NAME_PX, 26.6],
      ["98%", VALUE_PX, 27.6],
      ["100%", VALUE_PX, 34.5],
      ["4%", VALUE_PX, 19],
    ] as const) {
      const estimate = textWidth(text, px);
      expect(estimate, text).toBeGreaterThanOrEqual(measured - 0.5);
      expect(estimate, text).toBeLessThanOrEqual(measured + 2);
    }
  });

  it("keeps the code, the % and the icon in a phone's 39 × 32 px zone", () => {
    for (const value of ["88%", "96%", "100%"]) {
      const labels = labelLayout(39, 32.5, "A-02", value, true);
      expect(labels.name, value).not.toBeNull();
      expect(labels.value, value).not.toBeNull();
      // No room beside the code or the %: a badge on the zone's corner.
      expect(labels.disc, value).toEqual({ x: 39, y: 0 });
    }
  });

  it("puts the icon in the top corner when the zone has room", () => {
    const labels = labelLayout(48, 40, "A-02", "88%", true);
    expect(labels.disc).toEqual({
      x: 48 - 1 - DISC_PX / 2,
      y: 1 + DISC_PX / 2,
    });
    expect(labels.name).not.toBeNull();
  });

  it("puts the icon before the % when a long code fills the top row", () => {
    const labels = labelLayout(64, 40, "BAY-1234", "92%", true);
    expect(labels.name).not.toBeNull();
    expect(labels.disc!.x).toBeLessThan(labels.value!.x);
    expect(labels.disc!.y).toBeGreaterThan(NAME_PX);
  });

  it("sets code, icon and % on one row in a short, wide zone", () => {
    const labels = labelLayout(110, 22, "A-02", "96%", true);
    expect(labels.name!.x).toBeLessThan(labels.disc!.x);
    expect(labels.disc!.x).toBeLessThan(labels.value!.x);
    expect(labels.name!.y).toBe(labels.value!.y);
  });

  it("drops the code, then the icon, as a short zone narrows", () => {
    const parts = (width: number) =>
      boxes(labelLayout(width, 22, "A-02", "96%", true), "A-02", "96%").map(
        ({ part }) => part,
      );
    expect(parts(110)).toEqual(["name", "value", "disc"]);
    expect(parts(52)).toEqual(["value", "disc"]);
    expect(parts(36)).toEqual(["value"]);
    expect(parts(22)).toEqual(["disc"]);
    expect(parts(12)).toEqual([]);
  });

  it("never gives a narrow zone a disc wider than itself", () => {
    // A 1.5 m lane on a phone: 10 px wide, too narrow for the 13 px disc.
    expect(labelLayout(10, 32, "L-1", "96%", true).disc).toBeNull();
    expect(labelLayout(14, 32, "L-1", "96%", true).disc).toBeNull();
    expect(labelLayout(15, 32, "L-1", "96%", true).disc).toEqual({
      x: 15 - 1 - DISC_PX / 2,
      y: 1 + DISC_PX / 2,
    });
  });

  it("never lets labels overlap or leave the zone", () => {
    for (const [code, value, marked] of [
      ["A-01", "64%", false],
      ["A-02", "96%", true],
      ["B-12", "100%", true],
      ["BAY-1234", "12 วัน", true],
      ["Z", "4%", false],
    ] as const) {
      for (let width = 10; width <= 140; width += 3) {
        for (let depth = 8; depth <= 70; depth += 2) {
          const found = boxes(
            labelLayout(width, depth, code, value, marked),
            code,
            value,
          );
          const at = `${code} ${width}×${depth}`;
          for (const [index, { part, box }] of found.entries()) {
            for (const other of found.slice(index + 1))
              expect(overlaps(box, other.box), `${at}: ${part}`).toBe(false);
            // Only a corner badge beside a name may leave the zone.
            const badge =
              part === "disc" &&
              box[0] === width - DISC_PX / 2 &&
              box[1] === -DISC_PX / 2;
            if (badge && found.some((other) => other.part === "name")) continue;
            expect(box[0], at).toBeGreaterThanOrEqual(0);
            expect(box[1], at).toBeGreaterThanOrEqual(0);
            expect(box[2], at).toBeLessThanOrEqual(width);
            expect(box[3], at).toBeLessThanOrEqual(depth);
          }
        }
      }
    }
  });
});
