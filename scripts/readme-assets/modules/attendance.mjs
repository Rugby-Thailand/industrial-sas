// Animated README card for this module. See kit.mjs for the helpers.
// Story, left to right: clock in on the phone, fix a flagged day, request
// leave with the charge previewed, close and export the period, payslips.
import { palette as P } from "./kit.mjs";

const AMBER_BG = "#fef3c7";
const AMBER_INK = "#b45309";
const GREEN_BG = "#dcfce7";
const GREEN_INK = "#15803d";

const build = (k) => {
  const { t, show, pre, win, custom, card } = k;
  const f = (size, color, weight = 400, anchor = "start") =>
    `font-size="${size}" fill="${color}"${weight === 400 ? "" : ` font-weight="${weight}"`}${anchor === "start" ? "" : ` text-anchor="${anchor}"`}`;
  const tag = (x, y, w, fill, color, s, extra = "", h = 24) =>
    `<g ${extra}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>${t(x + w / 2, y + h / 2 + 4.5, s, f(13, color, 600, "middle"))}</g>`;
  const check = (cx, cy, color = "#fff", s = 1) =>
    `<path d="M${cx - 5 * s} ${cy}l${3.5 * s} ${3.5 * s} ${7 * s}-${7.5 * s}" fill="none" stroke="${color}" stroke-width="${2.4 * s}" stroke-linecap="round" stroke-linejoin="round"/>`;
  // Numbered step badge that turns into a green check when the step is done.
  const badge = (cx, cy, n, doneAt) =>
    `<g ${pre(doneAt)}><circle cx="${cx}" cy="${cy}" r="13" fill="${P.amber}"/>${t(cx, cy + 5, n, f(14, "#fff", 700, "middle"))}</g>` +
    `<g ${show(doneAt)}><circle cx="${cx}" cy="${cy}" r="13" fill="${P.green}"/>${check(cx, cy)}</g>`;
  // Amber outline while a panel is the active step.
  const focus = (x, y, w, h, a, b, rx = 12) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${P.amber}" stroke-width="2.5" ${win(a, b)}/>`;
  const row = (x, y, label, value, xr, valueAttr = f(14, P.ink, 700, "end")) =>
    t(x, y, label, f(14, P.body)) + t(xr, y, value, valueAttr);

  let s = "";

  // Arrows between the panels.
  for (const x of [230, 540, 840])
    s += `<path d="M${x - 3} 186l6 6-6 6" fill="none" stroke="${P.faint}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

  // 1. Phone: My day.
  s += `<rect x="1" y="1" width="218" height="382" rx="30" fill="#fff" stroke="#cbd5e1" stroke-width="2"/>`;
  s += focus(1, 1, 218, 382, 1, 13, 30);
  s += `<rect x="80" y="12" width="60" height="6" rx="3" fill="#e2e8f0"/><rect x="80" y="368" width="60" height="5" rx="2.5" fill="#e2e8f0"/>`;
  s += badge(30, 46, "1", 12);
  s +=
    t(52, 52, "My day", f(17, P.ink, 700)) +
    t(204, 52, "Thu 11 Dec", f(13, P.muted, 400, "end"));
  s += t(18, 86, "Planned shift", f(13, P.muted));
  s += t(18, 114, "08:00–17:00", f(22, P.ink, 700));
  s += t(18, 136, "Plant 2 · Line A", f(13, P.muted));
  const press = custom(
    "att-press",
    "0%,5%{opacity:1}7%{opacity:.55}9%,100%{opacity:1}",
  );
  s += `<g ${pre(9)}><rect x="18" y="152" width="184" height="62" rx="16" fill="${P.blue}" ${press}/>${t(110, 190, "Clock in", f(20, "#fff", 700, "middle"))}</g>`;
  s += `<g ${win(6, 10)}><circle cx="146" cy="190" r="14" fill="#fff" opacity=".45"/></g>`;
  s += `<g ${show(9)}><rect x="18" y="152" width="184" height="62" rx="16" fill="${GREEN_BG}"/>${t(110, 177, "Clocked in", f(15, GREEN_INK, 600, "middle"))}${t(110, 204, "07:56", f(22, GREEN_INK, 700, "middle"))}</g>`;
  s += t(18, 244, "My requests", f(14, P.body, 600));
  s += `<g ${show(26)}><rect x="12" y="256" width="196" height="44" rx="10" fill="${P.panel}"/>${t(24, 283, "Wed clock-out", f(13, P.ink, 600))}</g>`;
  s += tag(126, 266, 76, AMBER_BG, AMBER_INK, "Pending", win(26, 35));
  s += tag(126, 266, 76, GREEN_BG, GREEN_INK, "Certified", show(36));
  s += `<g ${show(43)}><rect x="12" y="308" width="196" height="44" rx="10" fill="${P.panel}"/>${t(24, 335, "Annual leave", f(13, P.ink, 600))}</g>`;
  s += tag(126, 318, 76, AMBER_BG, AMBER_INK, "Pending", win(43, 55));
  s += tag(126, 318, 76, GREEN_BG, GREEN_INK, "Approved", show(56));

  // 2. Review the days and certify a correction.
  s += card(240, 0, 290, 384) + focus(240, 0, 290, 384, 15, 37);
  s += badge(266, 30, "2", 38);
  s += t(288, 36, "Review the days", f(17, P.ink, 700));
  s += t(256, 64, "Malee S. · 8–14 Dec", f(14, P.muted));
  const readyAt = [18, 20, 37, 23, 25];
  "MTWTFSS".split("").forEach((d, i) => {
    const x = 256 + i * 37;
    const cx = x + 16.5;
    const tile = (fill, ink) =>
      `<rect x="${x}" y="78" width="33" height="62" rx="8" fill="${fill}"/>${t(cx, 98, d, f(13, ink, 600, "middle"))}`;
    s += tile("#f1f5f9", P.muted);
    if (i >= 5) {
      s += t(cx, 125, "off", f(13, P.faint, 400, "middle"));
      return;
    }
    if (i === 2)
      s += `<g ${win(22, 36)}>${tile(AMBER_BG, AMBER_INK)}${t(cx, 127, "!", f(18, P.amber, 700, "middle"))}</g>`;
    s += `<g ${show(readyAt[i])}>${tile(GREEN_BG, GREEN_INK)}${check(cx, 119, P.green)}</g>`;
  });
  s += t(
    256,
    166,
    "Wed: Missing clock-out",
    `${f(15, AMBER_INK, 600)} ${win(22, 36)}`,
  );
  s += t(
    256,
    166,
    "Wed: Ready after correction",
    `${f(15, GREEN_INK, 600)} ${show(37)}`,
  );
  s += `<g ${show(27)}><rect x="256" y="180" width="258" height="150" rx="10" fill="#fff" stroke="${P.line}"/>`;
  s += t(270, 206, "Correction", f(15, P.ink, 700));
  s +=
    t(352, 232, "Original", f(13, P.muted)) +
    t(428, 232, "Requested", f(13, P.muted));
  s +=
    t(270, 256, "Clock-in", f(14, P.body)) +
    t(352, 256, "07:58", f(14, P.ink)) +
    t(428, 256, "07:58", f(14, P.ink));
  s +=
    t(270, 280, "Clock-out", f(14, P.body)) +
    t(352, 280, "Missing", f(14, P.red, 600)) +
    t(428, 280, "17:10", f(15, P.blue, 700));
  s += t(270, 310, "Reason: forgot to clock out", f(13, P.muted)) + "</g>";
  s += tag(412, 190, 88, AMBER_BG, AMBER_INK, "Pending", win(27, 35));
  s += tag(412, 190, 88, GREEN_BG, GREEN_INK, "Certified", show(36));
  s += t(256, 358, "Original records are kept", f(13, P.muted));

  // 3. Leave with the charge previewed.
  s += card(550, 0, 280, 384) + focus(550, 0, 280, 384, 39, 57);
  s += badge(576, 30, "3", 58);
  s += t(598, 36, "Request leave", f(17, P.ink, 700));
  s += t(566, 64, "Malee S. · Annual leave", f(14, P.muted));
  s += t(566, 94, "Available", f(13, P.muted));
  s += t(814, 94, "6 of 10 days", `${f(15, P.ink, 600, "end")} ${pre(57)}`);
  s += t(
    814,
    94,
    "4 of 10 days",
    `${f(15, AMBER_INK, 600, "end")} ${show(57)}`,
  );
  s += `<rect x="566" y="106" width="248" height="10" rx="5" fill="#e2e8f0"/>`;
  s += `<rect x="566" y="106" width="99.2" height="10" rx="5" fill="${P.amber}" ${custom("att-leave", "0%,56%{transform:scaleX(1.5)}61%,100%{transform:none}", "bar")}/>`;
  s += `<g ${show(42)}><rect x="566" y="132" width="248" height="170" rx="10" fill="#fff" stroke="${P.line}"/>`;
  s += t(580, 158, "Thu 18 – Fri 19 Dec", f(15, P.ink, 600));
  s += t(580, 182, "Preview leave charges", f(13, P.muted)) + "</g>";
  s += `<g ${show(46)}>${row(580, 208, "Charged days", "2", 800)}</g>`;
  s += `<g ${show(48)}>${row(580, 232, "Paid days", "2", 800)}</g>`;
  s += `<g ${show(50)}>${row(580, 256, "Pay on paid days", "100%", 800)}</g>`;
  s += tag(580, 272, 124, AMBER_BG, AMBER_INK, "Pending review", win(46, 55));
  s += tag(580, 272, 96, GREEN_BG, GREEN_INK, "Approved", show(56));
  s += t(800, 289, "by Arun T.", `${f(13, P.muted, 400, "end")} ${show(56)}`);
  s += `<rect x="566" y="318" width="248" height="28" rx="14" fill="#e8f9ef"/><circle cx="582" cy="332" r="5" fill="${P.lineGreen}"/>`;
  s += t(594, 337, "Also in LINE: My leave and time", f(13, "#047857", 600));
  s += t(566, 372, "Days off and holidays not charged", f(13, P.muted));

  // 4. Close and export the period. 5. Payslips.
  s += card(850, 0, 286, 384) + focus(850, 0, 286, 384, 59, 90);
  s += badge(876, 30, "4", 78);
  s += t(898, 36, "Close the period", f(17, P.ink, 700));
  s += t(866, 64, "Plant 2 · 1–15 Dec", f(14, P.muted));
  s += tag(1036, 48, 84, "#f1f5f9", P.muted, "Draft v1", pre(68));
  s += tag(1036, 48, 84, "#e0e7ff", "#4338ca", "Closed v1", show(68));
  s += row(866, 98, "Employees", "18", 1120);
  s += row(866, 122, "Worked days", "192", 1120);
  s += t(866, 146, "Leave days", f(14, P.body));
  s +=
    t(1120, 146, "4", `${f(14, P.ink, 700, "end")} ${pre(56)}`) +
    t(1120, 146, "6", `${f(14, P.ink, 700, "end")} ${show(56)}`);
  s += t(866, 170, "Needs review", f(14, P.body));
  s +=
    t(1120, 170, "1", `${f(14, AMBER_INK, 700, "end")} ${pre(37)}`) +
    t(1120, 170, "0", `${f(14, GREEN_INK, 700, "end")} ${show(37)}`);
  const closePress = custom(
    "att-close",
    "0%,63%{opacity:1}65%{opacity:.5}67%,100%{opacity:1}",
  );
  s += `<g ${pre(68)}><rect x="866" y="184" width="254" height="38" rx="10" fill="#fff" stroke="${P.blue}" stroke-width="1.5" ${closePress}/>${t(993, 208, "Close period", f(15, P.blue, 600, "middle"))}</g>`;
  s += `<g ${show(71)}><rect x="866" y="184" width="254" height="38" rx="10" fill="${P.blue}"/><path d="M921 195v12m-5-5 5 5 5-5m-10 9h10" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${t(1004, 208, "Download CSV v1", f(15, "#fff", 600, "middle"))}</g>`;
  s += t(
    866,
    244,
    "Recorded in the audit history",
    `${f(13, P.muted)} ${show(76)}`,
  );
  s += `<path d="M866 256H1120" stroke="${P.line}"/>`;
  s += badge(876, 280, "5", 88);
  s += t(898, 285, "Payslips", f(15, P.ink, 700));
  s += t(
    1120,
    285,
    "18 published",
    `${f(13, P.muted, 400, "end")} ${show(82)}`,
  );
  s += `<g ${show(84)}><rect x="866" y="296" width="254" height="30" rx="8" fill="${P.panel}"/>${t(878, 316, "Net pay ฿ ••••••", f(14, P.ink, 600))}${t(1108, 316, "Verify to show", f(13, P.blue, 600, "end"))}</g>`;
  s += `<g ${show(88)}><rect x="866" y="336" width="254" height="34" rx="8" fill="#fffbeb" stroke="#fcd34d" stroke-dasharray="4 3"/>`;
  s += tag(874, 343, 88, AMBER_BG, AMBER_INK, "Coming next", "", 20);
  s += t(970, 358, "Payroll calculation", f(13, P.body, 600)) + "</g>";

  return {
    slug: "attendance",
    title: "Attendance, leave and pay",
    subtitle:
      "Staff clock in on their phone. HR fixes the days, approves leave, closes the period and publishes payslips.",
    ariaLabel:
      "A staff member clocks in on the phone, a day with a missing clock-out is corrected and certified, annual leave is previewed and approved, HR closes the period, downloads the CSV and publishes payslips. Payroll calculation is marked coming next.",
    color: P.amber,
    icon: "person",
    height: 520,
    scene: s,
  };
};
build.loop = 14;
export default build;
