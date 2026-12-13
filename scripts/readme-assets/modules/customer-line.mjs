// Animated README card for Customers and LINE groups. See kit.mjs.
// Story: the bot joins a customer's LINE group, staff link it to the
// customer, a question arrives, Yongkit drafts a reply from that customer's
// live stock (coming next), staff approve, and the reply appears in the group.
import { palette as p } from "./kit.mjs";

const LINE = p.lineGreen;
const BODY = "#f8fafc";
const MINT = "#ecfdf3";

export default function build(k) {
  const { n, mid, end, font, t, pill, card, show, pre, win, press, custom } = k;
  const tag = (x, y, w, s, fill, color, extra = "") =>
    pill(x, y, w, 24, fill, color, s, extra, 13);

  let s = "";

  // 1. Customer's LINE group, as members see it.
  const cw = 340;
  const ch = 350;
  s += `<rect x="0" y="0" width="${cw}" height="${ch}" rx="14" fill="#edf3ee"/>`;
  s += `<path d="M0 14a14 14 0 0 1 14-14h${cw - 28}a14 14 0 0 1 14 14v34H0z" fill="${LINE}"/>`;
  s += t(18, 30, "Siam Foods · Purchasing", font(16, "#fff", 600));
  s += t(cw - 18, 30, "LINE group", font(13, "#eafff1", 400, end));
  s += `<g ${show(3)}><rect x="${cw / 2 - 118}" y="62" width="236" height="26" rx="13" fill="#d6e1d9"/>${t(cw / 2, 80, "Yongkit OA joined the group", font(13, p.body, 400, mid))}</g>`;
  s += `<g ${show(30)}><circle cx="30" cy="128" r="15" fill="#f59e0b"/>${t(30, 133, "N", font(14, "#fff", 600, mid))}${t(54, 112, "Nok", font(13, p.muted))}<rect x="54" y="118" width="262" height="52" rx="14" fill="#fff"/><text x="68" y="140" ${font(15, p.ink)}><tspan font-weight="700" fill="#059669">@Yongkit</tspan> Is order 1187</text>${t(68, 160, "ready to ship today?", font(15, p.ink))}</g>`;
  s += `<g ${show(70)}><circle cx="30" cy="216" r="15" fill="${p.green}"/>${t(30, 221, "Y", font(14, "#fff", 600, mid))}${t(54, 200, "Yongkit", font(13, p.muted))}<rect x="54" y="206" width="262" height="52" rx="14" fill="#dcf8e3"/>${t(68, 228, "Yes. Order 1187 is ready:", font(15, p.ink))}${t(68, 248, "12 pallets in Zone B.", font(15, p.ink))}${t(316, 278, "Approved by staff", font(13, p.muted, 400, end))}</g>`;
  s += `<rect x="12" y="${ch - 50}" width="${cw - 24}" height="38" rx="19" fill="#fff"/>${t(32, ch - 26, "Message", font(14, p.faint))}`;

  // 2. Yongkit staff screen: link the group, then review the question.
  const mx = 362;
  const mw = 428;
  const mr = mx + mw - 18;
  s += card(mx, 0, mw, ch);
  s += t(mx + 18, 30, "Siam Foods · Purchasing", font(16, p.ink, 600));
  s += tag(
    mr - 144,
    13,
    144,
    "Pending approval",
    p.amberBg,
    p.amberInk,
    pre(20),
  );
  s += tag(mr - 104, 13, 104, "Connected", p.greenBg, p.greenInk, show(20));
  s += t(mx + 18, 54, "Unlinked group", `${font(14, p.muted)} ${pre(20)}`);
  s += t(
    mx + 18,
    54,
    "Linked to Siam Foods · C-0042",
    `${font(14, p.muted)} ${show(20)}`,
  );
  s += `<line x1="${mx}" y1="68" x2="${mx + mw}" y2="68" stroke="${p.line}"/>`;

  // 2a. Review the join and pick the customer (before-state only).
  s += `<g ${win(5, 28)}>`;
  s += t(mx + 18, 98, "Link to a customer", font(16, p.ink, 600));
  s += t(
    mx + 18,
    120,
    "Check the group name and members in LINE.",
    font(14, p.muted),
  );
  s += t(mx + 18, 152, "Customer company", font(13, p.muted));
  s += `<rect x="${mx + 18}" y="160" width="${mw - 36}" height="42" rx="10" fill="#fff" stroke="#cbd5e1"/>`;
  s += t(mx + 32, 186, "Select a customer", `${font(15, p.faint)} ${pre(11)}`);
  s += t(
    mx + 32,
    186,
    "Siam Foods · C-0042",
    `${font(15, p.ink, 600)} ${show(11)}`,
  );
  s += `<path d="M${mr - 22} 178l6 6 6-6" fill="none" stroke="${p.muted}" stroke-width="2"/>`;
  s += `<g ${press(16)}><rect x="${mx + 18}" y="222" width="${mw - 36}" height="44" rx="10" fill="${p.blue}"/>${t(mx + mw / 2, 250, "Confirm and connect", font(16, "#fff", 600, mid))}</g>`;
  s += t(
    mx + 18,
    296,
    "Everyone in the LINE group can see replies.",
    font(14, p.muted),
  );
  s += `</g>`;

  // 2b. The question, a drafted reply, and approval (final state).
  s += `<g ${show(31)}>`;
  s += `<rect x="${mx + 18}" y="80" width="${mw - 36}" height="58" rx="10" fill="${BODY}"/>`;
  s += t(mx + 32, 102, "Nok", font(14, p.ink, 600));
  s += t(mx + 32, 126, "Is order 1187 ready to ship today?", font(14, p.body));
  s += tag(mr - 120, 88, 106, "Needs reply", p.amberBg, p.amberInk, pre(67));
  s += tag(mr - 126, 88, 112, "Sent to LINE", p.greenBg, p.greenInk, show(67));
  s += t(mx + 18, 166, "Approve and send group reply", font(15, p.ink, 600));
  s += `<rect x="${mx + 18}" y="176" width="${mw - 36}" height="84" rx="10" fill="#fff" stroke="${p.faint}" stroke-dasharray="5 4"/>`;
  s += t(
    mx + 32,
    202,
    "Write a group-safe reply…",
    `${font(14, p.faint)} ${pre(42)}`,
  );
  s += `<g ${show(42)}>${t(mx + 32, 200, "Drafted from live stock", font(13, "#059669", 600))}${k.comingNext(mr - 114, 184)}${t(mx + 32, 224, "Yes. Order 1187 is ready:", font(15, p.ink))}${t(mx + 32, 246, "12 pallets in Zone B.", font(15, p.ink))}</g>`;
  s += `<rect x="${mx + 18}" y="270" width="18" height="18" rx="4" fill="#fff" stroke="${p.faint}" stroke-width="1.5"/>`;
  s += `<g ${show(54)}><rect x="${mx + 18}" y="270" width="18" height="18" rx="4" fill="${p.blue}"/>${k.check(mx + 27, 279)}</g>`;
  s += t(
    mx + 46,
    285,
    "Everyone in this group may see this reply",
    font(14, p.body),
  );
  s += `<g ${press(61)}><rect x="${mx + 18}" y="298" width="${mw - 36}" height="40" rx="10" fill="${p.blue}"/>${t(mx + mw / 2, 324, "Approve and send", font(16, "#fff", 600, mid))}</g>`;
  s += `</g>`;

  // 3. The linked customer's live stock, grouped by product.
  const rx = 812;
  const rw = 324;
  s += card(rx, 0, rw, ch);
  s += t(
    rx + rw / 2,
    170,
    "No customer linked yet",
    `${font(15, p.faint, 400, mid)} ${pre(20)}`,
  );
  s += `<g ${show(20)}>`;
  s += t(rx + 18, 30, "Siam Foods", font(17, p.ink, 600));
  s += t(rx + rw - 18, 30, "C-0042", font(14, p.muted, 400, end));
  s += t(rx + 18, 54, "Stored pallets by product", font(14, p.muted));
  const rows = [
    ["Chili paste 500 g", "12 pallets · Zone B"],
    ["Fish sauce 700 ml", "8 pallets · Zone A"],
    ["Rice noodles", "3 pallets · In transit"],
  ];
  rows.forEach(([name, sub], i) => {
    const y = 68 + i * 64;
    s += `<rect x="${rx + 14}" y="${y}" width="${rw - 28}" height="56" rx="10" fill="${BODY}"/>`;
    // Order 1187 is a chili paste job, so its row lights up for the draft.
    if (i === 0)
      s += `<g ${show(38)}><rect x="${rx + 14}" y="${y}" width="${rw - 28}" height="56" rx="10" fill="${MINT}" stroke="${p.green}" stroke-width="1.5"/>${tag(rx + rw - 118, y + 16, 96, "Order 1187", p.greenBg, p.greenInk)}</g>`;
    s +=
      t(rx + 28, y + 24, name, font(15, p.ink, 600)) +
      t(rx + 28, y + 44, sub, font(13, p.muted));
  });
  s += t(rx + 18, 280, "Storage zones", font(14, p.muted));
  [
    ["Zone A", "8"],
    ["Zone B", "12"],
    ["In transit", "3"],
  ].forEach(([z, count], i) => {
    const x = rx + 14 + i * 100;
    s += `<rect x="${x}" y="292" width="92" height="44" rx="10" fill="${i === 1 ? MINT : BODY}" stroke="${i === 1 ? p.green : p.line}"/>`;
    s +=
      t(x + 12, 312, z, font(13, p.muted)) +
      t(x + 12, 330, `${count} pallets`, font(13, p.ink, 600));
  });
  s += `</g>`;
  // Live stock feeds the draft.
  s += `<g ${show(40)}><path d="M${rx + 14} 96C${rx - 4} 96 ${mx + mw + 20} 218 ${mx + mw + 2} 218" fill="none" stroke="${p.green}" stroke-width="2" stroke-dasharray="5 4"/><path d="M${mx + mw + 9} 212l-7 6 7 6" fill="none" stroke="${p.green}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;

  // 4. Step tracker.
  const steps = [
    ["Bot joins group", 3],
    ["Staff link customer", 20],
    ["Question arrives", 30],
    ["Draft from stock", 42],
    ["Staff approve", 61],
    ["Reply in group", 70],
  ];
  const sw = 1136 / steps.length;
  const ty = 372;
  const x0 = 14;
  const x1 = 14 + (steps.length - 1) * sw;
  s += `<line x1="${x0}" y1="${ty}" x2="${n(x1)}" y2="${ty}" stroke="${p.track}" stroke-width="4" stroke-linecap="round"/>`;
  const stops = steps
    .map(
      ([, at], i) =>
        `${at + 2}%{transform:scaleX(${+(i / (steps.length - 1)).toFixed(2)})}`,
    )
    .join("");
  s += `<rect x="${x0}" y="${ty - 2}" width="${n(x1 - x0)}" height="4" rx="2" fill="${p.green}" ${custom("clProg", `0%{transform:scaleX(0)}${stops}92%{transform:none}97%,100%{transform:scaleX(0)}`, "bar")}/>`;
  steps.forEach(([name, at], i) => {
    const x = 14 + i * sw;
    const num = (fill, ink) =>
      `<circle cx="${n(x)}" cy="${ty}" r="13" fill="${fill}"/>${t(x, ty + 5, String(i + 1), font(13, ink, 600, mid))}`;
    s += num(p.track, p.muted) + `<g ${show(at)}>${num(p.green, "#fff")}</g>`;
    s += t(x - 13, ty + 33, name, font(15, p.ink, 600));
    if (i === 3) s += k.comingNext(x - 13, ty + 41);
  });

  return {
    title: "Customers and LINE groups",
    subtitle:
      "Each customer asks in its own LINE group. Staff approve every reply before it is sent.",
    color: p.green,
    icon: "chat",
    height: 572,
    scene: s,
  };
}
