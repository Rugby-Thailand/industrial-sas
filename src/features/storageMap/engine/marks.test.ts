import { describe, expect, it } from "vitest";
import { stopMarks } from "./marks";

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
