// Animated README card for Finished goods. See kit.mjs for the helpers.
// Story: prepare a batch, pack and label a pallet, store it, stack a second
// pallet on top, then open it in 3D. Totals and the audit trail update live.
import { palette as c } from "./kit.mjs";

const wood = ["#d4a873", "#b88a5a", "#9a7148"];
const kraft = ["#ecd6ae", "#d6b98c", "#c4a171"];
const slate = ["#dfe8f5", "#bccbe2", "#a3b6d3"];
const BASE = 0.14;
const CARTON = 0.39;
const HEIGHT = BASE + 2 * CARTON;
// The floor scene's origin inside the card.
const OX = 470;
const OY = 196;

export default function build(k) {
  const { n, mid, end, font, t, show, pre, win, custom, card, pill, qr } = k;
  const muted = font(14, c.muted);
  const small = font(13, c.body);
  const note = font(13, c.muted);
  const bold = (size, fill = c.ink) => font(size, fill, 700);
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
  steps.forEach(([num, label, at], i) => {
    const x = i * (SW + 16);
    const body = (fill, ink, dot, dotInk) =>
      `<rect x="${n(x)}" y="0" width="${n(SW)}" height="40" rx="20" fill="${fill}"/><circle cx="${n(x + 22)}" cy="20" r="12" fill="${dot}"/>` +
      t(x + 22, 25, num, `${bold(14, dotInk)} ${mid}`) +
      t(x + 44, 26, label, font(16, ink, 600));
    s += body("#eef3fb", c.muted, "#dbe4f0", c.muted);
    s += `<g ${show(at)}>${body(c.teal, "#fff", "#fff", c.teal)}</g>`;
    if (i < 4)
      s += `<path d="M${n(x + SW + 5)} 14l6 6-6 6" fill="none" stroke="${c.faint}" stroke-width="2" stroke-linecap="round"/>`;
  });

  // Left: the batch and its storage units.
  s += card(0, 60, 330, 364);
  s +=
    t(20, 90, "Product", muted) + t(310, 90, "SKU RC-200", `${muted} ${end}`);
  s += t(20, 114, "Rice crackers 200 g", bold(17));
  s +=
    t(20, 148, "Batch", muted) + t(310, 148, "Batch total", `${muted} ${end}`);
  s += `<g ${show(3)}>${t(20, 172, "B-2412-07", bold(17))}${t(310, 172, "960 pcs", `${bold(17)} ${end}`)}</g>`;
  s += t(
    20,
    202,
    "Pallet · 240 pcs per unit",
    `${font(14, c.body)} ${show(4)}`,
  );
  s += `<path d="M20 220H310" stroke="${c.line}"/>`;
  s += t(20, 246, "Storage units", muted);
  const unitAt = [6, 9, 12, 15];
  // A value that steps from 0 to 4 units, one unit at a time.
  const counter = (x, y, size, zeroFill, label) =>
    t(x, y, label(0), `${bold(size, zeroFill)} ${end} ${pre(unitAt[0])}`) +
    unitAt
      .map((a, i) =>
        t(
          x,
          y,
          label(i + 1),
          `${bold(size, c.teal)} ${end} ${i < 3 ? win(a, unitAt[i + 1] - 1) : show(a)}`,
        ),
      )
      .join("");
  s += counter(310, 246, 14, c.muted, (i) => `${i} of 4`);
  const units = [
    ["P-0142", "Stored", c.greenBg, c.greenInk, STORE],
    ["P-0143", "Stacked", "#ccfbf1", c.tealInk, STACK],
    ["P-0144"],
    ["P-0145"],
  ];
  units.forEach(([code, state, bg, ink, at], i) => {
    const y = 258 + i * 40;
    let row = `<rect x="12" y="${y}" width="306" height="34" rx="8" fill="#f8fafc" stroke="${c.line}"/>`;
    row +=
      qr(22, y + 7, 20, code) +
      t(52, y + 23, code, bold(15)) +
      t(136, y + 23, "240 pcs", muted);
    const packed = (extra = "") =>
      pill(222, y + 5, 86, 24, c.grayBg, c.muted, "Packed", extra);
    row += state
      ? packed(pre(at)) + pill(222, y + 5, 86, 24, bg, ink, state, show(at))
      : packed();
    s += `<g ${show(unitAt[i])}>${row}</g>`;
  });

  // Middle: the floor in 3D.
  const { at, poly, box } = k.iso(66, OX, OY);
  const pallet = (x, y, z, colors, wrap = () => "") => {
    // Eight cartons on a pallet, painted back to front, bottom layer first.
    let out = box(x, y, z, 1, 1, BASE, wood, "#8a6440");
    let i = 0;
    for (let layer = 0; layer < 2; layer++)
      for (const [cx, cy] of [
        [0, 0],
        [0.5, 0],
        [0, 0.5],
        [0.5, 0.5],
      ])
        out += box(
          x + cx + 0.01,
          y + cy + 0.01,
          z + BASE + layer * CARTON,
          0.48,
          0.48,
          CARTON,
          colors,
          "#a8835a",
          wrap(i++),
        );
    return out;
  };
  s += `<rect x="346" y="60" width="420" height="364" rx="12" fill="${c.panel}" stroke="${c.line}"/>`;
  s += t(362, 88, "Building 1 · Zone A floor", muted);
  s += pill(682, 70, 68, 26, c.skyBg, c.sky, "3D");
  // Labels sit under the front corner, or left of the left corner when a
  // pallet or the panel edge would hide them.
  const slot = (x, y, label, color = c.faint, left = false) => {
    s += poly(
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
    const ink = color === c.faint ? c.muted : color;
    const [lx, ly] = left ? at(x, y + 1) : at(x + 1, y + 1);
    s += left
      ? t(lx - 10, ly + 5, label, font(13, ink, 600, end))
      : t(lx, ly + 20, label, font(13, ink, 600, mid));
  };
  slot(0, 0, "A-03-11", c.faint, true);
  slot(1.25, 0, "A-03-12");
  slot(2.5, 0, "A-03-13");
  slot(2.5, 1.9, "Packing area", c.teal, true);
  s += pallet(0, 0, 0, slate);

  // P-0142 is packed in the packing area, labelled, then stored at A-03-12.
  const [ax, ay] = at(2.5, 1.9);
  const [bx, by] = at(1.25, 0);
  const fade =
    "92%{opacity:1;transform:none}95%,100%{opacity:0;transform:none}";
  const drop = (i) => {
    const a = 22 + i * 1.4;
    return custom(
      `gdrop${i}`,
      `0%,${n(a)}%{opacity:0;transform:translateY(-46px)}${n(a + 2.4)}%{opacity:1;transform:none}${fade}`,
    );
  };
  const tag = (code, z, attr = "") => {
    const [tx, ty] = at(2.25, 0.55, z + 0.42);
    const x = tx + 10;
    const y = ty - 13;
    const body = `<rect x="${n(x)}" y="${n(y)}" width="94" height="26" rx="6" fill="#fff" stroke="${c.teal}" stroke-width="1.5"/>${qr(x + 5, y + 4, 18, code)}${t(x + 28, y + 18, code, bold(14))}`;
    return attr ? `<g ${attr}>${body}</g>` : body;
  };
  const p142 = custom(
    "gp142",
    `0%,20%{opacity:0;transform:translate(${n(ax - bx)}px,${n(ay - by)}px)}22%,40%{opacity:1;transform:translate(${n(ax - bx)}px,${n(ay - by)}px)}${STORE}%{opacity:1;transform:none}${fade}`,
  );
  s += `<g ${p142}>${pallet(1.25, 0, 0, kraft, drop)}${tag("P-0142", 0, show(34))}</g>`;

  // P-0143 arrives already labelled and is stacked on P-0142.
  const [sx, sy] = at(1.25, 0, HEIGHT);
  const p143 = custom(
    "gp143",
    `0%,53%{opacity:0;transform:translate(${n(ax - sx)}px,${n(ay - sy)}px)}55%{opacity:1;transform:translate(${n(ax - sx)}px,${n(ay - sy)}px)}62%{opacity:1;transform:translate(0,-44px)}${STACK}%{opacity:1;transform:none}${fade}`,
  );
  s += `<g ${p143}>${pallet(1.25, 0, HEIGHT, kraft)}${tag("P-0143", HEIGHT)}</g>`;

  // Open P-0143 in 3D: outline and location callout.
  const zt = 2 * HEIGHT;
  s += `<g ${show(FIND)}>`;
  s += poly(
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
    'stroke-width="3"',
  );
  const [px, py] = at(1.75, 0.5, zt).map(n);
  s += `<path d="M${px} ${py}L608 150" stroke="${c.teal}" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="${px}" cy="${py}" r="4" fill="${c.teal}"/>`;
  s += `<rect x="608" y="104" width="146" height="76" rx="10" fill="#fff" stroke="${c.teal}" stroke-width="1.5"/>`;
  s +=
    t(622, 128, "P-0143", bold(16)) +
    t(622, 149, "A-03-12 · level 2", small) +
    t(622, 168, "on top of P-0142", note) +
    "</g>";

  // Right: catalogue, audit trail and dashboard.
  const R = 782;
  s += card(R, 60, 354, 104);
  s += t(R + 16, 86, "Catalogue", muted);
  s += `<rect x="${R + 186}" y="70" width="152" height="26" rx="13" fill="#f8fafc" stroke="${c.line}"/><circle cx="${R + 203}" cy="82" r="5" fill="none" stroke="${c.faint}" stroke-width="1.6"/><path d="M${R + 207} 86l4 4" stroke="${c.faint}" stroke-width="1.6" stroke-linecap="round"/>`;
  s += t(R + 218, 88, "rice crackers", small);
  s +=
    t(R + 16, 124, "Rice crackers 200 g", bold(16)) +
    t(R + 16, 146, "SKU RC-200 · 1 batch", note);
  s += counter(R + 338, 124, 22, c.ink, (i) => `${i * 240} pcs`);
  const RETRY = 25;
  s += t(
    R + 338,
    146,
    "In storage units",
    `${note} ${end} ${custom("ghide", `0%,${RETRY - 1}%{opacity:1}${RETRY + 1}%,${RETRY + 9}%{opacity:0}${RETRY + 11}%,100%{opacity:1}`)}`,
  );
  s += pill(
    R + 196,
    132,
    142,
    22,
    c.amberBg,
    c.amberInk,
    "Retry · still 960",
    win(RETRY, RETRY + 9),
  );

  s += card(R, 176, 354, 124) + t(R + 16, 200, "Audit trail", muted);
  const retryIcon = (x, y) =>
    `<circle cx="${x}" cy="${y}" r="8" fill="${c.amber}"/><path d="M${x - 3.5} ${y - 2}h7M${x - 3.5} ${y + 2}h7" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`;
  const done = (x, y) => k.done(x, y, 8, c.green);
  [
    [17, done, "Batch B-2412-07 saved · 4 units"],
    [RETRY, retryIcon, "Same save retried · totals unchanged"],
    [STORE, done, "P-0142 stored at A-03-12"],
    [STACK, done, "P-0143 stacked on P-0142"],
  ].forEach(([when, icon, label], i) => {
    const y = 224 + i * 21;
    s += `<g ${show(when)}>${icon(R + 24, y - 5)}${t(R + 40, y, label, small)}</g>`;
  });

  s += card(R, 312, 354, 112) + t(R + 16, 336, "Inventory dashboard", muted);
  s += t(R + 16, 360, "Pallets stored", note);
  s +=
    t(R + 16, 386, "0", `${bold(22)} ${pre(STORE)}`) +
    t(R + 16, 386, "1", `${bold(22, c.teal)} ${win(STORE, STACK - 1)}`) +
    t(R + 16, 386, "2", `${bold(22, c.teal)} ${show(STACK)}`);
  s += t(R + 150, 360, "Zone A space used", note);
  s +=
    t(R + 150, 386, "58%", `${bold(22)} ${pre(STORE)}`) +
    t(R + 150, 386, "61%", `${bold(22, c.teal)} ${win(STORE, STACK - 1)}`) +
    t(R + 150, 386, "64%", `${bold(22, c.teal)} ${show(STACK)}`);
  s += `<rect x="${R + 210}" y="377" width="128" height="9" rx="4.5" fill="${c.track}"/>`;
  s += `<rect x="${R + 210}" y="377" width="82" height="9" rx="4.5" fill="${c.teal}" ${custom("gbar", `0%,${STORE - 1}%{transform:scaleX(.906)}${STORE + 2}%,${STACK - 1}%{transform:scaleX(.953)}${STACK + 2}%,100%{transform:none}`, "bar")}/>`;
  s += `<g ${show(78)}>${k.comingNext(R + 16, 396)}${t(R + 128, 413, "Low-stock alerts to purchasing", small)}</g>`;

  return {
    title: "Finished goods",
    subtitle:
      "Batches become labelled pallets with exact places. Every count stays right, even on a retry.",
    color: c.teal,
    icon: "box",
    height: 560,
    scene: s,
  };
}
