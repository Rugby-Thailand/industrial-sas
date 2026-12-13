// Animated README card for this module. See kit.mjs for the helpers.
// Story: the bot joins a customer's LINE group, staff link it to the
// customer, a question arrives, Yongkit drafts a reply from that customer's
// live stock (coming next), staff approve, and the reply appears in the group.
import { palette as p } from "./kit.mjs";

const LINE = p.lineGreen;
const BODY = "#f8fafc";

const build = (k) => {
  const { t, card, show, pre, win, custom } = k;
  const label = (x, y, s, size = 14, color = p.ink, extra = "") =>
    t(x, y, s, `font-size="${size}" fill="${color}" ${extra}`);
  const bold = (x, y, s, size = 15, color = p.ink, extra = "") =>
    label(x, y, s, size, color, `font-weight="600" ${extra}`);
  const tag = (x, y, w, s, fill, color, extra = "") =>
    `<g ${extra}><rect x="${x}" y="${y}" width="${w}" height="24" rx="12" fill="${fill}"/>${bold(x + w / 2, y + 17, s, 13, color, 'text-anchor="middle"')}</g>`;
  const coming = (x, y, extra = "") =>
    tag(x, y, 104, "Coming next", "#fef3c7", "#b45309", extra);
  const press = (name, at) =>
    custom(
      name,
      `0%,${at}%{opacity:1}${at + 1.5}%{opacity:.55}${at + 3.5}%,100%{opacity:1}`,
    );

  let s = "";

  // 1. Customer's LINE group, as members see it.
  const cw = 340;
  const ch = 350;
  s += `<rect x="0" y="0" width="${cw}" height="${ch}" rx="14" fill="#edf3ee"/>`;
  s += `<path d="M0 14a14 14 0 0 1 14-14h${cw - 28}a14 14 0 0 1 14 14v34H0z" fill="${LINE}"/>`;
  s += bold(18, 30, "Siam Foods · Purchasing", 16, "#fff");
  s += label(cw - 18, 30, "LINE group", 13, "#eafff1", 'text-anchor="end"');
  s += `<g ${show(3)}><rect x="${cw / 2 - 118}" y="62" width="236" height="26" rx="13" fill="#d6e1d9"/>${label(cw / 2, 80, "Yongkit OA joined the group", 13, p.body, 'text-anchor="middle"')}</g>`;
  s += `<g ${show(30)}><circle cx="30" cy="128" r="15" fill="#f59e0b"/>${bold(30, 133, "N", 14, "#fff", 'text-anchor="middle"')}${label(54, 112, "Nok", 13, p.muted)}<rect x="54" y="118" width="262" height="52" rx="14" fill="#fff"/><text x="68" y="140" font-size="15" fill="${p.ink}"><tspan font-weight="700" fill="#059669">@Yongkit</tspan> Is order 1187</text>${label(68, 160, "ready to ship today?", 15)}</g>`;
  s += `<g ${show(70)}><circle cx="30" cy="216" r="15" fill="${p.green}"/>${bold(30, 221, "Y", 14, "#fff", 'text-anchor="middle"')}${label(54, 200, "Yongkit", 13, p.muted)}<rect x="54" y="206" width="262" height="52" rx="14" fill="#dcf8e3"/>${label(68, 228, "Yes. Order 1187 is ready:", 15)}${label(68, 248, "12 pallets in Zone B.", 15)}${label(316, 278, "Approved by staff", 13, p.muted, 'text-anchor="end"')}</g>`;
  s += `<rect x="12" y="${ch - 50}" width="${cw - 24}" height="38" rx="19" fill="#fff"/>${label(32, ch - 26, "Message", 14, p.faint)}`;

  // 2. Yongkit staff screen: link the group, then review the question.
  const mx = 362;
  const mw = 428;
  const mr = mx + mw - 18;
  s += card(mx, 0, mw, ch);
  s += bold(mx + 18, 30, "Siam Foods · Purchasing", 16);
  s += tag(
    mr - 144,
    13,
    144,
    "Pending approval",
    "#fef3c7",
    "#b45309",
    pre(20),
  );
  s += tag(mr - 104, 13, 104, "Connected", "#dcfce7", "#15803d", show(20));
  s += label(mx + 18, 54, "Unlinked group", 14, p.muted, pre(20));
  s += label(
    mx + 18,
    54,
    "Linked to Siam Foods · C-0042",
    14,
    p.muted,
    show(20),
  );
  s += `<line x1="${mx}" y1="68" x2="${mx + mw}" y2="68" stroke="${p.line}"/>`;

  // 2a. Review the join and pick the customer (before-state only).
  s += `<g ${win(5, 28)}>`;
  s += bold(mx + 18, 98, "Link to a customer", 16);
  s += label(
    mx + 18,
    120,
    "Check the group name and members in LINE.",
    14,
    p.muted,
  );
  s += label(mx + 18, 152, "Customer company", 13, p.muted);
  s += `<rect x="${mx + 18}" y="160" width="${mw - 36}" height="42" rx="10" fill="#fff" stroke="#cbd5e1"/>`;
  s += label(mx + 32, 186, "Select a customer", 15, p.faint, pre(11));
  s += bold(mx + 32, 186, "Siam Foods · C-0042", 15, p.ink, show(11));
  s += `<path d="M${mr - 22} 178l6 6 6-6" fill="none" stroke="${p.muted}" stroke-width="2"/>`;
  s += `<g ${press("clLink", 16)}><rect x="${mx + 18}" y="222" width="${mw - 36}" height="44" rx="10" fill="${p.blue}"/>${bold(mx + mw / 2, 250, "Confirm and connect", 16, "#fff", 'text-anchor="middle"')}</g>`;
  s += label(
    mx + 18,
    296,
    "Everyone in the LINE group can see replies.",
    14,
    p.muted,
  );
  s += `</g>`;

  // 2b. The question, a drafted reply, and approval (final state).
  s += `<g ${show(31)}>`;
  s += `<rect x="${mx + 18}" y="80" width="${mw - 36}" height="58" rx="10" fill="${BODY}"/>`;
  s += bold(mx + 32, 102, "Nok", 14);
  s += label(mx + 32, 126, "Is order 1187 ready to ship today?", 14, p.body);
  s += tag(mr - 120, 88, 106, "Needs reply", "#fef3c7", "#b45309", pre(67));
  s += tag(mr - 126, 88, 112, "Sent to LINE", "#dcfce7", "#15803d", show(67));
  s += bold(mx + 18, 166, "Approve and send group reply", 15);
  s += `<rect x="${mx + 18}" y="176" width="${mw - 36}" height="84" rx="10" fill="#fff" stroke="#94a3b8" stroke-dasharray="5 4"/>`;
  s += label(mx + 32, 202, "Write a group-safe reply…", 14, p.faint, pre(42));
  s += `<g ${show(42)}>${label(mx + 32, 200, "Drafted from live stock", 13, "#059669", 'font-weight="600"')}${coming(mr - 118, 184)}${label(mx + 32, 224, "Yes. Order 1187 is ready:", 15)}${label(mx + 32, 246, "12 pallets in Zone B.", 15)}</g>`;
  s += `<rect x="${mx + 18}" y="270" width="18" height="18" rx="4" fill="#fff" stroke="#94a3b8" stroke-width="1.5"/>`;
  s += `<g ${show(54)}><rect x="${mx + 18}" y="270" width="18" height="18" rx="4" fill="${p.blue}"/><path d="M${mx + 22} 279l4 4 7-8" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  s += label(
    mx + 46,
    285,
    "Everyone in this group may see this reply",
    14,
    p.body,
  );
  s += `<g ${press("clSend", 61)}><rect x="${mx + 18}" y="298" width="${mw - 36}" height="40" rx="10" fill="${p.blue}"/>${bold(mx + mw / 2, 324, "Approve and send", 16, "#fff", 'text-anchor="middle"')}</g>`;
  s += `</g>`;

  // 3. The linked customer's live stock.
  const rx = 812;
  const rw = 324;
  s += card(rx, 0, rw, ch);
  s += label(
    rx + rw / 2,
    170,
    "No customer linked yet",
    15,
    p.faint,
    `text-anchor="middle" ${pre(20)}`,
  );
  s += `<g ${show(20)}>`;
  s += bold(rx + 18, 30, "Siam Foods", 17);
  s += label(rx + rw - 18, 30, "C-0042", 14, p.muted, 'text-anchor="end"');
  s += label(rx + 18, 54, "Stored pallets", 14, p.muted);
  const rows = [
    ["Chili paste 500 g", "Order 1187 · 12 pallets · Zone B"],
    ["Fish sauce 700 ml", "Order 1172 · 8 pallets · Zone A"],
    ["Rice noodles", "Order 1190 · 3 pallets · In transit"],
  ];
  rows.forEach(([name, sub], i) => {
    const y = 68 + i * 64;
    s += `<rect x="${rx + 14}" y="${y}" width="${rw - 28}" height="56" rx="10" fill="${BODY}"/>`;
    if (i === 0)
      s += `<rect x="${rx + 14}" y="${y}" width="${rw - 28}" height="56" rx="10" fill="#ecfdf3" stroke="${p.green}" stroke-width="1.5" ${show(38)}/>`;
    s +=
      bold(rx + 28, y + 24, name, 15) +
      label(rx + 28, y + 44, sub, 13, p.muted);
  });
  s += label(rx + 18, 280, "Storage zones", 14, p.muted);
  [
    ["Zone A", "8"],
    ["Zone B", "12"],
    ["In transit", "3"],
  ].forEach(([z, n], i) => {
    const x = rx + 14 + i * 100;
    s += `<rect x="${x}" y="292" width="92" height="44" rx="10" fill="${i === 1 ? "#ecfdf3" : BODY}" stroke="${i === 1 ? p.green : p.line}"/>`;
    s +=
      label(x + 12, 312, z, 13, p.muted) +
      bold(x + 12, 330, `${n} pallets`, 13);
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
  s += `<line x1="${x0}" y1="${ty}" x2="${x1}" y2="${ty}" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round"/>`;
  const stops = steps
    .map(
      ([, at], i) =>
        `${at + 2}%{transform:scaleX(${(i / (steps.length - 1)).toFixed(2)})}`,
    )
    .join("");
  s += `<rect x="${x0}" y="${ty - 2}" width="${x1 - x0}" height="4" rx="2" fill="${p.green}" ${custom("clProg", `0%{transform:scaleX(0)}${stops}92%{transform:none}97%,100%{transform:scaleX(0)}`, "bar")}/>`;
  steps.forEach(([name, at], i) => {
    const x = 14 + i * sw;
    s += `<circle cx="${x}" cy="${ty}" r="13" fill="#e2e8f0"/>${bold(x, ty + 5, String(i + 1), 13, p.muted, 'text-anchor="middle"')}`;
    s += `<g ${show(at)}><circle cx="${x}" cy="${ty}" r="13" fill="${p.green}"/>${bold(x, ty + 5, String(i + 1), 13, "#fff", 'text-anchor="middle"')}</g>`;
    s += bold(x - 13, ty + 33, name, 15);
    if (i === 3) s += coming(x - 13, ty + 41);
  });
  return s;
};

const customerLine = (k) => ({
  slug: "customer-line",
  title: "Customers and LINE groups",
  subtitle:
    "Each customer asks in its own LINE group. Staff approve every reply before it is sent.",
  ariaLabel:
    "Customers and LINE groups: the bot joins a customer's LINE group, staff link it to the customer, a question about order 1187 arrives, Yongkit drafts a reply from that customer's live stock (coming next), staff approve it, and the reply appears in the group.",
  color: p.green,
  icon: "chat",
  height: 572,
  scene: build(k),
});
customerLine.loop = 14;
export default customerLine;
