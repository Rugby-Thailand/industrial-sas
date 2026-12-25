import type { LayoutApi } from "../language";

export function pd({
  building,
  row,
  grid,
  aisle,
  closed,
  platform,
  stairs,
  cells,
}: LayoutApi): void {
  // PD, revision 1. Metres from the top-left corner.
  building("PD", { width: 61.5, depth: 11.96, height: 3.3 });

  aisle({
    x: 0,
    y: 2.4,
    width: 61.5,
    depth: 1.6,
    label: { en: "Main aisle", th: "ทางเดินหลัก" },
  });

  // Front: L12 to L7, a row each side of the main aisle
  for (let i = 0; i < 6; i++) {
    const n = 12 - i,
      x = i * 10;
    const width = n === 7 ? 11.5 : 10;
    const pallet = { width: 1.1, depth: 1.0, height: 1.3 };
    row(
      `PD-L${n}-#`,
      {
        x,
        y: 0,
        width,
        depth: 2.4,
        from: 13,
        step: -1,
        pallet,
        high: 2,
      },
      [cells(4), aisle(1.6), cells(2)],
    );
    row(
      `PD-L${n}-#`,
      {
        x,
        y: 4,
        width,
        depth: 2.4,
        from: 7,
        step: -1,
        pallet,
        high: 2,
      },
      [cells(7)],
    );
  }

  platform(
    { en: "Raised concrete", th: "พื้นปูนยกสูง" },
    {
      x: 0,
      y: 6.4,
      width: 59.4,
      depth: 1.41,
      height: 0.65,
    },
  );
  stairs({
    x: 59.4,
    y: 6.4,
    width: 2.1,
    depth: 1.51,
    height: 0.65,
  });

  // Back: L6 to L1, three rows each
  for (let i = 0; i < 6; i++) {
    const n = 6 - i,
      x = i * 9.42,
      last = n === 1;
    const cols = last ? 5 : 7,
      width = last ? 9.42 : 9.12;
    grid(`PD-L${n}-#`, {
      x,
      y: 7.81,
      width,
      depth: 4.15,
      rows: 3,
      cols,
      between: aisle(0.3),
      from: 3 * cols,
      step: -1,
      pallet: { width: 1.2, depth: 1.0, height: n < 3 ? 1.8 : 1.45 },
      high: n < 3 ? 1 : 2,
    });
    if (!last) {
      aisle({ x: x + 9.12, y: 7.81, width: 0.3, depth: 4.15 });
    }
  }

  closed(
    { en: "Beside stairs", th: "ข้างบันได" },
    {
      x: 56.52,
      y: 7.81,
      width: 2.88,
      depth: 4.15,
    },
  );
  closed(
    { en: "In front of stairs", th: "หน้าบันได" },
    {
      x: 59.4,
      y: 7.91,
      width: 2.1,
      depth: 4.05,
    },
  );
}
