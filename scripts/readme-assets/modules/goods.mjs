// Animated README card for this module. See kit.mjs for the helpers.
// Story: prepare a batch, pack and label a pallet, store it, stack a second
// pallet on top, then open it in 3D. Totals and the audit trail update live.
import { palette as c } from "./kit.mjs";

const muted = `font-size="14" fill="${c.muted}"`;
const small = `font-size="13" fill="${c.body}"`;
const bold = (size, fill = c.ink) =>
  `font-size="${size}" font-weight="700" fill="${fill}"`;
const end = 'text-anchor="end"';

// Isometric projection for the floor scene (x right-back, y left-front, z up).
const S = 66;
const iso = (x, y, z = 0) => [(x - y) * 0.866 * S, ((x + y) * S) / 2 - z * S];
const pts = (list) =>
  list
    .map((p) =>
      iso(...p)
        .map((n) => n.toFixed(1))
        .join(","),
    )
    .join(" ");
const poly = (list, fill, stroke, extra = "") =>
  `<polygon points="${pts(list)}" fill="${fill}" stroke="${stroke}" stroke-linejoin="round" ${extra}/>`;
const block = (x, y, z, w, d, h, [top, left, right], stroke) =>
  poly(
    [
      [x, y, z + h],
      [x + w, y, z + h],
      [x + w, y + d, z + h],
      [x, y + d, z + h],
    ],
    top,
    stroke,
  ) +
  poly(
    [
      [x, y + d, z],
      [x + w, y + d, z],
      [x + w, y + d, z + h],
      [x, y + d, z + h],
    ],
    left,
    stroke,
  ) +
  poly(
    [
      [x + w, y, z],
      [x + w, y + d, z],
      [x + w, y + d, z + h],
      [x + w, y, z + h],
    ],
    right,
    stroke,
  );

const wood = ["#d4a873", "#b88a5a", "#9a7148"];
const kraft = ["#ecd6ae", "#d6b98c", "#c4a171"];
const slate = ["#dfe8f5", "#bccbe2", "#a3b6d3"];
const BASE = 0.14;
const CARTON = 0.39;
const HEIGHT = BASE + 2 * CARTON;

// Eight cartons on a pallet, painted back to front, bottom layer first.
const cartons = (x, y, z, colors, wrap = () => "") => {
  let out = "";
  let i = 0;
  for (let layer = 0; layer < 2; layer++)
    for (const [cx, cy] of [
      [0, 0],
      [0.5, 0],
      [0, 0.5],
      [0.5, 0.5],
    ]) {
      const shape = block(
        x + cx + 0.01,
        y + cy + 0.01,
        z + BASE + layer * CARTON,
        0.48,
        0.48,
        CARTON,
        colors,
        "#a8835a",
      );
      const attr = wrap(i++);
      out += attr ? `<g ${attr}>${shape}</g>` : shape;
    }
  return out;
};
const pallet = (x, y, z, colors, wrap) =>
  block(x, y, z, 1, 1, BASE, wood, "#8a6440") + cartons(x, y, z, colors, wrap);

export default function build(k) {
  const L = k.loop;
  const steps = [
    ["1", "Prepare batch", 2],
    ["2", "Pack and label", 20],
    ["3", "Store", 40],
    ["4", "Stack", 55],
    ["5", "Open in 3D", 70],
  ];
  const STORE = 49;
  const STACK = 66;
  const FIND = 72;

  // Step rail.
  const SW = (1136 - 4 * 16) / 5;
  let s = "";
  steps.forEach(([n, label, at], i) => {
    const x = i * (SW + 16);
    const body = (fill, ink, dot, dotInk) =>
      `<rect x="${x}" y="0" width="${SW}" height="40" rx="20" fill="${fill}"/><circle cx="${x + 22}" cy="20" r="12" fill="${dot}"/>` +
      k.t(x + 22, 25, n, `${bold(14, dotInk)} text-anchor="middle"`) +
      k.t(x + 44, 26, label, `font-size="16" font-weight="600" fill="${ink}"`);
    s += body("#eef3fb", c.muted, "#dbe4f0", c.muted);
    s += `<g ${k.show(at)}>${body(c.teal, "#fff", "#fff", c.teal)}</g>`;
    if (i < 4)
      s += `<path d="M${x + SW + 5} 14l6 6-6 6" fill="none" stroke="${c.faint}" stroke-width="2" stroke-linecap="round"/>`;
  });

  // Left: the batch and its storage units.
  s += k.card(0, 60, 330, 364);
  s +=
    k.t(20, 90, "Product", muted) +
    k.t(310, 90, "SKU RC-200", `${muted} ${end}`);
  s += k.t(20, 114, "Rice crackers 200 g", bold(17));
  s +=
    k.t(20, 148, "Batch", muted) +
    k.t(310, 148, "Batch total", `${muted} ${end}`);
  s +=
    k.t(20, 172, "B-2412-07", `${bold(17)} ${k.show(3)}`) +
    k.t(310, 172, "960 pcs", `${bold(17)} ${end} ${k.show(3)}`);
  s += k.t(
    20,
    202,
    "Pallet · 240 pcs per unit",
    `font-size="14" fill="${c.body}" ${k.show(4)}`,
  );
  s += `<path d="M20 220H310" stroke="${c.line}"/>`;
  s += k.t(20, 246, "Storage units", muted);
  const unitAt = [6, 9, 12, 15];
  s += k.t(
    310,
    246,
    "0 of 4",
    `${bold(14, c.muted)} ${end} ${k.pre(unitAt[0])}`,
  );
  unitAt.forEach((a, i) => {
    const attr = i < 3 ? k.win(a, unitAt[i + 1] - 1) : k.show(a);
    s += k.t(310, 246, `${i + 1} of 4`, `${bold(14, c.teal)} ${end} ${attr}`);
  });
  const units = [
    ["P-0142", "Stored", "#dcfce7", "#15803d", STORE],
    ["P-0143", "Stacked", "#ccfbf1", "#0f766e", STACK],
    ["P-0144"],
    ["P-0145"],
  ];
  units.forEach(([code, state, bg, ink, at], i) => {
    const y = 258 + i * 40;
    let row = `<rect x="12" y="${y}" width="306" height="34" rx="8" fill="#f8fafc" stroke="${c.line}"/>`;
    row +=
      k.qr(22, y + 7, 20) +
      k.t(52, y + 23, code, bold(15)) +
      k.t(136, y + 23, "240 pcs", muted);
    const packed = (extra = "") =>
      k.pill(222, y + 5, 86, 24, "#f1f5f9", c.muted, "Packed", extra);
    row += state
      ? packed(k.pre(at)) +
        k.pill(222, y + 5, 86, 24, bg, ink, state, k.show(at))
      : packed();
    s += `<g ${k.show(unitAt[i])}>${row}</g>`;
  });

  // Middle: the floor in 3D.
  s += `<rect x="346" y="60" width="420" height="364" rx="12" fill="${c.panel}" stroke="${c.line}"/>`;
  s += k.t(362, 88, "Building 1 · Zone A floor", muted);
  s += k.pill(682, 70, 68, 26, "#e0f2fe", c.sky, "3D");
  let floor = "";
  // Labels sit under the front corner, or left of the left corner when a pallet would hide them.
  const slot = (x, y, label, color = c.faint, side = false) => {
    floor += poly(
      [
        [x - 0.05, y - 0.05],
        [x + 1.05, y - 0.05],
        [x + 1.05, y + 1.05],
        [x - 0.05, y + 1.05],
      ],
      "none",
      color,
      'stroke-dasharray="5 4" stroke-width="1.5"',
    );
    const [lx, ly] = side ? iso(x, y + 1) : iso(x + 1, y + 1);
    const at = side
      ? `x="${(lx - 10).toFixed(1)}" y="${(ly + 5).toFixed(1)}" text-anchor="end"`
      : `x="${lx.toFixed(1)}" y="${(ly + 20).toFixed(1)}" text-anchor="middle"`;
    floor += `<text ${at} font-size="13" font-weight="600" fill="${color === c.faint ? c.muted : color}">${label}</text>`;
  };
  slot(0, 0, "A-03-11", c.faint, true);
  slot(1.25, 0, "A-03-12");
  slot(2.5, 0, "A-03-13");
  slot(2.5, 1.9, "Packing area", c.teal);
  floor += pallet(0, 0, 0, slate);

  // P-0142 is packed in the packing area, labelled, then stored at A-03-12.
  const [ax, ay] = iso(2.5, 1.9);
  const [bx, by] = iso(1.25, 0);
  const dx = (ax - bx).toFixed(1);
  const dy = (ay - by).toFixed(1);
  const fade =
    "92%{opacity:1;transform:none}95%,100%{opacity:0;transform:none}";
  const drop = (i) => {
    const a = 22 + i * 1.4;
    return k.custom(
      `gdrop${i}`,
      `0%,${a}%{opacity:0;transform:translateY(-46px)}${a + 2.4}%{opacity:1;transform:none}${fade}`,
    );
  };
  const tag = (code, z, attr) => {
    const [tx, ty] = iso(2.25, 0.55, z + 0.42);
    const x = tx + 10;
    const y = ty - 13;
    return `<g ${attr}><rect x="${x}" y="${y}" width="94" height="26" rx="6" fill="#fff" stroke="${c.teal}" stroke-width="1.5"/>${k.qr(x + 5, y + 4, 18)}${k.t(x + 28, y + 18, code, bold(14))}</g>`;
  };
  const p142 = k.custom(
    "gp142",
    `0%,20%{opacity:0;transform:translate(${dx}px,${dy}px)}22%,40%{opacity:1;transform:translate(${dx}px,${dy}px)}${STORE}%{opacity:1;transform:none}${fade}`,
  );
  floor += `<g ${p142}>${block(1.25, 0, 0, 1, 1, BASE, wood, "#8a6440")}${cartons(1.25, 0, 0, kraft, drop)}${tag("P-0142", 0, k.show(34))}</g>`;

  // P-0143 arrives already labelled and is stacked on P-0142.
  const [sx, sy] = iso(1.25, 0, HEIGHT);
  const ex = (ax - sx).toFixed(1);
  const ey = (ay - sy).toFixed(1);
  const p143 = k.custom(
    "gp143",
    `0%,53%{opacity:0;transform:translate(${ex}px,${ey}px)}55%{opacity:1;transform:translate(${ex}px,${ey}px)}62%{opacity:1;transform:translate(0,-44px)}${STACK}%{opacity:1;transform:none}${fade}`,
  );
  floor += `<g ${p143}>${pallet(1.25, 0, HEIGHT, kraft)}${tag("P-0143", HEIGHT, "")}</g>`;

  // Open P-0143 in 3D: outline and location callout.
  const zt = 2 * HEIGHT;
  floor += poly(
    [
      [1.25, 0, zt],
      [2.25, 0, zt],
      [2.25, 0, HEIGHT],
      [2.25, 1, HEIGHT],
      [1.25, 1, HEIGHT],
      [1.25, 1, zt],
    ],
    "none",
    c.teal,
    `stroke-width="3" ${k.show(FIND)}`,
  );
  const OX = 470;
  const OY = 196;
  s += `<g transform="translate(${OX} ${OY})">${floor}</g>`;
  const [px, py] = iso(1.75, 0.5, zt);
  s += `<g ${k.show(FIND)}><path d="M${OX + px} ${OY + py}L608 150" stroke="${c.teal}" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="${OX + px}" cy="${OY + py}" r="4" fill="${c.teal}"/>`;
  s += `<rect x="608" y="104" width="146" height="76" rx="10" fill="#fff" stroke="${c.teal}" stroke-width="1.5"/>`;
  s +=
    k.t(622, 128, "P-0143", bold(16)) +
    k.t(622, 149, "A-03-12 · level 2", small) +
    k.t(622, 168, "on top of P-0142", `font-size="13" fill="${c.muted}"`) +
    "</g>";

  // Right: catalogue, audit trail and dashboard.
  const R = 782;
  s += k.card(R, 60, 354, 104);
  s += k.t(R + 16, 86, "Catalogue", muted);
  s += `<rect x="${R + 186}" y="70" width="152" height="26" rx="13" fill="#f8fafc" stroke="${c.line}"/><circle cx="${R + 203}" cy="82" r="5" fill="none" stroke="${c.faint}" stroke-width="1.6"/><path d="M${R + 207} 86l4 4" stroke="${c.faint}" stroke-width="1.6" stroke-linecap="round"/>`;
  s += k.t(R + 218, 88, "rice crackers", small);
  s +=
    k.t(R + 16, 124, "Rice crackers 200 g", bold(16)) +
    k.t(
      R + 16,
      146,
      "SKU RC-200 · 1 batch",
      `font-size="13" fill="${c.muted}"`,
    );
  s += k.t(R + 338, 124, "0 pcs", `${bold(22)} ${end} ${k.pre(unitAt[0])}`);
  unitAt.forEach((a, i) => {
    const attr = i < 3 ? k.win(a, unitAt[i + 1] - 1) : k.show(a);
    s += k.t(
      R + 338,
      124,
      `${(i + 1) * 240} pcs`,
      `${bold(22, c.teal)} ${end} ${attr}`,
    );
  });
  const RETRY = 25;
  s += k.t(
    R + 338,
    146,
    "In storage units",
    `font-size="13" fill="${c.muted}" ${end} ${k.custom("ghide", `0%,${RETRY - 1}%{opacity:1}${RETRY + 1}%,${RETRY + 9}%{opacity:0}${RETRY + 11}%,100%{opacity:1}`)}`,
  );
  s += k.pill(
    R + 196,
    132,
    142,
    22,
    "#fef3c7",
    "#b45309",
    "Retry · still 960",
    k.win(RETRY, RETRY + 9),
  );

  s += k.card(R, 176, 354, 124) + k.t(R + 16, 200, "Audit trail", muted);
  const check = (x, y, fill) =>
    `<circle cx="${x}" cy="${y}" r="8" fill="${fill}"/><path d="M${x - 3.5} ${y}l2.5 2.6 4.5-5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  const retryIcon = (x, y) =>
    `<circle cx="${x}" cy="${y}" r="8" fill="${c.amber}"/><path d="M${x - 3.5} ${y - 2}h7M${x - 3.5} ${y + 2}h7" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`;
  [
    [17, check, c.green, "Batch B-2412-07 saved · 4 units"],
    [RETRY, retryIcon, null, "Same save retried · totals unchanged"],
    [STORE, check, c.green, "P-0142 stored at A-03-12"],
    [STACK, check, c.green, "P-0143 stacked on P-0142"],
  ].forEach(([at, icon, fill, label], i) => {
    const y = 224 + i * 21;
    s += `<g ${k.show(at)}>${icon(R + 24, y - 5, fill)}${k.t(R + 40, y, label, small)}</g>`;
  });

  s +=
    k.card(R, 312, 354, 112) + k.t(R + 16, 336, "Inventory dashboard", muted);
  s += k.t(R + 16, 360, "Pallets stored", `font-size="13" fill="${c.muted}"`);
  s +=
    k.t(R + 16, 386, "0", `${bold(22)} ${k.pre(STORE)}`) +
    k.t(R + 16, 386, "1", `${bold(22, c.teal)} ${k.win(STORE, STACK - 1)}`) +
    k.t(R + 16, 386, "2", `${bold(22, c.teal)} ${k.show(STACK)}`);
  s += k.t(
    R + 150,
    360,
    "Zone A space used",
    `font-size="13" fill="${c.muted}"`,
  );
  s +=
    k.t(R + 150, 386, "58%", `${bold(22)} ${k.pre(STORE)}`) +
    k.t(R + 150, 386, "61%", `${bold(22, c.teal)} ${k.win(STORE, STACK - 1)}`) +
    k.t(R + 150, 386, "64%", `${bold(22, c.teal)} ${k.show(STACK)}`);
  s += `<rect x="${R + 210}" y="377" width="128" height="9" rx="4.5" fill="#e2e8f0"/>`;
  s += `<rect x="${R + 210}" y="377" width="82" height="9" rx="4.5" fill="${c.teal}" ${k.custom("gbar", `0%,${STORE - 1}%{transform:scaleX(.906)}${STORE + 2}%,${STACK - 1}%{transform:scaleX(.953)}${STACK + 2}%,100%{transform:none}`, "bar")}/>`;
  s += `<g ${k.show(78)}><rect x="${R + 16}" y="397" width="104" height="22" rx="11" fill="#fffbeb" stroke="${c.amber}" stroke-dasharray="4 3"/>${k.t(R + 68, 412, "Coming next", `${bold(13, "#b45309")} text-anchor="middle"`)}${k.t(R + 130, 413, "Low-stock alerts to purchasing", small)}</g>`;

  return {
    slug: "goods",
    title: "Finished goods",
    subtitle:
      "Batches become labelled pallets with exact places. Every count stays right, even on a retry.",
    ariaLabel:
      "Finished goods: a batch of 960 rice crackers is split into four pallets, one is packed, labelled and stored at A-03-12, a second is stacked on top and opened in 3D, while the catalogue total, audit trail and dashboard update live",
    color: c.teal,
    icon: "box",
    height: 560,
    loop: L,
    scene: s,
  };
}
build.loop = 14;
