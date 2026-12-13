// Animated README card for Storage layouts. See kit.mjs for the helpers.
// Story: draw a floor, add zones and racks, codes and QR labels appear,
// a pallet is placed (2D and 3D at once), and zone occupancy updates.
const build = (k) => {
  const { t, show, pre, win, custom, card, pill, qr } = k;
  const ink = 'fill="#0f172a"';
  const muted = 'font-size="13" fill="#64748b"';
  let s = `<style>.grow{transform-box:fill-box;transform-origin:50% 100%}.ping{transform-box:fill-box;transform-origin:center}</style>
<defs><pattern id="stHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#f1f5f9"/><path d="M0 0v7" stroke="#cbd5e1" stroke-width="3"/></pattern></defs>`;

  // Step rail.
  const steps = [
    ["1  Draw the floor", 2, 14],
    ["2  Add zones and racks", 14, 30],
    ["3  Codes and QR labels", 30, 46],
    ["4  Place a pallet", 46, 62],
    ["5  Occupancy updates", 62, 92],
  ];
  steps.forEach(([label, a, b], i) => {
    const x = i * 229;
    s += pill(x, 0, 211, 34, "#eef3fb", "#64748b", label);
    s += pill(x, 0, 211, 34, "#dbe7fb", "#1d4ed8", label, show(a));
    s += pill(x, 0, 211, 34, "#2563eb", "#fff", label, win(a, b - 2));
  });

  // Rack fill pattern: per rack, level 1 and level 2 for bays 1-6. H = the new pallet.
  const racks = [
    ["A-01", "111011", "101001"],
    ["A-02", "110111", "010110"],
    ["A-03", "111101", "10010H"],
  ];
  const zoneB = [1, 1, 0, 1, 0];

  // Panel A: 2D plan, 9 px per metre.
  const X = (m) => 44 + m * 9;
  const Y = (m) => 104 + m * 9;
  s += `<rect x="0" y="52" width="440" height="372" rx="14" fill="#f4f7fc" stroke="#d5e0ef"/>`;
  s +=
    t(16, 84, "2D plan", `font-size="16" font-weight="700" ${ink}`) +
    t(84, 84, "Building A · Floor 1", 'font-size="14" fill="#64748b"');
  s += pill(324, 66, 100, 26, "#e0e7ff", "#4338ca", "Warehouse 1");
  // Floor: fill, 5 m grid, outline that draws itself, dimensions.
  let grid = "";
  for (let m = 5; m < 40; m += 5) grid += `M${X(m)} ${Y(0)}V${Y(26)}`;
  for (let m = 5; m < 26; m += 5) grid += `M${X(0)} ${Y(m)}H${X(40)}`;
  s += `<g ${show(5)}><rect x="${X(0)}" y="${Y(0)}" width="360" height="234" fill="#fff"/><path d="${grid}" stroke="#e8eef7"/></g>`;
  s += `<rect x="${X(0)}" y="${Y(0)}" width="360" height="234" fill="none" stroke="#475569" stroke-width="2" stroke-dasharray="1200" ${custom("stFloor", "0%,2%{stroke-dashoffset:1200;opacity:1}12%,93%{stroke-dashoffset:0;opacity:1}97%,100%{stroke-dashoffset:0;opacity:0}")}/>`;
  s += `<g ${show(7)}><path d="M${X(0)} 344v8M${X(0)} 348H${X(40)}M${X(40)} 344v8" stroke="#94a3b8"/>${t(224, 368, "40 m", `${muted} text-anchor="middle"`)}<path d="M28 ${Y(0)}h8M32 ${Y(0)}V${Y(26)}M28 ${Y(26)}h8" stroke="#94a3b8"/></g>`;
  s += `<g ${show(7)}><text x="22" y="221" transform="rotate(-90 22 221)" ${muted} text-anchor="middle">26 m</text></g>`;
  // Unavailable dock area.
  s += `<g ${show(15)}><rect x="${X(30)}" y="${Y(18)}" width="90" height="72" fill="url(#stHatch)" stroke="#94a3b8"/>${t(X(35), Y(22) - 2, "Dock", `font-size="14" font-weight="600" fill="#475569" text-anchor="middle"`)}${t(X(35), Y(22) + 16, "Unavailable", `${muted} text-anchor="middle"`)}</g>`;
  // Zone A with three racks of six bays.
  s += `<g ${show(15)}><rect x="60" y="118" width="276" height="140" rx="8" fill="none" stroke="#93b4ee" stroke-dasharray="5 4"/>${t(68, 134, "Zone A · racks", 'font-size="14" font-weight="600" fill="#1d4ed8"')}</g>`;
  racks.forEach(([code, l1, l2], r) => {
    const y = Y(4 + r * 5);
    let row = `<rect x="${X(3)}" y="${y}" width="216" height="18" rx="3" fill="#fff" stroke="#7c9bd6"/>`;
    for (let b = 1; b < 6; b++)
      row += `<path d="M${X(3 + b * 4)} ${y}v18" stroke="#b8c7dd"/>`;
    s += `<g ${show(17 + r * 3)}>${row}</g>`;
    let fill = "";
    for (let b = 0; b < 6; b++) {
      const n = (l1[b] === "1") + (l2[b] === "1");
      if (n)
        fill += `<rect x="${X(3 + b * 4) + 3}" y="${y + 3}" width="30" height="12" rx="2" fill="${n === 2 ? "#93b4ee" : "#c7d8f6"}"/>`;
    }
    s += `<g ${show(46 + r)}>${fill}</g>`;
    s += t(
      X(27) + 8,
      y + 14,
      code,
      `font-size="13" font-weight="700" fill="#1d4ed8" ${show(31 + r * 2)}`,
    );
  });
  // Zone B floor positions.
  s += t(
    68,
    284,
    "Zone B · floor",
    `font-size="14" font-weight="600" fill="#0d9488" ${show(26)}`,
  );
  zoneB.forEach((full, i) => {
    const x = X(3 + i * 5);
    s += `<rect x="${x}" y="${Y(21)}" width="36" height="36" rx="4" fill="#fff" stroke="#5eb5ad" stroke-dasharray="4 3" ${show(26)}/>`;
    if (full)
      s += `<rect x="${x + 4}" y="${Y(21) + 4}" width="28" height="28" rx="3" fill="#99d5cf" ${show(48)}/>`;
    s += t(
      x + 18,
      Y(21) + 23,
      `B-0${i + 1}`,
      `font-size="13" font-weight="600" fill="#0f766e" text-anchor="middle" ${show(37)}`,
    );
  });
  // The new pallet drives from the dock to A-03, bay 6.
  const hx = X(23) + 3,
    hy = Y(14) + 3;
  s += `<g ${custom("stDrive", "0%,49%{opacity:0;transform:translate(90px,64px)}51%{opacity:1;transform:translate(90px,64px)}54%{transform:translate(90px,20px)}57%{transform:translate(0,20px)}59%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}")}><rect x="${hx}" y="${hy}" width="30" height="12" rx="2" fill="#2563eb"/></g>`;
  s += `<rect x="${hx - 7}" y="${hy - 7}" width="44" height="26" rx="6" fill="none" stroke="#2563eb" stroke-width="2.5" ${show(60)}/>`;
  // Legend.
  const legend = [
    ["#fff", "#7c9bd6", "Empty"],
    ["#93b4ee", "#93b4ee", "Stored"],
    ["#2563eb", "#2563eb", "New pallet"],
    ["url(#stHatch)", "#94a3b8", "Unavailable"],
  ];
  let lx = 44;
  legend.forEach(([fill, stroke, label]) => {
    s +=
      `<rect x="${lx}" y="389" width="14" height="14" rx="3" fill="${fill}" stroke="${stroke}"/>` +
      t(lx + 20, 401, label, muted);
    lx += 34 + label.length * 7.4;
  });

  // Panel B: 3D view of the same model (isometric).
  const S = 5.8,
    CX = 601,
    CY = 140;
  const P = ([x, y, z = 0]) =>
    `${(CX + (x - y) * 0.866 * S).toFixed(1)},${(CY + (x + y) * 0.5 * S - z * S).toFixed(1)}`;
  const poly = (pts, fill, stroke, extra = "") =>
    `<polygon points="${pts.map(P).join(" ")}" fill="${fill}" stroke="${stroke}" stroke-linejoin="round" ${extra}/>`;
  const box = (x, y, w, d, z, h, [top, left, right], stroke, extra = "") =>
    `<g ${extra}>${poly(
      [
        [x, y + d, z],
        [x + w, y + d, z],
        [x + w, y + d, z + h],
        [x, y + d, z + h],
      ],
      left,
      stroke,
    )}${poly(
      [
        [x + w, y, z],
        [x + w, y + d, z],
        [x + w, y + d, z + h],
        [x + w, y, z + h],
      ],
      right,
      stroke,
    )}${poly(
      [
        [x, y, z + h],
        [x + w, y, z + h],
        [x + w, y + d, z + h],
        [x, y + d, z + h],
      ],
      top,
      stroke,
    )}</g>`;
  const EMPTY = ["#f8fafc", "#eef2f7", "#e2e8f0"];
  const STORED = ["#c7d8f6", "#93b4ee", "#7aa0e6"];
  const NEW = ["#60a5fa", "#2563eb", "#1d4ed8"];
  const TEAL = ["#b9e4df", "#7fcac2", "#5eb5ad"];
  s += `<rect x="456" y="52" width="360" height="372" rx="14" fill="#f4f7fc" stroke="#d5e0ef"/>`;
  s +=
    t(472, 84, "3D view", `font-size="16" font-weight="700" ${ink}`) +
    t(540, 84, "same model, same places", 'font-size="14" fill="#64748b"');
  let grid3 = "";
  for (let m = 5; m < 40; m += 5) grid3 += `M${P([m, 0])}L${P([m, 26])}`;
  for (let m = 5; m < 26; m += 5) grid3 += `M${P([0, m])}L${P([40, m])}`;
  s += `<g ${show(5)}>${poly(
    [
      [0, 0],
      [40, 0],
      [40, 26],
      [0, 26],
    ],
    "#fff",
    "#475569",
    'stroke-width="2"',
  )}<path d="${grid3}" stroke="#e8eef7"/></g>`;
  s += poly(
    [
      [1.8, 1.6],
      [30.4, 1.6],
      [30.4, 17],
      [1.8, 17],
    ],
    "none",
    "#93b4ee",
    `stroke-dasharray="5 4" ${show(15)}`,
  );
  zoneB.forEach(
    (_, i) =>
      (s += poly(
        [
          [3 + i * 5, 21],
          [7 + i * 5, 21],
          [7 + i * 5, 25],
          [3 + i * 5, 25],
        ],
        "#fff",
        "#5eb5ad",
        `stroke-dasharray="4 3" ${show(26)}`,
      )),
  );
  racks.forEach(([, l1, l2], r) => {
    const y = 4 + r * 5;
    let row = "";
    for (let b = 0; b < 6; b++) {
      const x = 3 + b * 4;
      row += box(x, y, 4, 2, 0, 1.9, EMPTY, "#b8c7dd");
      if (l1[b] === "1")
        row += box(
          x + 0.3,
          y + 0.2,
          3.4,
          1.6,
          0.1,
          1.5,
          STORED,
          "#6f93d8",
          show(47 + r),
        );
      row += box(x, y, 4, 2, 1.9, 1.9, EMPTY, "#b8c7dd");
      if (l2[b] === "1")
        row += box(
          x + 0.3,
          y + 0.2,
          3.4,
          1.6,
          2,
          1.5,
          STORED,
          "#6f93d8",
          show(47 + r),
        );
      if (l2[b] === "H")
        row += `<g ${custom("stDrop", "0%,56%{opacity:0;transform:translateY(-40px)}58%{opacity:1;transform:translateY(-40px)}61%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}")}>${box(x + 0.3, y + 0.2, 3.4, 1.6, 2, 1.5, NEW, "#1e40af")}</g>`;
    }
    s += `<g ${custom(`stGrow${r}`, `0%,${17 + r * 3}%{opacity:0;transform:scaleY(0)}${18 + r * 3}%{opacity:1}${22 + r * 3}%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}`, "grow")}>${row}</g>`;
  });
  zoneB.forEach(
    (full, i) =>
      full &&
      (s += box(
        3.4 + i * 5,
        21.4,
        3.2,
        3.2,
        0,
        1.6,
        TEAL,
        "#4c9f97",
        show(48),
      )),
  );
  s += box(
    30,
    18,
    10,
    8,
    0,
    1.2,
    ["url(#stHatch)", "#cbd5e1", "#b6c2d1"],
    "#94a3b8",
    show(15),
  );
  // Tag for the new pallet.
  const [tx, ty] = P([25, 15, 3.5]).split(",").map(Number);
  s += `<g ${show(61)}><path d="M${tx} ${ty - 2}L${tx + 52} 150H${tx + 60}" fill="none" stroke="#2563eb" stroke-width="1.5"/>${pill(tx + 60, 136, 92, 28, "#2563eb", "#fff", "A-03-12")}</g>`;
  s += t(
    636,
    372,
    "One model: what you draw in 2D",
    `font-size="14" fill="#475569" text-anchor="middle" ${show(18)}`,
  );
  s += t(
    636,
    394,
    "shows up in 3D at the same spot",
    `font-size="14" fill="#475569" text-anchor="middle" ${show(18)}`,
  );

  // Panel C: building, then the spot card, occupancy and what comes next.
  s += `<g ${win(3, 34)}>${card(832, 52, 304, 198)}${t(848, 88, "Building A", `font-size="18" font-weight="700" ${ink}`)}${t(848, 114, "Floor 1 · 40 m × 26 m", 'font-size="14" fill="#334155"')}${pill(848, 130, 84, 26, "#f1f5f9", "#64748b", "Draft")}</g>`;
  s += t(
    848,
    186,
    "36 rack slots · 5 floor spots",
    `font-size="14" fill="#334155" ${win(24, 34)}`,
  );
  s += `<g ${show(36)}>${card(832, 52, 304, 198)}${t(848, 78, "Storage spot", muted)}${qr(848, 90, 92)}`;
  s +=
    t(956, 114, "A-03-12", `font-size="24" font-weight="700" ${ink}`) +
    t(956, 138, "Zone A · Rack A-03", 'font-size="14" fill="#64748b"') +
    t(956, 158, "Bay 6 · Level 2", 'font-size="14" fill="#64748b"');
  s += `<path d="M848 202H1120" stroke="#e2e8f0"/></g>`;
  s += pill(956, 168, 108, 28, "#f1f5f9", "#64748b", "Empty", win(36, 50));
  s += pill(956, 168, 108, 28, "#fef3c7", "#b45309", "Reserved", win(50, 58));
  s += pill(956, 168, 108, 28, "#dcfce7", "#15803d", "Stored", show(59));
  s += t(
    848,
    230,
    "QR label ready to print",
    `font-size="14" font-weight="600" fill="#2563eb" ${win(38, 57)}`,
  );
  s += t(
    848,
    230,
    "Pallet P-24120 · 48 cartons",
    `font-size="14" fill="#0f172a" ${show(59)}`,
  );

  s += `<g ${show(44)}>${card(832, 262, 304, 112)}${t(848, 288, "Zone occupancy", `font-size="15" font-weight="700" ${ink}`)}<circle cx="1081" cy="283" r="4.5" fill="#16a34a"/>${t(1092, 288, "Live", 'font-size="13" font-weight="600" fill="#15803d"')}`;
  s +=
    t(848, 314, "Zone A · racks", 'font-size="14" fill="#334155"') +
    t(848, 348, "Zone B · floor", 'font-size="14" fill="#334155"');
  s += `<rect x="848" y="322" width="272" height="10" rx="5" fill="#e2e8f0"/><rect x="848" y="356" width="272" height="10" rx="5" fill="#e2e8f0"/>`;
  s +=
    t(
      1120,
      348,
      "60%",
      `font-size="15" font-weight="700" fill="#0f766e" text-anchor="end" ${show(48)}`,
    ) + "</g>";
  s += `<circle cx="1081" cy="283" r="4.5" fill="none" stroke="#16a34a" stroke-width="2" ${custom("stPing", "0%,62%{opacity:0;transform:none}63%{opacity:1;transform:none}70%,100%{opacity:0;transform:scale(3)}", "pre ping")}/>`;
  s += t(
    1120,
    314,
    "64%",
    `font-size="15" font-weight="700" fill="#64748b" text-anchor="end" ${win(46, 62)}`,
  );
  s += t(
    1120,
    314,
    "67%",
    `font-size="15" font-weight="700" fill="#2563eb" text-anchor="end" ${show(63)}`,
  );
  s += `<rect x="848" y="322" width="181" height="10" rx="5" fill="#2563eb" ${custom("stOccA", "0%,46%{opacity:0;transform:scaleX(0)}47%{opacity:1;transform:scaleX(0)}50%,62%{transform:scaleX(.958)}66%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}", "bar")}/>`;
  s += `<rect x="848" y="356" width="163" height="10" rx="5" fill="#0d9488" ${custom("stOccB", "0%,46%{opacity:0;transform:scaleX(0)}47%{opacity:1;transform:scaleX(0)}51%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}", "bar")}/>`;

  s += `<g ${show(74)}>${card(832, 386, 304, 38)}${pill(844, 393, 104, 24, "#fef3c7", "#b45309", "Coming next")}${t(960, 410, "Aisle count check", `font-size="14" font-weight="600" fill="#334155"`)}</g>`;

  return {
    slug: "storage",
    title: "Storage layouts",
    subtitle:
      "Draw each floor to scale. Every spot gets a code, a QR label and a live place in 2D and 3D.",
    ariaLabel:
      "Storage layouts: a floor is drawn to scale, Zone A racks and Zone B floor spots appear in a 2D plan and a 3D view, spots get codes and a QR label, a pallet is placed at A-03-12 in both views, and Zone A occupancy rises from 64% to 67%. An aisle count check is marked as coming next.",
    color: "#2563eb",
    icon: "cube",
    height: 560,
    scene: s,
  };
};
build.loop = 14;
export default build;
