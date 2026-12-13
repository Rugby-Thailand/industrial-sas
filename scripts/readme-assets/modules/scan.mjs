// Animated README card for job-ticket scanning. See kit.mjs for the helpers.
// Story: choose a location, photograph the ticket, both QR codes and the
// printed text are read, the ticket is saved there and joins the records.
import { icons, palette as p } from "./kit.mjs";

const LOC = "Dock 2 · Bay 4";

export default function build(k) {
  const { n, mid, end, font, t, show, pre, win, custom, card, qr } = k;
  const label = font(13, p.muted);
  const value = font(16, p.ink, 600);
  const small = (fill, w = 600) => font(13, fill, w);
  const tag = (x, y, kind) =>
    `<rect x="${x}" y="${y}" width="40" height="22" rx="11" fill="${kind === "QR" ? p.skyBg : "#ede9fe"}"/>${t(x + 20, y + 16, kind, `${small(kind === "QR" ? p.skyInk : "#6d28d9", 700)} ${mid}`)}`;
  const pin = (x, y, c) =>
    `<path d="M${x} ${y + 7}c-3.5-3.6-5-6-5-8.2a5 5 0 0 1 10 0c0 2.2-1.5 4.6-5 8.2z" fill="${c}"/><circle cx="${x}" cy="${n(y - 1.4)}" r="1.8" fill="#fff"/>`;
  const miniTicket = (x, y, w, h) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="#fff" stroke="${p.line}"/><rect x="${n(x + w * 0.12)}" y="${n(y + h * 0.14)}" width="${n(w * 0.32)}" height="${n(w * 0.32)}" fill="${p.ink}"/><rect x="${n(x + w * 0.56)}" y="${n(y + h * 0.14)}" width="${n(w * 0.32)}" height="${n(w * 0.32)}" fill="${p.ink}"/><rect x="${n(x + w * 0.12)}" y="${n(y + h * 0.62)}" width="${n(w * 0.76)}" height="3" rx="1.5" fill="#cbd5e1"/><rect x="${n(x + w * 0.12)}" y="${n(y + h * 0.78)}" width="${n(w * 0.5)}" height="3" rx="1.5" fill="#cbd5e1"/>`;
  const search = (x, y) =>
    `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="${p.faint}" stroke-width="1.6"/><path d="M${x + 4} ${y + 4}l4 4" stroke="${p.faint}" stroke-width="1.6" stroke-linecap="round"/>`;

  let s = "";

  // Step rail along the top, right of the phone.
  const steps = [
    ["Choose location", 3],
    ["Photograph ticket", 18],
    ["Read codes + text", 30],
    ["Save at location", 56],
    ["Listed in records", 64],
  ];
  steps.forEach(([name, at], i) => {
    const cx = 284 + i * 173;
    s += `<circle cx="${cx}" cy="18" r="13" fill="${p.track}"/>${t(cx, 23, i + 1, `${small(p.muted, 700)} ${mid}`)}`;
    s += `<g ${show(at)}>${k.done(cx, 18, 13, p.sky)}</g>`;
    s += t(cx + 20, 23, name, font(13, p.body, 600));
  });

  // Phone.
  s += `<rect x="8" y="0" width="224" height="400" rx="32" fill="${p.ink}"/><rect x="18" y="10" width="204" height="380" rx="24" fill="#fff"/><rect x="95" y="17" width="50" height="7" rx="3.5" fill="${p.ink}"/>`;
  s +=
    t(34, 48, "Scan job tickets", font(15, p.ink, 700)) +
    `<rect x="18" y="58" width="204" height="1" fill="${p.line}"/>`;

  // Phone screen 1: "Where are we?" location picker.
  s += `<g ${pre(16)}>${t(34, 86, "Where are we?", value)}${t(34, 106, "Search or read its label", label)}`;
  s += `<rect x="30" y="118" width="180" height="32" rx="8" fill="#fff" stroke="${p.line}"/>${search(45, 133)}${t(60, 139, "Search", small(p.faint, 400))}`;
  ["Dock 2 · Bay 3", LOC, "Dock 3 · Bay 1"].forEach((name, i) => {
    const y = 160 + i * 46;
    s += `<rect x="30" y="${y}" width="180" height="38" rx="8" fill="${p.panel}"/>`;
    if (i === 1)
      s += `<rect x="30" y="${y}" width="180" height="38" rx="8" fill="${p.skyBg}" stroke="${p.sky}" stroke-width="2" ${win(7, 16)}/>`;
    s += `${pin(46, y + 18, i === 1 ? p.sky : p.faint)}${t(60, y + 24, name, font(14, p.ink, 600))}`;
  });
  s += `<circle cx="178" cy="225" r="14" fill="${p.sky}" fill-opacity=".25" ${win(5, 11)}/>`;
  s += `<rect x="30" y="306" width="180" height="36" rx="10" fill="#fff" stroke="${p.sky}" stroke-width="1.5"/><g transform="translate(66 314) scale(.62)" fill="none" stroke="${p.sky}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${icons.qr}</g>${t(90, 329, "Read label", font(14, p.sky, 600))}</g>`;

  // Phone screen 2: camera with the job ticket in view.
  s += `<g ${show(16)}>`;
  s += `<rect x="30" y="68" width="180" height="28" rx="14" fill="${p.skyBg}"/>${pin(64, 82, p.skyInk)}${t(126, 87, LOC, `${small(p.skyInk, 700)} ${mid}`)}`;
  s += `<rect x="30" y="104" width="180" height="194" rx="12" fill="#1e293b"/><rect x="46" y="118" width="148" height="166" rx="4" fill="#fff"/>`;
  s += t(56, 138, "JOB TICKET", `${small(p.slate, 700)} letter-spacing="1"`);
  s += qr(56, 148, 56, "JT-5521") + qr(128, 148, 56, "8851234567890");
  let lines = "";
  for (const [y, w] of [
    [216, 128],
    [232, 96],
    [248, 112],
    [264, 72],
  ])
    lines += `M59 ${y + 3}h${w - 6}`;
  s += `<path d="${lines}" stroke="${p.track}" stroke-width="6" stroke-linecap="round"/>`;
  const corner = (x, y, dx, dy) => `M${x} ${y + dy * 16}V${y}H${x + dx * 16}`;
  s += `<path d="${corner(38, 110, 1, 1)}${corner(202, 110, -1, 1)}${corner(38, 292, 1, -1)}${corner(202, 292, -1, -1)}" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  s += `<rect x="40" y="114" width="160" height="3" rx="1.5" fill="#22c55e" ${custom("scanSweep", "0%,17%{opacity:0;transform:none}19%{opacity:1;transform:none}26%{opacity:1;transform:translateY(168px)}27%,100%{opacity:0;transform:translateY(168px)}", "pre")}/>`;
  s += `<rect x="30" y="104" width="180" height="194" rx="12" fill="#fff" ${win(26, 28)}/>`;
  s += `<rect x="51" y="143" width="66" height="66" rx="6" fill="none" stroke="#22c55e" stroke-width="3" ${show(30)}/><rect x="123" y="143" width="66" height="66" rx="6" fill="none" stroke="#22c55e" stroke-width="3" ${show(33)}/>`;
  s += `<rect x="30" y="306" width="180" height="30" rx="8" fill="${p.track}"/><rect x="122" y="309" width="85" height="24" rx="6" fill="#fff"/>`;
  s +=
    t(75, 326, "Scan code", `${small(p.muted, 600)} ${mid}`) +
    t(164, 326, "Photo AI", `${small(p.skyInk, 700)} ${mid}`);
  s += `<circle cx="120" cy="362" r="24" fill="none" stroke="${p.sky}" stroke-width="3" ${win(24, 28)}/><circle cx="120" cy="362" r="18" fill="#fff" stroke="${p.ink}" stroke-width="3"/><circle cx="120" cy="362" r="12" fill="${p.sky}"/>`;
  s += `</g>`;

  // Flow arrows.
  const arrow = (x, y, a) =>
    `<path d="M${x} ${y}h14m-6-6l6 6-6 6" fill="none" stroke="${p.sky}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" ${show(a)}/>`;
  s += arrow(242, 230, 30) + arrow(713, 182, 64);

  // Ticket draft: photo, fields and save.
  s += card(270, 64, 440, 336);
  s += t(286, 98, "Ticket #1", font(17, p.ink, 700));
  s += `<g ${show(10)}><rect x="548" y="78" width="148" height="28" rx="14" fill="${p.skyBg}"/>${pin(566, 92, p.skyInk)}${t(630, 97, LOC, `${small(p.skyInk, 700)} ${mid}`)}</g>`;
  s += `<rect x="286" y="118" width="108" height="132" rx="8" fill="${p.panel}" stroke="${p.line}"/>`;
  s += `<g ${show(30)}><rect x="286" y="118" width="108" height="132" rx="8" fill="${p.body}"/><rect x="296" y="128" width="88" height="112" rx="3" fill="#fff"/>${qr(302, 140, 36, "JT-5521")}${qr(342, 140, 36, "8851234567890")}<path d="M306 192h68M306 204h48M306 216h58" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round"/></g>`;
  s += `<g ${win(30, 41)}><circle cx="292" cy="272" r="4" fill="${p.sky}"/>${t(302, 277, "Uploading photo", small(p.sky))}</g>`;
  s += `<g ${show(42)}>${k.done(293, 272, 7, p.green)}${t(306, 277, "Photo stored", small(p.greenInk))}</g>`;
  s += `<g ${show(44)}>${t(286, 298, "Small thumbnail", label)}${t(286, 316, "for the list", label)}</g>`;
  const fields = [
    ["Job No.", "JT-5521", "QR", 30, 70],
    ["Product barcode", "8851234567890", "QR", 33, 120],
    ["Part name", "Bracket L-200", "AI", 48, 110],
    ["Customer", "Kanok Metalworks", "AI", 49, 140],
    ["Qty/pallet", "120", "AI", 50, 40],
    ["Delivery date", "15/01/2027", "AI", 51, 90],
  ];
  fields.forEach(([name, val, kind, at, w], i) => {
    const y = 118 + i * 38;
    s += t(412, y + 12, name, label);
    s += `<rect x="412" y="${y + 20}" width="${w}" height="10" rx="5" fill="${p.track}" ${pre(at - 1)}/>`;
    s += `<g ${show(at)}>${t(412, y + 31, val, value)}${tag(656, y + 10, kind)}</g>`;
  });
  s += `<g ${win(36, 47)}><circle cx="292" cy="371" r="4" fill="${p.indigo}"/>${t(302, 376, "AI is reading the ticket…", small(p.indigo))}</g>`;
  s += `<g ${win(48, 56)}>${t(286, 376, "AI filled. Check, then save.", small("#6d28d9"))}<rect x="560" y="352" width="136" height="36" rx="10" fill="${p.sky}"/>${t(628, 375, "Save 1 ticket", font(14, "#fff", 600, mid))}</g>`;
  s += `<g ${pre(48)}><rect x="560" y="352" width="136" height="36" rx="10" fill="${p.track}"/>${t(628, 375, "Save 1 ticket", font(14, p.faint, 600, mid))}</g>`;
  s += `<rect x="556" y="348" width="144" height="44" rx="13" fill="none" stroke="${p.sky}" stroke-width="2.5" ${win(53, 56)}/>`;
  s += `<g ${show(57)}><rect x="286" y="352" width="410" height="36" rx="18" fill="${p.greenBg}"/>${k.done(306, 370, 8, p.green)}${t(326, 375, `Saved 1 ticket at ${LOC}`, font(15, p.greenInk, 600))}</g>`;

  // Scanned records list.
  s += card(730, 64, 406, 236);
  s += t(746, 94, "Scanned records", font(17, p.ink, 700));
  s +=
    t(1120, 94, "3 tickets", `${label} ${end} ${pre(64)}`) +
    t(1120, 94, "4 tickets", `${label} ${end} ${show(64)}`);
  s += `<rect x="746" y="106" width="374" height="32" rx="8" fill="${p.panel}" stroke="${p.line}"/>${search(762, 121)}${t(778, 127, "Search Job No., part or location", small(p.faint, 400))}`;
  const row = (y, job, sub, loc, when, fresh = false) =>
    (fresh
      ? `<rect x="738" y="${y}" width="390" height="46" rx="8" fill="#f0f9ff" stroke="#bae6fd"/>`
      : "") +
    miniTicket(748, y + 6, 32, 34) +
    t(792, y + 20, job, font(15, p.ink, 700)) +
    t(792, y + 38, sub, label) +
    t(1118, y + 20, loc, font(13, p.body, 600, end)) +
    t(1118, y + 38, when, `${label} ${end}`);
  s += `<clipPath id="scanRows"><rect x="730" y="146" width="406" height="150"/></clipPath><g clip-path="url(#scanRows)">`;
  s += `<g ${custom("scanRowShift", "0%,63%{transform:translateY(-48px)}67%,94%{transform:none}97%,100%{transform:translateY(-48px)}")}>`;
  s +=
    row(196, "JT-5517", "Hinge plate H-40 · Qty 300", LOC, "8 min ago") +
    row(244, "JT-5509", "Cover C-12 · Qty 80", "Dock 2 · Bay 3", "21 min ago") +
    row(292, "JT-5502", "Shaft S-8 · Qty 64", "Dock 1 · Bay 2", "40 min ago") +
    `<path d="M746 243.5h374M746 291.5h374" stroke="${p.line}"/>`;
  s += `</g><g ${show(64)}>${row(148, "JT-5521", "Bracket L-200 · Qty 120", LOC, "Just now", true)}</g></g>`;

  // Coming next: tell the customer's LINE group.
  s += `<g ${show(76)}><rect x="730" y="316" width="406" height="84" rx="12" fill="#fff" stroke="#cbd5e1" stroke-dasharray="6 5"/>`;
  s += `<rect x="746" y="334" width="48" height="48" rx="12" fill="${p.lineGreen}"/><g transform="translate(752 340) scale(1.2)" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round">${icons.chat}</g>`;
  s += t(808, 353, "Customer LINE group", font(15, p.ink, 700));
  s += t(808, 377, `JT-5521 was scanned at ${LOC}`, font(14, p.body));
  s += k.comingNext(1022, 329) + `</g>`;

  return {
    title: "Job-ticket scanning",
    subtitle:
      "Pick where you are, photograph the ticket, and it is saved there with both codes read.",
    color: p.sky,
    icon: "qr",
    height: 536,
    scene: s,
  };
}
