// Animated README card for Storage layouts. See kit.mjs for the helpers.
// Story: draw a floor, add zones and racks, codes and QR labels appear,
// a pallet is placed (2D and 3D at once), and zone occupancy updates.
import { palette as c } from "./kit.mjs";

export default function build(k) {
  const { n, mid, end, font, t, show, win, custom, card, pill } = k;
  const muted = font(13, c.muted);
  let s = `<style>.grow{transform-box:fill-box;transform-origin:50% 100%}.ping{transform-box:fill-box;transform-origin:center}</style>
<defs><pattern id="stHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${c.grayBg}"/><path d="M0 0v7" stroke="#cbd5e1" stroke-width="3"/></pattern></defs>`;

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
    s += pill(x, 0, 211, 34, "#eef3fb", c.muted, label);
    s += pill(x, 0, 211, 34, "#dbe7fb", c.blueInk, label, show(a));
    s += pill(x, 0, 211, 34, c.blue, "#fff", label, win(a, b - 2));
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
  s += `<rect x="0" y="52" width="440" height="372" rx="14" fill="${c.panel}" stroke="${c.line}"/>`;
  s +=
    t(16, 84, "2D plan", font(16, c.ink, 700)) +
    t(84, 84, "Building A · Floor 1", font(14, c.muted));
  s += pill(324, 66, 100, 26, c.indigoBg, c.indigoInk, "Warehouse 1");
  // Floor: fill, 5 m grid, outline that draws itself, dimensions.
  let grid = "";
  for (let m = 5; m < 40; m += 5) grid += `M${X(m)} ${Y(0)}V${Y(26)}`;
  for (let m = 5; m < 26; m += 5) grid += `M${X(0)} ${Y(m)}H${X(40)}`;
  s += `<g ${show(5)}><rect x="${X(0)}" y="${Y(0)}" width="360" height="234" fill="#fff"/><path d="${grid}" stroke="#e8eef7"/></g>`;
  s += `<rect x="${X(0)}" y="${Y(0)}" width="360" height="234" fill="none" stroke="${c.slate}" stroke-width="2" stroke-dasharray="1200" ${custom("stFloor", "0%,2%{stroke-dashoffset:1200;opacity:1}12%,93%{stroke-dashoffset:0;opacity:1}97%,100%{stroke-dashoffset:0;opacity:0}")}/>`;
  s += `<g ${show(7)}><path d="M${X(0)} 344v8M${X(0)} 348H${X(40)}M${X(40)} 344v8" stroke="${c.faint}"/>${t(224, 368, "40 m", `${muted} ${mid}`)}<path d="M28 ${Y(0)}h8M32 ${Y(0)}V${Y(26)}M28 ${Y(26)}h8" stroke="${c.faint}"/><text x="22" y="221" transform="rotate(-90 22 221)" ${muted} ${mid}>26 m</text></g>`;
  // Unavailable dock area, and Zone A with three racks of six bays.
  s += `<g ${show(15)}><rect x="${X(30)}" y="${Y(18)}" width="90" height="72" fill="url(#stHatch)" stroke="${c.faint}"/>${t(X(35), Y(22) - 2, "Dock", font(14, c.slate, 600, mid))}${t(X(35), Y(22) + 16, "Unavailable", `${muted} ${mid}`)}`;
  s += `<rect x="60" y="118" width="276" height="140" rx="8" fill="none" stroke="#93b4ee" stroke-dasharray="5 4"/>${t(68, 134, "Zone A · racks", font(14, c.blueInk, 600))}</g>`;
  racks.forEach(([code, l1, l2], r) => {
    const y = Y(4 + r * 5);
    let row = `<rect x="${X(3)}" y="${y}" width="216" height="18" rx="3" fill="#fff" stroke="#7c9bd6"/>`;
    for (let b = 1; b < 6; b++)
      row += `<path d="M${X(3 + b * 4)} ${y}v18" stroke="#b8c7dd"/>`;
    s += `<g ${show(17 + r * 3)}>${row}</g>`;
    let fill = "";
    for (let b = 0; b < 6; b++) {
      const count = (l1[b] === "1") + (l2[b] === "1");
      if (count)
        fill += `<rect x="${X(3 + b * 4) + 3}" y="${y + 3}" width="30" height="12" rx="2" fill="${count === 2 ? "#93b4ee" : "#c7d8f6"}"/>`;
    }
    s += `<g ${show(46 + r)}>${fill}</g>`;
    s += t(
      X(27) + 8,
      y + 14,
      code,
      `${font(13, c.blueInk, 700)} ${show(31 + r * 2)}`,
    );
  });
  // Zone B floor positions: outlines, stored pallets, then codes.
  let spots = t(68, 284, "Zone B · floor", font(14, c.teal, 600));
  let full = "";
  let codes = "";
  zoneB.forEach((stored, i) => {
    const x = X(3 + i * 5);
    spots += `<rect x="${x}" y="${Y(21)}" width="36" height="36" rx="4" fill="#fff" stroke="#5eb5ad" stroke-dasharray="4 3"/>`;
    if (stored)
      full += `<rect x="${x + 4}" y="${Y(21) + 4}" width="28" height="28" rx="3" fill="#99d5cf"/>`;
    codes += t(
      x + 18,
      Y(21) + 23,
      `B-0${i + 1}`,
      font(13, c.tealInk, 600, mid),
    );
  });
  s += `<g ${show(26)}>${spots}</g><g ${show(48)}>${full}</g><g ${show(37)}>${codes}</g>`;
  // The new pallet drives from the dock to A-03, bay 6.
  const hx = X(23) + 3,
    hy = Y(14) + 3;
  s += `<g ${custom("stDrive", "0%,49%{opacity:0;transform:translate(90px,64px)}51%{opacity:1;transform:translate(90px,64px)}54%{transform:translate(90px,20px)}57%{transform:translate(0,20px)}59%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}")}><rect x="${hx}" y="${hy}" width="30" height="12" rx="2" fill="${c.blue}"/></g>`;
  s += `<rect x="${hx - 7}" y="${hy - 7}" width="44" height="26" rx="6" fill="none" stroke="${c.blue}" stroke-width="2.5" ${show(60)}/>`;
  // Legend.
  const legend = [
    ["#fff", "#7c9bd6", "Empty"],
    ["#93b4ee", "#93b4ee", "Stored"],
    [c.blue, c.blue, "New pallet"],
    ["url(#stHatch)", c.faint, "Unavailable"],
  ];
  let lx = 44;
  legend.forEach(([fill, stroke, label]) => {
    s +=
      `<rect x="${n(lx)}" y="389" width="14" height="14" rx="3" fill="${fill}" stroke="${stroke}"/>` +
      t(lx + 20, 401, label, muted);
    lx += 34 + label.length * 7.4;
  });

  // Panel B: 3D view of the same model (isometric).
  const { at, poly, box } = k.iso(5.8, 601, 140);
  const EMPTY = ["#f8fafc", "#eef2f7", c.track];
  const STORED = ["#c7d8f6", "#93b4ee", "#7aa0e6"];
  const NEW = ["#60a5fa", c.blue, c.blueInk];
  const TEAL = ["#b9e4df", "#7fcac2", "#5eb5ad"];
  const rect = (x0, y0, x1, y1) => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  s += `<rect x="456" y="52" width="360" height="372" rx="14" fill="${c.panel}" stroke="${c.line}"/>`;
  s +=
    t(472, 84, "3D view", font(16, c.ink, 700)) +
    t(540, 84, "same model, same places", font(14, c.muted));
  const p = (x, y) => at(x, y).map(n);
  let grid3 = "";
  for (let m = 5; m < 40; m += 5) grid3 += `M${p(m, 0)}L${p(m, 26)}`;
  for (let m = 5; m < 26; m += 5) grid3 += `M${p(0, m)}L${p(40, m)}`;
  s += `<g ${show(5)}>${poly(rect(0, 0, 40, 26), "#fff", c.slate, 'stroke-width="2"')}<path d="${grid3}" stroke="#e8eef7"/></g>`;
  s += poly(
    rect(1.8, 1.6, 30.4, 17),
    "none",
    "#93b4ee",
    `stroke-dasharray="5 4" ${show(15)}`,
  );
  s += `<g ${show(26)}>${zoneB
    .map((_, i) =>
      poly(
        rect(3 + i * 5, 21, 7 + i * 5, 25),
        "#fff",
        "#5eb5ad",
        'stroke-dasharray="4 3"',
      ),
    )
    .join("")}</g>`;
  racks.forEach(([, l1, l2], r) => {
    const y = 4 + r * 5;
    let row = "";
    for (let b = 0; b < 6; b++) {
      const x = 3 + b * 4;
      const pallet = (z, colors, stroke, extra) =>
        box(x + 0.3, y + 0.2, z, 3.4, 1.6, 1.5, colors, stroke, extra);
      row += box(x, y, 0, 4, 2, 1.9, EMPTY, "#b8c7dd");
      if (l1[b] === "1") row += pallet(0.1, STORED, "#6f93d8", show(47 + r));
      row += box(x, y, 1.9, 4, 2, 1.9, EMPTY, "#b8c7dd");
      if (l2[b] === "1") row += pallet(2, STORED, "#6f93d8", show(47 + r));
      if (l2[b] === "H")
        row += pallet(
          2,
          NEW,
          "#1e40af",
          custom(
            "stDrop",
            "0%,56%{opacity:0;transform:translateY(-40px)}58%{opacity:1;transform:translateY(-40px)}61%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}",
          ),
        );
    }
    s += `<g ${custom(`stGrow${r}`, `0%,${17 + r * 3}%{opacity:0;transform:scaleY(0)}${18 + r * 3}%{opacity:1}${22 + r * 3}%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}`, "grow")}>${row}</g>`;
  });
  s += `<g ${show(48)}>${zoneB
    .map((stored, i) =>
      stored ? box(3.4 + i * 5, 21.4, 0, 3.2, 3.2, 1.6, TEAL, "#4c9f97") : "",
    )
    .join("")}</g>`;
  s += box(
    30,
    18,
    0,
    10,
    8,
    1.2,
    ["url(#stHatch)", "#cbd5e1", "#b6c2d1"],
    c.faint,
    show(15),
  );
  // Tag for the new pallet.
  const [tx, ty] = at(25, 15, 3.5).map((v) => Number(n(v)));
  s += `<g ${show(61)}><path d="M${tx} ${n(ty - 2)}L${n(tx + 52)} 150H${n(tx + 60)}" fill="none" stroke="${c.blue}" stroke-width="1.5"/>${pill(tx + 60, 136, 92, 28, c.blue, "#fff", "A-03-12")}</g>`;
  s += `<g ${show(18)}>${t(636, 372, "One model: what you draw in 2D", font(14, c.slate, 400, mid))}${t(636, 394, "shows up in 3D at the same spot", font(14, c.slate, 400, mid))}</g>`;

  // Panel C: building, then the spot card, occupancy and what comes next.
  s += `<g ${win(3, 34)}>${card(832, 52, 304, 198)}${t(848, 88, "Building A", font(18, c.ink, 700))}${t(848, 114, "Floor 1 · 40 m × 26 m", font(14, c.body))}${pill(848, 130, 84, 26, c.grayBg, c.muted, "Draft")}</g>`;
  s += t(
    848,
    186,
    "36 rack slots · 5 floor spots",
    `${font(14, c.body)} ${win(24, 34)}`,
  );
  s += `<g ${show(36)}>${card(832, 52, 304, 198)}${t(848, 78, "Storage spot", muted)}${k.qr(848, 90, 92, "A-03-12")}`;
  s +=
    t(956, 114, "A-03-12", font(24, c.ink, 700)) +
    t(956, 138, "Zone A · Rack A-03", font(14, c.muted)) +
    t(956, 158, "Bay 6 · Level 2", font(14, c.muted));
  s += `<path d="M848 202H1120" stroke="${c.track}"/></g>`;
  s += pill(956, 168, 108, 28, c.grayBg, c.muted, "Empty", win(36, 50));
  s += pill(956, 168, 108, 28, c.amberBg, c.amberInk, "Reserved", win(50, 58));
  s += pill(956, 168, 108, 28, c.greenBg, c.greenInk, "Stored", show(59));
  s += t(
    848,
    230,
    "QR label ready to print",
    `${font(14, c.blue, 600)} ${win(38, 57)}`,
  );
  s += t(
    848,
    230,
    "Pallet P-24120 · 48 cartons",
    `${font(14, c.ink)} ${show(59)}`,
  );

  s += `<g ${show(44)}>${card(832, 262, 304, 112)}${t(848, 288, "Zone occupancy", font(15, c.ink, 700))}<circle cx="1081" cy="283" r="4.5" fill="${c.green}"/>${t(1092, 288, "Live", font(13, c.greenInk, 600))}`;
  s +=
    t(848, 314, "Zone A · racks", font(14, c.body)) +
    t(848, 348, "Zone B · floor", font(14, c.body));
  s += `<rect x="848" y="322" width="272" height="10" rx="5" fill="${c.track}"/><rect x="848" y="356" width="272" height="10" rx="5" fill="${c.track}"/>`;
  s +=
    t(1120, 348, "60%", `${font(15, c.tealInk, 700, end)} ${show(48)}`) +
    "</g>";
  s += `<circle cx="1081" cy="283" r="4.5" fill="none" stroke="${c.green}" stroke-width="2" ${custom("stPing", "0%,62%{opacity:0;transform:none}63%{opacity:1;transform:none}70%,100%{opacity:0;transform:scale(3)}", "pre ping")}/>`;
  s += t(1120, 314, "64%", `${font(15, c.muted, 700, end)} ${win(46, 62)}`);
  s += t(1120, 314, "67%", `${font(15, c.blue, 700, end)} ${show(63)}`);
  s += `<rect x="848" y="322" width="181" height="10" rx="5" fill="${c.blue}" ${custom("stOccA", "0%,46%{opacity:0;transform:scaleX(0)}47%{opacity:1;transform:scaleX(0)}50%,62%{transform:scaleX(.958)}66%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}", "bar")}/>`;
  s += `<rect x="848" y="356" width="163" height="10" rx="5" fill="${c.teal}" ${custom("stOccB", "0%,46%{opacity:0;transform:scaleX(0)}47%{opacity:1;transform:scaleX(0)}51%,93%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}", "bar")}/>`;

  s += `<g ${show(74)}>${card(832, 386, 304, 38)}${k.comingNext(844, 393)}${t(956, 410, "Aisle count check", font(14, c.body, 600))}</g>`;

  return {
    title: "Storage layouts",
    subtitle:
      "Draw each floor to scale. Every spot gets a code, a QR label and a live place in 2D and 3D.",
    color: c.blue,
    icon: "cube",
    height: 560,
    scene: s,
  };
}
