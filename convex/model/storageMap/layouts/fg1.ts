import type { LayoutApi } from "../language";

export function fg1({
  building,
  column,
  aisle,
  closed,
  gap,
  spot,
}: LayoutApi): void {
  // FG1, revision 3. Metres from the top-left corner.
  building("FG1", { width: 12.26, depth: 29.93, height: 3.3 });

  // Left wall
  column(
    "FG1-L##",
    {
      x: 0,
      width: 2.87,
      high: 3,
      pallet: { width: 1.1, depth: 1.0, height: 1.05 },
    },
    [
      4.82,
      closed(1.6),
      5.86,
      gap(1.5),
      12.4,
      aisle(0.3),
      spot(1.7, { high: 2 }),
      aisle(0.3),
      spot(1.45, { high: 2 }),
    ],
  );

  // Right wall. The first three spots are narrower.
  column(
    "FG1-R##",
    {
      x: 4.42,
      y: 3.08,
      width: 7.84,
      between: aisle(0.3),
      pallet: { width: 1.2, depth: 1.0, height: 1.45 },
      high: 2,
    },
    [
      spot(1.65, { width: 7.26 }),
      spot(3.0, { width: 7.26 }),
      spot(3.0, { width: 7.26 }),
      1.6,
      3.0,
      2.9,
      2.9,
      2.9,
      1.7,
      1.5,
    ],
  );

  closed(
    { en: "Receiving", th: "พื้นที่รับสินค้า" },
    {
      x: 2.87,
      y: 0,
      width: 1.55,
      depth: 29.93,
    },
  );
  closed(
    { en: "Reserved corner", th: "มุมที่กันไว้" },
    {
      x: 0.2,
      y: 10.9,
      width: 1.2,
      depth: 0.65,
      height: 0.75,
    },
  );
}
