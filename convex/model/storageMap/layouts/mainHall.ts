import type { LayoutApi } from "../language";

export function mainHall({
  building,
  floor,
  column,
  row,
  grid,
  rack,
  place,
  aisle,
  closed,
  stairs,
  lift,
  shelf,
  desk,
  water,
  board,
  door,
  gap,
  cells,
  measure,
  limit,
}: LayoutApi): void {
  // Main hall: ground floor F1, and the deck F2 above part of it.
  // F1 codes and order: the printed plan. F2 codes: the 2025 plan.
  // Sizes: the 2025 survey, until each one is measured again.
  const survey = { en: "2025 survey", th: "แบบสำรวจปี 2568" };
  const hall = measure(
    "hall",
    { en: "Hall, front to back of the rows", th: "โถง ความยาวตามแนวแถว" },
    59.34,
    {
      from: survey,
    },
  );
  const wide = measure(
    "wide",
    { en: "Hall, across", th: "โถง ความกว้าง" },
    19.65,
    { from: survey },
  );
  const front = measure(
    "front",
    { en: "Front aisle", th: "ทางเดินหน้า" },
    1.68,
    { from: survey },
  );
  const three = measure(
    "three",
    { en: "Spots 1 to 3 together", th: "ช่อง 1 ถึง 3 รวมกัน" },
    4.32,
    {
      no: 15,
      from: survey,
    },
  );
  const main = measure("main", { en: "Main aisle", th: "ทางเดินหลัก" }, 1.5, {
    from: survey,
  });
  const eight = measure(
    "eight",
    { en: "Spots 4 to 11 together", th: "ช่อง 4 ถึง 11 รวมกัน" },
    12.15,
    {
      no: 15,
      from: survey,
    },
  );
  const deep = measure(
    "deep",
    { en: "One spot, front to back", th: "หนึ่งช่อง ด้านลึก" },
    1.4,
    {
      no: 15,
      from: survey,
    },
  );
  const strip = measure(
    "strip",
    { en: "Walking strip between two rows", th: "ทางเดินระหว่างสองแถว" },
    0.3,
    {
      no: 14,
      from: survey,
    },
  );
  const end = measure(
    "end",
    { en: "Walkway below L1", th: "ทางเดินใต้แถว L1" },
    2.27,
    {
      no: 13,
      from: survey,
    },
  );
  const mid = measure(
    "mid",
    {
      en: "Space with lift 1 and the shelves",
      th: "ช่วงที่มีลิฟต์ 1 และชั้นวาง",
    },
    5.5,
    {
      from: survey,
    },
  );
  const out = measure(
    "out",
    { en: "Stairs outside the wall", th: "บันไดนอกแนวผนัง" },
    1.65,
    {
      from: { en: "Printed plan", th: "แบบพิมพ์" },
    },
  );

  const right = front + three + main; // left edge of spot 4
  const six = 8.98; // spots 4 to 9 in L1 to L4
  const edge = right + 2.33; // front edge of the deck
  const full = { pallet: { width: 1.2, depth: 1.0, height: 2.2 }, high: 1 };
  const boards = {
    use: "shelf" as const,
    height: 2,
    high: 2,
    pallet: { width: 1.2, depth: 1.0, height: 0.9 },
  };
  const under = { height: 3.2 }; // room below the deck
  const open = { height: 5 }; // nothing above

  // Where every row starts, counted up from the wall below L1
  const top = new Map<number, number>();
  const topOf = (n: number) => top.get(n) ?? 0;
  let y = hall - end;
  type Row = readonly [number: number, depth: number] | "strip" | "mid";
  const rows: Row[] = [
    [1, deep],
    [2, deep],
    "strip",
    [3, deep],
    [4, deep],
    "strip",
    "mid",
    "strip",
  ];
  for (let n = 5; n < 23; n += 2) rows.push([n, deep], [n + 1, deep], "strip");
  rows.push(
    [23, 1.65],
    "strip",
    [24, 1.41],
    [25, 1.41],
    "strip",
    [26, 1.47],
    "strip",
  );
  rows.push(
    [27, 1.41],
    [28, 1.41],
    "strip",
    [29, deep],
    [30, deep],
    "strip",
    [31, deep],
    [32, deep],
  );

  // The wall steps out beside the stairs
  const midTop = hall - end - 4 * deep - 2 * strip - mid;
  building("Main hall", {
    height: 6.6,
    outline: [
      [0, 0],
      [wide, 0],
      [wide, midTop],
      [wide + out, midTop],
      [wide + out, hall],
      [0, hall],
    ],
  });

  floor(1, { name: "F1" });
  aisle({
    x: 0,
    y: 0,
    width: front,
    depth: hall - end,
    label: { en: "Front aisle", th: "ทางเดินหน้า" },
  });
  aisle({ x: front + three, y: 0, width: main, depth: hall - end });
  aisle({
    x: 0,
    y: hall - end,
    width: wide + out,
    depth: end,
    label: { en: "Walkway", th: "ทางเดิน" },
  });

  const left = (n: number) =>
    cells(3, { over: three, ...([11, 12, 14].includes(n) ? boards : open) });
  const deck = (n: number) => {
    const one = eight / 8,
      first = { over: one, ...open },
      rest = { over: eight - one, ...under };
    if (n < 5) return [cells(6, { over: six, ...open })];
    if (n === 5) return [cells(8, { over: eight, ...boards })];
    if (n === 13)
      return [
        cells(1, { ...first, use: "out" }),
        cells(7, { ...rest, use: "out" }),
      ];
    if (n === 12 || n === 14)
      return [cells(1, first), cells(7, { over: eight - one, ...boards })];
    return [cells(1, first), cells(7, rest)];
  };
  for (const r of rows) {
    if (r === "mid") {
      y -= mid;
      continue;
    }
    if (r === "strip") {
      y -= strip;
      aisle({ x: front, y, width: three, depth: strip });
      if (y > topOf(29) || !top.has(29))
        aisle({
          x: right,
          y,
          width: y > midTop + mid ? six : eight,
          depth: strip,
        });
      continue;
    }
    const [n, depth] = r;
    y -= depth;
    top.set(n, y);
    row(`F1-L${n}-#`, { x: front, y, depth, sign: right - main / 2, ...full }, [
      left(n),
      gap(main),
      ...(n < 30 ? deck(n) : []),
    ]);
  }

  limit(
    {
      en: "The rows, strips and walkway along the hall",
      th: "แถว แนววางพาเลท และทางเดินตามความยาวอาคาร",
    },
    hall - topOf(32),
    hall,
  );
  limit(
    {
      en: "The spots and aisles across the hall",
      th: "ช่องและทางเดินตามความกว้างอาคาร",
    },
    right + eight,
    wide,
  );

  // Between L4 and L5: goods waiting to ship, the lift, two shelves without codes
  place("F1-OUT", {
    x: front,
    y: midTop,
    width: three,
    depth: mid,
    use: "out",
    height: 5,
    pallet: { width: 1.2, depth: 1.0, height: 2.2 },
    high: 1,
    fits: [3, 3],
  });
  closed(
    { en: "Keep clear", th: "ห้ามวางของ" },
    { x: right, y: midTop, width: 2.33, depth: 3.19 },
  );
  lift(
    { en: "Lift 1", th: "ลิฟต์ 1" },
    { x: edge, y: midTop, width: 2.18, depth: 3.19, height: 3.3 },
  );
  shelf(
    { en: "Shelf 2", th: "ชั้นวาง 2" },
    {
      x: wide - 7.02,
      y: midTop + 0.6,
      width: 7.02,
      depth: 1.03,
      height: 2.2,
    },
  );
  shelf(
    { en: "Shelf 1", th: "ชั้นวาง 1" },
    {
      x: wide - 7.02,
      y: midTop + mid - 1.03,
      width: 7.02,
      depth: 1.03,
      height: 2.2,
    },
  );

  // Right of L1 to L4: walkway, a shelf without codes, stairs
  aisle({
    x: right + six,
    y: topOf(4),
    width: wide - 1.22 - right - six,
    depth: hall - end - topOf(4),
    label: { en: "Walkway", th: "ทางเดิน" },
  });
  shelf(
    { en: "Shelf 3", th: "ชั้นวาง 3" },
    {
      x: wide - 1.22,
      y: topOf(4),
      width: 1.22,
      depth: 4.74,
      height: 2.2,
    },
  );
  stairs({
    x: wide,
    y: hall - end - 7.35,
    width: out,
    depth: 7.35,
    height: 3.3,
    up: "-y",
    landing: 1.45,
    label: { en: "Stairs to F2", th: "บันไดขึ้น F2" },
  });

  // Beside L29: lift 2, and the stairs along the far wall
  const lift2 = topOf(29) - 3.05;
  closed(
    { en: "Keep clear", th: "ห้ามวางของ" },
    { x: right, y: lift2, width: 2.33, depth: 3.05 },
  );
  lift(
    { en: "Lift 2", th: "ลิฟต์ 2" },
    { x: edge, y: lift2, width: 2.18, depth: 3.05, height: 3.3 },
  );
  stairs({
    x: wide - 1.2 - 7.32,
    y: 0,
    width: 7.32,
    depth: 1.64,
    height: 3.3,
    up: "x",
    landing: 1.45,
    label: { en: "Stairs to F2", th: "บันไดขึ้น F2" },
  });

  water({
    x: 0.06,
    y: topOf(14) - 0.5,
    width: 0.45,
    depth: 0.9,
    height: 1.3,
    label: { en: "Water 2", th: "จุดน้ำดื่ม 2" },
  });
  desk({
    x: front - 0.62,
    y: topOf(12) + 0.2,
    width: 0.6,
    depth: 1.2,
    height: 0.75,
  });
  desk({
    x: right + 1.75,
    y: hall - 0.66,
    width: 1.2,
    depth: 0.6,
    height: 0.75,
  });
  water({
    x: right + 3.35,
    y: hall - 0.51,
    width: 0.9,
    depth: 0.45,
    height: 1.3,
    label: { en: "Water 1", th: "จุดน้ำดื่ม 1" },
  });
  board({
    x: right + 4.65,
    y: hall - 0.16,
    width: 1.5,
    depth: 0.1,
    height: 1.9,
  });

  // Doors: twelve shutters in the front wall, big doors at both ends and at the back
  for (let i = 0; i < 12; i++)
    door({
      x: -0.12,
      y: 0.92 + i * 3.5 + Math.ceil(i / 2) * 0.25 + Math.floor(i / 2) * 2.8,
      width: 0.12,
      depth: 3.5,
    });
  door({ x: 4.7, y: -0.12, width: 5, depth: 0.12 });
  door({ x: 2.5, y: hall, width: 5, depth: 0.12 });
  door({ x: 12.15, y: hall, width: 5, depth: 0.12 });

  // F2: the deck runs from lift to lift, with a landing at each staircase
  const len = midTop + 3.19 - lift2,
    y0 = lift2 - 1.64,
    w2 = wide - edge,
    y1 = y0 + len;
  floor(2, {
    name: "F2",
    at: 3.3,
    height: 4.2,
    x: edge,
    y: 1.64,
    outline: [
      [w2 - 1.2, 0],
      [w2, 0],
      [w2, y1],
      [w2 + out, y1],
      [w2 + out, y1 + 1.16],
      [w2 - out, y1 + 1.16],
      [w2 - out, y1],
      [0, y1],
      [0, y0],
      [w2 - 1.2, y0],
    ],
  });
  const load2 = { pallet: { width: 1.2, depth: 1.0, height: 1.5 }, high: 1 };
  lift(
    { en: "Lift 2", th: "ลิฟต์ 2" },
    { x: 0, y: y0, width: 2.18, depth: 3.05, height: 2.4 },
  );
  lift(
    { en: "Lift 1", th: "ลิฟต์ 1" },
    { x: 0, y: y1 - 3.19, width: 2.18, depth: 3.19, height: 2.4 },
  );
  column(
    "F2-L1-#",
    {
      x: 0,
      y: y0 + 3.05,
      width: 2.1,
      depth: len - 6.24,
      from: 35,
      step: -1,
      pallet: { width: 1.1, depth: 1.0, height: 1.5 },
      high: 1,
    },
    [cells(35)],
  );
  const back = w2 - 0.3 - 5.96; // the rows stop 0.30 m from the wall
  const inRow = { ...load2, sign: (2.1 + back) / 2 };
  aisle({ x: 2.1, y: y0 + 3.05, width: back - 2.1, depth: len - 6.24 });
  aisle({ x: w2 - 0.3, y: y0, width: 0.3, depth: len });

  const widths = [1.5, 2.8, 2.8, 2.8, 2.8, ...Array(9).fill(2.9), 1.5]; // L16 to L2
  limit(
    { en: "The rows on F2", th: "แถวบนชั้น F2" },
    widths.reduce((a, b) => a + b, 0) + 14 * 0.3,
    len,
  );
  let at = y0 + (len - 44.5) / 2,
    l15 = 0;
  widths.forEach((d, i) => {
    const n = 16 - i,
      code = `F2-L${n}-#`,
      half = d / 2;
    if (n === 15) l15 = at;
    if (n === 16 || n === 2)
      row(code, { x: back, y: at, width: 5.96, depth: d, ...inRow }, [
        cells(5),
      ]);
    else if (n > 12) {
      row(
        code,
        { x: back, y: at, width: 3.5, depth: half, from: 3, ...inRow },
        [cells(2)],
      );
      row(code, { x: back, y: at + half, width: 3.5, depth: half, ...inRow }, [
        cells(2),
      ]);
    } else if (n === 12) {
      row(
        code,
        { x: back, y: at, width: 3.5, depth: half, from: 4, ...inRow },
        [cells(2)],
      );
      row(code, { x: back, y: at + half, width: 3.5, depth: half, ...inRow }, [
        cells(2),
      ]);
      grid(code, {
        x: back + 3.8,
        y: at + 0.7,
        width: 2.16,
        depth: 2.1,
        rows: 2,
        from: 6,
        step: -3,
        pallet: { width: 1.2, depth: 0.9, height: 1.5 },
        high: 1,
      });
    } else {
      row(
        code,
        { x: back, y: at, width: 5.96, depth: half, from: 6, ...inRow },
        [cells(5)],
      );
      row(code, { x: back, y: at + half, width: 5.96, depth: half, ...inRow }, [
        cells(5),
      ]);
    }
    at += d;
    if (n > 2) {
      aisle({ x: back, y: at, width: n > 12 ? 3.5 : 5.96, depth: 0.3 });
      at += 0.3;
    }
  });
  rack("F2-R", {
    code: "F2-R-L%b-%l-0",
    x: back + 3.8,
    y: l15,
    along: "y",
    bay: 2.45,
    depth: 2.16,
    bays: 4,
    levels: 3,
    level: 1.26,
    from: 4,
    step: -1,
    pallet: { width: 1.2, depth: 1.0, height: 1.05 },
  });
}
