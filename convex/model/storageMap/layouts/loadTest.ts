import type { LayoutApi } from "../language";

export function loadTest({ building, rack, aisle }: LayoutApi): void {
  // Load test: 24 racks, 42 bays, 5 levels, 2 pallets each
  building("TEST", { width: 118, depth: 70, height: 9 });

  const size = { x: 2, bays: 42, levels: 5, slots: 2 };
  const name = (n: number) => "R" + String(n).padStart(2, "0");

  for (let pair = 0; pair < 12; pair++) {
    const y = 1 + pair * 5.7;
    rack(name(pair * 2 + 1), { ...size, y });
    rack(name(pair * 2 + 2), { ...size, y: y + 1.1 });
    if (pair < 11) {
      aisle({ x: 0, y: y + 2.2, width: 118, depth: 3.5 });
    }
  }
}
