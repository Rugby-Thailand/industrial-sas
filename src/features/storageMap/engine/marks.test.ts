import { describe, expect, it } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import type { Ink } from "./ink";
import { drawHighlight, stopMarks } from "./marks";
import { cssOf } from "./palette";
import {
  fittedCamera,
  lensFor,
  lookWith,
  modelOf,
  palletAtSeat,
  sceneOf,
} from "./testScene";
import type { MapPoint } from "./types";

const HEIGHT = 20;
const picture = { width: 320, height: 240 };
const place = (points: readonly (readonly [number, number, boolean?])[]) =>
  stopMarks(
    points.map(([x, y, done = false], i) => ({ x, y, n: i + 1, done })),
    HEIGHT,
    picture,
    (text) => Math.max(HEIGHT, text.length * 8),
  );
const textsOf = (marks: ReturnType<typeof place>) =>
  marks.map(({ text }) => text);

describe("the numbers of the stops", () => {
  it("gives stops that follow each other closely one mark", () => {
    expect(
      textsOf(
        place([
          [100, 100],
          [115, 100],
          [100, 112],
          [200, 100],
        ]),
      ),
    ).toEqual(["1–3", "4"]);
    // What is done looks different, so it keeps its own mark.
    expect(
      textsOf(
        place([
          [100, 100, true],
          [110, 100],
        ]),
      ),
    ).toEqual(["1", "2"]);
  });

  it("never lets one mark cover another", () => {
    // The way comes back past the first stop on the other side of the aisle.
    const marks = place([
      [100, 100],
      [200, 100],
      [104, 104],
      [201, 98],
      [98, 97],
    ]);
    expect(textsOf(marks)).toEqual(["1", "2", "3", "4", "5"]);
    marks.forEach((a, i) =>
      marks.slice(i + 1).forEach((b) => {
        const beside = Math.abs(a.x - b.x) >= (a.width + b.width) / 2;
        const above = Math.abs(a.y - b.y) >= HEIGHT;
        expect(beside || above, `${a.text} and ${b.text}`).toBe(true);
      }),
    );
    expect(marks[0]).toMatchObject({ x: 100, y: 100 });
  });

  it("keeps a mark at the edge whole, and one outside out of the picture", () => {
    const [top, side, far] = place([
      [150, 2],
      [318, 120],
      [150, -300],
    ]);
    expect(top!.y).toBeGreaterThanOrEqual(HEIGHT / 2);
    expect(side!.x + side!.width / 2).toBeLessThanOrEqual(picture.width);
    expect(far!.y).toBe(-300);
  });
});

describe("the pallet that was looked for", () => {
  const layout = compileLayout(fg1);
  const [spot, other] = layout.places;
  const model = modelOf(
    sceneOf(layout, [
      [
        spot!.code,
        lookWith([
          palletAtSeat("low", 0, 0, { code: "P-000412" }),
          palletAtSeat("high", 0, 1),
        ]),
      ],
      [other!.code, lookWith([palletAtSeat("far")])],
    ]),
  );
  /** Everything it paints, in the order in which it lies on the map. */
  function drawn(view: "2d" | "3d", id: string, progress = 1) {
    const fills: { colour: string; points: readonly MapPoint[] }[] = [];
    let points: readonly MapPoint[] = [];
    let lines = 0;
    const g = {
      fillStyle: "",
      fill: () => fills.push({ colour: g.fillStyle, points }),
      stroke: () => lines++,
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
    };
    const ink = {
      g,
      palette: {
        surface: { wood: [100, 50, 0], pad: [9, 9, 9], hold: [200, 0, 0] },
        tone: { stored: [0, 200, 0] },
        css: { pick: "blue" },
      },
      path: (next: readonly MapPoint[]) => (points = next),
      line: (_w: number, _c: string, draw: (on: typeof g) => void) => draw(g),
    } as unknown as Ink;
    const lens = lensFor(model)(fittedCamera(model, view));
    const node = model.nodeOf(spot!.code);
    const code = drawHighlight(ink, model, lens, node, id, progress);
    return { code, fills, lines };
  }

  it("stands whole and in its own colour over what hides it", () => {
    const { code, fills, lines } = drawn("3d", "low");
    expect(code).toBe("P-000412");
    // Two sides of goods over boards, and the top last.
    expect(fills).toHaveLength(5);
    expect(fills.at(-1)!.colour).toBe(cssOf([0, 200, 0]));
    expect(fills.every(({ colour }) => /^#(00|\w\w\w\w00$)/.test(colour))).toBe(
      true,
    );
    // Only the edges of the sides that show, or it looks like a crate.
    expect(lines).toBe(3);
  });

  it("comes up and goes back to where it stands", () => {
    const top = (progress: number) =>
      drawn("3d", "low", progress).fills.at(-1)!.points[0]![1];
    expect(top(0)).toBeCloseTo(top(1));
    expect(top(1) - top(0.5)).toBeCloseTo(14);
  });

  it("is only its top from above, and only an outline in another spot", () => {
    expect(drawn("2d", "low").fills).toHaveLength(1);
    const far = drawn("3d", "far");
    expect(far).toMatchObject({ code: undefined, fills: [], lines: 1 });
  });
});
