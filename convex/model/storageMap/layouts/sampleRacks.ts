import type { LayoutApi } from "../language";

export function sampleRacks({
  building,
  floor,
  grid,
  rack,
  aisle,
  closed,
  stairs,
}: LayoutApi): void {
  // Sample building, not one of yours
  building("DEMO", { width: 30, depth: 18, height: 7.2 });

  floor(1);
  const euro = { width: 1.2, depth: 0.8, height: 1.35 };
  const wide = { width: 1.1, depth: 1.0, height: 1.4 };
  rack("A", { x: 1.5, y: 0.6, bays: 8, levels: 4, pallet: wide });
  rack("B", { x: 1.5, y: 4.8, bays: 8, levels: 4, pallet: euro });
  rack("C", { x: 1.5, y: 5.9, bays: 8, levels: 4, pallet: euro });
  rack("D", { x: 1.5, y: 10.1, bays: 8, levels: 4, pallet: wide });
  aisle({ x: 0, y: 1.7, width: 24, depth: 3.1 });
  aisle({ x: 0, y: 7.0, width: 24, depth: 3.1 });
  grid("DOCK-##", {
    x: 1.5,
    y: 13.4,
    width: 21.6,
    depth: 3.6,
    cols: 6,
    high: 2,
    pallet: { width: 1.2, depth: 1.0, height: 1.6 },
  });
  closed("Office", {
    x: 25,
    y: 0.6,
    width: 4.4,
    depth: 6,
    height: 2.8,
  });
  stairs({ x: 25, y: 12, width: 2, depth: 5, height: 3.6 });

  floor(2, { width: 18, depth: 12, height: 3.2 });
  grid("M-##", {
    x: 0.8,
    y: 0.8,
    width: 16.4,
    depth: 10.4,
    rows: 4,
    cols: 7,
    between: aisle(1.2),
    high: 2,
    pallet: { width: 1.1, depth: 1.0, height: 1.1 },
  });
}
