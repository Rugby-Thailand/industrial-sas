// Animated README card for Purchasing: request -> approval route -> order
// emailed to the supplier -> partial and full receiving. See kit.mjs.
import { palette as c } from "./kit.mjs";

const PANEL_W = 272;
const PANEL_GAP = 16;
const TOP = 56; // panels start below the stepper
const PANEL_H = 348;
const IN = 18; // inner padding
const IW = PANEL_W - 2 * IN; // 236

const fill = {
  grayBg: "#f1f5f9",
  indigoBg: "#e0e7ff",
  indigoInk: "#4338ca",
  greenBg: "#dcfce7",
  greenInk: "#15803d",
  amberBg: "#fef3c7",
  amberInk: "#b45309",
  track: "#e2e8f0",
  lineChat: "#eef5f0",
};

const font = (size, color, weight = 400, extra = "") =>
  `font-size="${size}" fill="${color}"${weight === 400 ? "" : ` font-weight="${weight}"`}${extra ? ` ${extra}` : ""}`;

const build = (k) => {
  const { t, pill, card, show, pre, win, custom } = k;
  const caption = font(13, c.muted, 700, 'letter-spacing="1"');
  const end = 'text-anchor="end"';
  const x0 = (i) => i * (PANEL_W + PANEL_GAP);
  const L = (i) => x0(i) + IN; // left edge of panel content
  const R = (i) => x0(i) + IN + IW; // right edge of panel content
  const y = (dy) => TOP + dy;
  const hr = (i, dy) =>
    `<rect x="${L(i)}" y="${y(dy)}" width="${IW}" height="1" fill="${c.line}"/>`;
  const comingNext = (x, yy, extra = "") =>
    `<g ${extra}><rect x="${x}" y="${yy}" width="100" height="22" rx="11" fill="#fff" stroke="${c.indigo}" stroke-dasharray="4 3"/>${t(x + 50, yy + 16, "Coming next", `${font(13, c.indigo, 700)} text-anchor="middle"`)}</g>`;
  const check = (cx, cy, color = "#fff") =>
    `<path d="M${cx - 5} ${cy}l3.5 3.5 6-7" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  const envelope = (x, yy, color) =>
    `<rect x="${x}" y="${yy}" width="22" height="16" rx="3" fill="#fff" stroke="${color}" stroke-width="1.8"/><path d="M${x + 2} ${yy + 3}l9 6.5 9-6.5" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>`;

  let s = "";

  // Stepper: track, animated progress, label masks, circles, labels.
  const steps = [
    ["Request", 62, 11],
    ["Approve", 66, 31],
    ["Order and email", 126, 52],
    ["Receive", 62, 75],
  ];
  const trackW = x0(3);
  s += `<rect x="16" y="14" width="${trackW}" height="4" rx="2" fill="${fill.track}"/>`;
  s += `<rect x="16" y="14" width="${trackW}" height="4" rx="2" fill="${c.indigo}" ${custom(
    "pProg",
    "0%,11%{opacity:1;transform:scaleX(0)}31%{transform:scaleX(.3333)}52%{transform:scaleX(.6667)}75%,92%{opacity:1;transform:none}95%,100%{opacity:0;transform:scaleX(0)}",
    "bar",
  )}/>`;
  steps.forEach(([label, w, at], i) => {
    const cx = x0(i) + 16;
    s += `<rect x="${cx + 14}" y="0" width="${w + 22}" height="32" fill="#fff"/>`;
    s += `<circle cx="${cx}" cy="16" r="14" fill="${fill.track}"/>${t(cx, 21, String(i + 1), `${font(14, c.muted, 700)} text-anchor="middle"`)}`;
    s += `<g ${show(at)}><circle cx="${cx}" cy="16" r="14" fill="${c.indigo}"/>${check(cx, 16)}</g>`;
    s += t(cx + 24, 22, label, font(16, c.ink, 600));
  });

  // Panel frames, plus an indigo highlight on the active step.
  const active = [
    [0, 11],
    [13, 31],
    [35, 52],
    [55, 76],
  ];
  for (let i = 0; i < 4; i++) {
    s += card(x0(i), TOP, PANEL_W, PANEL_H);
    s += `<rect x="${x0(i)}" y="${TOP}" width="${PANEL_W}" height="${PANEL_H}" rx="12" fill="none" stroke="${c.indigo}" stroke-width="2" ${win(...active[i])}/>`;
  }

  // 1. Purchase request
  {
    const i = 0;
    s += t(L(i), y(30), "PURCHASE REQUEST", caption);
    s += t(L(i), y(60), "PR-0311", font(22, c.indigo, 700));
    s += t(L(i), y(86), "Safety gear for Line 2", font(15, c.ink, 600));
    s += hr(i, 104);
    s += `<g ${show(2)}>${t(L(i), y(132), "Safety gloves", font(15, c.ink))}${t(R(i), y(132), "฿6,000", `${font(15, c.ink, 600)} ${end}`)}${t(L(i), y(152), "200 pairs × ฿30", font(13, c.muted))}</g>`;
    s += `<g ${show(5)}>${t(L(i), y(186), "Ear plugs", font(15, c.ink))}${t(R(i), y(186), "฿2,400", `${font(15, c.ink, 600)} ${end}`)}${t(L(i), y(206), "400 pairs × ฿6", font(13, c.muted))}</g>`;
    s += hr(i, 226);
    s += `<g ${show(8)}>${t(L(i), y(254), "Estimated total", font(14, c.muted))}${t(R(i), y(254), "฿8,400", `${font(18, c.ink, 700)} ${end}`)}${t(L(i), y(278), "Deliver to Main warehouse", font(13, c.muted))}</g>`;
    s += pill(L(i), y(296), IW, 34, fill.grayBg, c.muted, "Draft", pre(9));
    s += pill(
      L(i),
      y(296),
      IW,
      34,
      fill.amberBg,
      fill.amberInk,
      "Awaiting approval",
      win(10, 30),
    );
    s += pill(
      L(i),
      y(296),
      IW,
      34,
      fill.indigoBg,
      fill.indigoInk,
      "✓ Approved",
      show(31),
    );
  }

  // 2. Approval route, with a LINE decision (not shipped yet)
  {
    const i = 1;
    s += t(L(i), y(30), "APPROVAL ROUTE", caption);
    s += `<g ${show(13)}><rect x="${L(i)}" y="${y(44)}" width="${IW}" height="80" rx="10" fill="${c.panel}"/>`;
    s += t(
      L(i) + 12,
      y(68),
      "Rule: Safety under ฿20,000",
      font(14, c.ink, 600),
    );
    s += t(L(i) + 12, y(90), "Approver: Somchai K.", font(14, c.body));
    s +=
      t(L(i) + 12, y(112), "Else the policy owner decides", font(13, c.muted)) +
      "</g>";

    const top = y(138);
    s += `<g ${show(17)}><rect x="${L(i)}" y="${top}" width="${IW}" height="196" rx="12" fill="${fill.lineChat}"/>`;
    s += `<path d="M${L(i)} ${top + 12}a12 12 0 0 1 12-12h${IW - 24}a12 12 0 0 1 12 12v22H${L(i)}z" fill="${c.lineGreen}"/>`;
    s += t(L(i) + 12, top + 22, "Staff LINE", font(14, "#fff", 700));
    s += comingNext(R(i) - 106, top + 6);
    s += `<rect x="${L(i) + 12}" y="${top + 46}" width="${IW - 24}" height="54" rx="12" fill="#fff"/>`;
    s += t(L(i) + 24, top + 68, "PR-0311 · ฿8,400", font(14, c.ink, 600));
    s += t(L(i) + 24, top + 88, "Safety gear for Line 2", font(13, c.muted));
    const by = top + 112;
    s += `<rect x="${L(i) + 8}" y="${by - 4}" width="110" height="44" rx="12" fill="none" stroke="${c.lineGreen}" stroke-width="2" ${win(25, 28)}/>`;
    s += `<rect x="${L(i) + 12}" y="${by}" width="102" height="36" rx="10" fill="${c.lineGreen}" ${custom("pTap", "0%,26%{opacity:1}27%{opacity:.55}29%,100%{opacity:1}")}/>`;
    s += t(
      L(i) + 63,
      by + 23,
      "Approve",
      `${font(14, "#fff", 600)} text-anchor="middle"`,
    );
    s += `<rect x="${L(i) + 122}" y="${by}" width="102" height="36" rx="10" fill="#fff" stroke="${c.line}"/>`;
    s += t(
      L(i) + 173,
      by + 23,
      "Return",
      `${font(14, c.body, 600)} text-anchor="middle"`,
    );
    s += t(
      L(i) + 12,
      top + 178,
      "✓ Approved via LINE",
      `${font(14, fill.greenInk, 600)} ${show(29)}`,
    );
    s += "</g>";
  }

  // 3. Purchase order, emailed to the supplier's verified address
  {
    const i = 2;
    s += t(L(i), y(30), "PURCHASE ORDER", caption);
    s += `<g ${show(35)}>`;
    s +=
      t(L(i), y(60), "PO-2291", font(22, c.indigo, 700)) +
      t(R(i), y(60), "Revision 1", `${font(13, c.muted)} ${end}`);
    s += t(L(i), y(86), "Kanok Safety Supply", font(15, c.ink, 600));
    s += t(
      L(i),
      y(110),
      "✓ Within the approved ฿8,400",
      font(13, fill.greenInk, 600),
    );
    s += t(L(i), y(130), "Over it needs re-approval", font(13, c.muted));
    s += hr(i, 146) + "</g>";
    const row = (dy, label, at) =>
      `<g ${show(at)}><circle cx="${L(i) + 8}" cy="${y(dy) - 5}" r="8" fill="${c.indigo}"/>${check(L(i) + 8, y(dy) - 5)}${t(L(i) + 24, y(dy), label, font(14, c.ink))}</g>`;
    s += row(172, "Authorized", 38);
    s += row(200, "Queued to email", 43);
    s += row(228, "Accepted by email provider", 51);
    s += `<g ${show(44)}><rect x="${L(i)}" y="${y(242)}" width="${IW}" height="48" rx="10" fill="${c.panel}"/>`;
    s += envelope(L(i) + 12, y(258), c.indigo);
    s += t(L(i) + 44, y(262), "orders@kanok.example", font(14, c.ink));
    s +=
      t(L(i) + 44, y(281), "✓ Verified email", font(13, fill.greenInk, 600)) +
      "</g>";
    // The order flies from the queue row into the recipient box.
    s += `<g transform="translate(${L(i) + 12} ${y(258)})"><g ${custom(
      "pMail",
      "0%,45%{opacity:0;transform:translate(190px,-76px)}46%{opacity:1;transform:translate(190px,-76px)}50%{opacity:1;transform:none}52%,100%{opacity:0;transform:none}",
      "pre",
    )}>${envelope(0, 0, c.indigo).replace(/fill="#fff"/, `fill="${fill.indigoBg}"`)}</g></g>`;
    s += pill(
      L(i),
      y(298),
      IW,
      34,
      fill.grayBg,
      c.muted,
      "Not sent",
      win(35, 50),
    );
    s += pill(
      L(i),
      y(298),
      IW,
      34,
      fill.indigoBg,
      fill.indigoInk,
      "✓ Issued to supplier",
      show(52),
    );
  }

  // 4. Receiving into the destination warehouse
  {
    const i = 3;
    s += t(L(i), y(30), "RECEIVING", caption);
    s += `<g ${show(55)}>`;
    s += t(L(i), y(60), "Main warehouse", font(20, c.ink, 700));
    s += t(L(i), y(82), "Deliveries against PO-2291", font(13, c.muted));
    const bar = (dy, label, states, anim) => {
      let out = t(L(i), y(dy), label, font(15, c.ink));
      for (const [text, color, timing] of states)
        out += t(R(i), y(dy), text, `${font(14, color, 700)} ${end} ${timing}`);
      out += `<rect x="${L(i)}" y="${y(dy + 10)}" width="${IW}" height="10" rx="5" fill="${fill.track}"/>`;
      out += `<rect x="${L(i)}" y="${y(dy + 10)}" width="${IW}" height="10" rx="5" fill="${c.green}" ${custom(...anim, "bar")}/>`;
      return out;
    };
    s += bar(
      116,
      "Safety gloves",
      [
        ["0 / 200", c.muted, pre(59)],
        ["120 / 200", fill.amberInk, win(60, 72)],
        ["200 / 200", fill.greenInk, show(74)],
      ],
      [
        "pGloves",
        "0%,59%{transform:scaleX(0)}64%,72%{transform:scaleX(.6)}77%,100%{transform:none}",
      ],
    );
    s += bar(
      164,
      "Ear plugs",
      [
        ["0 / 400", c.muted, pre(59)],
        ["400 / 400", fill.greenInk, show(60)],
      ],
      ["pPlugs", "0%,59%{transform:scaleX(0)}64%,100%{transform:none}"],
    );
    s += "</g>";
    s += t(
      L(i),
      y(208),
      "DN-5521 · 120 gloves, 400 plugs",
      `${font(13, c.body)} ${show(60)}`,
    );
    s += t(
      L(i),
      y(228),
      "DN-5540 · 80 gloves",
      `${font(13, c.body)} ${show(73)}`,
    );
    s += pill(
      L(i),
      y(240),
      IW,
      34,
      fill.grayBg,
      c.muted,
      "Awaiting receipt",
      win(55, 59),
    );
    s += pill(
      L(i),
      y(240),
      IW,
      34,
      fill.amberBg,
      fill.amberInk,
      "Partly received",
      win(60, 72),
    );
    s += pill(
      L(i),
      y(240),
      IW,
      34,
      fill.greenBg,
      fill.greenInk,
      "✓ Received",
      show(74),
    );
    s += `<g ${show(78)}><rect x="${L(i)}" y="${y(284)}" width="${IW}" height="58" rx="10" fill="#fff" stroke="${c.indigo}" stroke-dasharray="4 3"/>`;
    s += comingNext(L(i) + 8, y(292)).replace('stroke-dasharray="4 3"', "");
    s +=
      t(
        L(i) + 10,
        y(333),
        "Receipts update warehouse stock",
        font(13, c.body),
      ) + "</g>";
  }

  return {
    slug: "purchasing",
    title: "Purchasing",
    subtitle:
      "Request, route for approval, email the order and receive it, with every decision on record.",
    ariaLabel:
      "Purchasing: purchase request PR-0311 for ฿8,400 goes to an approver by rule and is approved in LINE (coming next), becomes purchase order PO-2291 emailed to the supplier's verified address, then is received in two deliveries into Main warehouse.",
    color: c.indigo,
    icon: "cart",
    height: 540,
    scene: s,
  };
};
build.loop = 14;
export default build;
