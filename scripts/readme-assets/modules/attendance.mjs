// Animated README card for Attendance, leave and pay. See kit.mjs.
// Story, left to right: clock in on the phone, fix a flagged day, request
// leave with the charge previewed, close and export the period, payslips.
import { palette as P } from "./kit.mjs";

export default function build(k) {
  const { mid, end, font, t, show, pre, win, press, custom, card, check } = k;
  const tag = (x, y, w, fill, color, s, extra = "", h = 24) =>
    k.pill(x, y, w, h, fill, color, s, extra, 13);
  // Numbered step badge that turns into a green check when the step is done.
  const badge = (cx, cy, num, doneAt) =>
    `<g ${pre(doneAt)}><circle cx="${cx}" cy="${cy}" r="13" fill="${P.amber}"/>${t(cx, cy + 5, num, font(14, "#fff", 700, mid))}</g>` +
    `<g ${show(doneAt)}>${k.done(cx, cy, 13, P.green)}</g>`;
  // Amber outline while a panel is the active step.
  const focus = (x, y, w, h, a, b, rx = 12) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${P.amber}" stroke-width="2.5" ${win(a, b)}/>`;
  const row = (x, y, label, value, xr) =>
    t(x, y, label, font(14, P.body)) +
    t(xr, y, value, font(14, P.ink, 700, end));

  let s = "";

  // Arrows between the panels.
  s += `<path d="${[230, 540, 840].map((x) => `M${x - 3} 186l6 6-6 6`).join("")}" fill="none" stroke="${P.faint}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

  // 1. Phone: My day.
  s += `<rect x="1" y="1" width="218" height="382" rx="30" fill="#fff" stroke="#cbd5e1" stroke-width="2"/>`;
  s += focus(1, 1, 218, 382, 1, 13, 30);
  s += `<rect x="80" y="12" width="60" height="6" rx="3" fill="${P.track}"/><rect x="80" y="368" width="60" height="5" rx="2.5" fill="${P.track}"/>`;
  s += badge(30, 46, "1", 12);
  s +=
    t(52, 52, "My day", font(17, P.ink, 700)) +
    t(204, 52, "Thu 11 Dec", font(13, P.muted, 400, end));
  s += t(18, 86, "Planned shift", font(13, P.muted));
  s += t(18, 114, "08:00–17:00", font(22, P.ink, 700));
  s += t(18, 136, "Plant 2 · Line A", font(13, P.muted));
  s += `<g ${pre(9)}><rect x="18" y="152" width="184" height="62" rx="16" fill="${P.blue}" ${press(5)}/>${t(110, 190, "Clock in", font(20, "#fff", 700, mid))}</g>`;
  s += `<circle cx="146" cy="190" r="14" fill="#fff" opacity=".45" ${win(6, 10)}/>`;
  s += `<g ${show(9)}><rect x="18" y="152" width="184" height="62" rx="16" fill="${P.greenBg}"/>${t(110, 177, "Clocked in", font(15, P.greenInk, 600, mid))}${t(110, 204, "07:56", font(22, P.greenInk, 700, mid))}</g>`;
  s += t(18, 244, "My requests", font(14, P.body, 600));
  s += `<g ${show(26)}><rect x="12" y="256" width="196" height="44" rx="10" fill="${P.panel}"/>${t(24, 283, "Wed clock-out", font(13, P.ink, 600))}</g>`;
  s += tag(126, 266, 76, P.amberBg, P.amberInk, "Pending", win(26, 35));
  s += tag(126, 266, 76, P.greenBg, P.greenInk, "Certified", show(36));
  s += `<g ${show(43)}><rect x="12" y="308" width="196" height="44" rx="10" fill="${P.panel}"/>${t(24, 335, "Annual leave", font(13, P.ink, 600))}</g>`;
  s += tag(126, 318, 76, P.amberBg, P.amberInk, "Pending", win(43, 55));
  s += tag(126, 318, 76, P.greenBg, P.greenInk, "Approved", show(56));

  // 2. Review the days and certify a correction.
  s += card(240, 0, 290, 384) + focus(240, 0, 290, 384, 15, 37);
  s += badge(266, 30, "2", 38);
  s += t(288, 36, "Review the days", font(17, P.ink, 700));
  s += t(256, 64, "Malee S. · 8–14 Dec", font(14, P.muted));
  const readyAt = [18, 20, 37, 23, 25];
  "MTWTFSS".split("").forEach((d, i) => {
    const x = 256 + i * 37;
    const cx = x + 16.5;
    const tile = (fill, ink) =>
      `<rect x="${x}" y="78" width="33" height="62" rx="8" fill="${fill}"/>${t(cx, 98, d, font(13, ink, 600, mid))}`;
    s += tile(P.grayBg, P.muted);
    if (i >= 5) {
      s += t(cx, 125, "off", font(13, P.faint, 400, mid));
      return;
    }
    if (i === 2)
      s += `<g ${win(22, 36)}>${tile(P.amberBg, P.amberInk)}${t(cx, 127, "!", font(18, P.amber, 700, mid))}</g>`;
    s += `<g ${show(readyAt[i])}>${tile(P.greenBg, P.greenInk)}${check(cx, 119, 1, P.green)}</g>`;
  });
  s += t(
    256,
    166,
    "Wed: Missing clock-out",
    `${font(15, P.amberInk, 600)} ${win(22, 36)}`,
  );
  s += t(
    256,
    166,
    "Wed: Ready after correction",
    `${font(15, P.greenInk, 600)} ${show(37)}`,
  );
  s += `<g ${show(27)}><rect x="256" y="180" width="258" height="150" rx="10" fill="#fff" stroke="${P.line}"/>`;
  s += t(270, 206, "Correction", font(15, P.ink, 700));
  s +=
    t(352, 232, "Original", font(13, P.muted)) +
    t(428, 232, "Requested", font(13, P.muted));
  s +=
    t(270, 256, "Clock-in", font(14, P.body)) +
    t(352, 256, "07:58", font(14, P.ink)) +
    t(428, 256, "07:58", font(14, P.ink));
  s +=
    t(270, 280, "Clock-out", font(14, P.body)) +
    t(352, 280, "Missing", font(14, P.red, 600)) +
    t(428, 280, "17:10", font(15, P.blue, 700));
  s += t(270, 310, "Reason: forgot to clock out", font(13, P.muted)) + "</g>";
  s += tag(412, 190, 88, P.amberBg, P.amberInk, "Pending", win(27, 35));
  s += tag(412, 190, 88, P.greenBg, P.greenInk, "Certified", show(36));
  s += t(256, 358, "Original records are kept", font(13, P.muted));

  // 3. Leave with the charge previewed: one day, inside the period below.
  s += card(550, 0, 280, 384) + focus(550, 0, 280, 384, 39, 57);
  s += badge(576, 30, "3", 58);
  s += t(598, 36, "Request leave", font(17, P.ink, 700));
  s += t(566, 64, "Malee S. · Annual leave", font(14, P.muted));
  s += t(566, 94, "Available", font(13, P.muted));
  s += t(814, 94, "6 of 10 days", `${font(15, P.ink, 600, end)} ${pre(57)}`);
  s += t(
    814,
    94,
    "5 of 10 days",
    `${font(15, P.amberInk, 600, end)} ${show(57)}`,
  );
  s += `<rect x="566" y="106" width="248" height="10" rx="5" fill="${P.track}"/>`;
  s += `<rect x="566" y="106" width="124" height="10" rx="5" fill="${P.amber}" ${custom("att-leave", "0%,56%{transform:scaleX(1.2)}61%,100%{transform:none}", "bar")}/>`;
  s += `<g ${show(42)}><rect x="566" y="132" width="248" height="170" rx="10" fill="#fff" stroke="${P.line}"/>`;
  s += t(580, 158, "Mon 15 Dec", font(15, P.ink, 600));
  s += t(580, 182, "Preview leave charges", font(13, P.muted)) + "</g>";
  s += `<g ${show(46)}>${row(580, 208, "Charged days", "1", 800)}</g>`;
  s += `<g ${show(48)}>${row(580, 232, "Paid days", "1", 800)}</g>`;
  s += `<g ${show(50)}>${row(580, 256, "Pay on paid days", "100%", 800)}</g>`;
  s += tag(580, 272, 124, P.amberBg, P.amberInk, "Pending review", win(46, 55));
  s += tag(580, 272, 96, P.greenBg, P.greenInk, "Approved", show(56));
  s += t(800, 289, "by Arun T.", `${font(13, P.muted, 400, end)} ${show(56)}`);
  // Leave and time in the staff LINE chat is planned, not shipped.
  s += `<rect x="566" y="318" width="248" height="28" rx="14" fill="#e8f9ef"/>${k.comingNext(568, 320)}`;
  s += t(678, 337, "My leave in LINE", font(13, "#047857", 600));
  s += t(566, 372, "Days off and holidays not charged", font(13, P.muted));

  // 4. Close and export the period. 5. Payslips.
  s += card(850, 0, 286, 384) + focus(850, 0, 286, 384, 59, 90);
  s += badge(876, 30, "4", 78);
  s += t(898, 36, "Close the period", font(17, P.ink, 700));
  s += t(866, 64, "Plant 2 · 1–15 Dec", font(14, P.muted));
  s += tag(1036, 48, 84, P.grayBg, P.muted, "Draft v1", pre(68));
  s += tag(1036, 48, 84, P.indigoBg, P.indigoInk, "Closed v1", show(68));
  s += row(866, 98, "Employees", "18", 1120);
  s += row(866, 122, "Worked days", "192", 1120);
  s += t(866, 146, "Leave days", font(14, P.body));
  s +=
    t(1120, 146, "4", `${font(14, P.ink, 700, end)} ${pre(56)}`) +
    t(1120, 146, "5", `${font(14, P.ink, 700, end)} ${show(56)}`);
  s += t(866, 170, "Needs review", font(14, P.body));
  s +=
    t(1120, 170, "1", `${font(14, P.amberInk, 700, end)} ${pre(37)}`) +
    t(1120, 170, "0", `${font(14, P.greenInk, 700, end)} ${show(37)}`);
  s += `<g ${pre(68)}><rect x="866" y="184" width="254" height="38" rx="10" fill="#fff" stroke="${P.blue}" stroke-width="1.5" ${press(63)}/>${t(993, 208, "Close period", font(15, P.blue, 600, mid))}</g>`;
  s += `<g ${show(71)}><rect x="866" y="184" width="254" height="38" rx="10" fill="${P.blue}"/><path d="M921 195v12m-5-5 5 5 5-5m-10 9h10" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${t(1004, 208, "Download CSV v1", font(15, "#fff", 600, mid))}</g>`;
  s += t(
    866,
    244,
    "Recorded in the audit history",
    `${font(13, P.muted)} ${show(76)}`,
  );
  s += `<path d="M866 256H1120" stroke="${P.line}"/>`;
  s += badge(876, 280, "5", 88);
  s += t(898, 285, "Payslips", font(15, P.ink, 700));
  s += t(
    1120,
    285,
    "18 published",
    `${font(13, P.muted, 400, end)} ${show(82)}`,
  );
  s += `<g ${show(84)}><rect x="866" y="296" width="254" height="30" rx="8" fill="${P.panel}"/>${t(878, 316, "Net pay ฿ ••••••", font(14, P.ink, 600))}${t(1108, 316, "Verify to show", font(13, P.blue, 600, end))}</g>`;
  s += `<g ${show(88)}><rect x="866" y="336" width="254" height="34" rx="8" fill="#fffbeb" stroke="#fcd34d" stroke-dasharray="4 3"/>`;
  s +=
    k.comingNext(871, 341) +
    t(980, 358, "Payroll calculation", font(13, P.body)) +
    "</g>";

  return {
    title: "Attendance, leave and pay",
    subtitle:
      "Staff clock in on their phone. HR fixes the days, approves leave, closes the period and publishes payslips.",
    color: P.amber,
    icon: "person",
    height: 520,
    scene: s,
  };
}
