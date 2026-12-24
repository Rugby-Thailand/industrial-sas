import type { LayoutApi } from "../language";

export function sampleOdd({
  building,
  floor,
  column,
  row,
  grid,
  rack,
  aisle,
  closed,
  door,
  cells,
}: LayoutApi): void {
  // Sample, not one of yours: walls at an angle, rows that follow them, and a cut-out
  building("ODD", {
    height: 5,
    outline: [
      [0, 0],
      [26, 0],
      [38, 9],
      [38, 26],
      [22, 26],
      [22, 19],
      [9, 19],
      [0, 13],
    ],
  });
  floor(1, {
    outline: [
      [0, 0],
      [26, 0],
      [38, 9],
      [38, 26],
      [22, 26],
      [22, 19],
      [9, 19],
      [0, 13],
    ],
    holes: [
      [
        [24.6, 14.2],
        [29.4, 14.2],
        [29.4, 18.2],
        [24.6, 18.2],
      ],
    ],
  });
  const eur = { pallet: { width: 1.2, depth: 1.0, height: 1.4 }, high: 2 };

  grid("ODD-A-##", {
    x: 0.6,
    y: 0.6,
    width: 22.4,
    depth: 5.2,
    rows: 2,
    cols: 8,
    between: aisle(0.8),
    ...eur,
  });
  aisle({ x: 0.6, y: 5.8, width: 22.4, depth: 2.4, label: "Main aisle" });
  grid("ODD-B-##", {
    x: 3.2,
    y: 8.2,
    width: 16.8,
    depth: 5.0,
    rows: 2,
    cols: 6,
    between: aisle(0.8),
    ...eur,
  });

  // Follows the slanted wall
  const slope = (Math.atan2(9, 12) * 180) / Math.PI;
  rack("ODD-R", {
    x: 25.4,
    y: 0.95,
    turn: slope,
    bays: 5,
    bay: 2.7,
    levels: 3,
    level: 1.5,
    depth: 1.1,
    pallet: { width: 1.2, depth: 1.0, height: 1.3 },
  });
  row("ODD-C-##", { x: 9.4, y: 16.6, width: 11.8, depth: 1.9, ...eur }, [
    cells(5),
  ]);
  column("ODD-D-##", { x: 34.6, y: 10.4, width: 2.8, ...eur }, [
    2.4,
    2.4,
    2.4,
    aisle(0.8),
    2.4,
    2.4,
  ]);
  row("ODD-E-##", { x: 23, y: 22.6, width: 9.6, depth: 2.8, ...eur }, [
    cells(4),
  ]);

  closed("Office", {
    outline: [
      [0.4, 9.2],
      [2.6, 9.2],
      [2.6, 13.9],
      [0.4, 12.4],
    ],
    height: 2.6,
  });
  door({ x: 12, y: -0.12, width: 4, depth: 0.12 });
  door({ x: 38, y: 21, width: 0.12, depth: 3.5 });
}
