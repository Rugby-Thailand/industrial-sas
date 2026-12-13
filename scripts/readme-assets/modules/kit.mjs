// Shared helpers for the animated module cards in the README.
// Each module's default export takes a kit from createKit() and returns
// { title, subtitle, color, icon, height, scene }. build.mjs renders it with
// renderCard and writes docs/readme/modules/<slug>.svg (`pnpm readme:modules`).
//
// The cards are shown through <img>, so they animate with CSS keyframes only.
// Draw every element in its final state and animate towards it with show,
// pre, win, press or custom. With reduced motion every animation stops and
// "pre" (before-state) elements hide. Never put a CSS-animated transform on an
// element that also has a transform attribute: place copies with <use x y>.

export const LOOP = 14;
const WIDTH = 1200;
// The scene is drawn inside translate(SCENE_X SCENE_Y) and may use
// WIDTH - 2 * SCENE_X by (height - SCENE_Y - 32) user units.
const SCENE_X = 32;
const SCENE_Y = 104;

export const palette = {
  ink: "#0f172a",
  body: "#334155",
  slate: "#475569",
  muted: "#64748b",
  faint: "#94a3b8",
  line: "#d5e0ef",
  track: "#e2e8f0",
  panel: "#f4f7fc",
  grayBg: "#f1f5f9",
  blue: "#2563eb",
  blueInk: "#1d4ed8",
  teal: "#0d9488",
  tealInk: "#0f766e",
  sky: "#0284c7",
  skyBg: "#e0f2fe",
  skyInk: "#0369a1",
  indigo: "#4f46e5",
  indigoBg: "#e0e7ff",
  indigoInk: "#4338ca",
  green: "#16a34a",
  greenBg: "#dcfce7",
  greenInk: "#15803d",
  lineGreen: "#06c755",
  amber: "#d97706",
  amberBg: "#fef3c7",
  amberInk: "#b45309",
  red: "#dc2626",
};

export const icons = {
  cube: '<path d="M15 6L23 10.5V19.5L15 24L7 19.5V10.5Z M7 10.5L15 15L23 10.5 M15 15V24"/>',
  box: '<path d="M7 12h16v10H7z M9 8h12l2 4H7z M13 12v4h4v-4"/>',
  qr: '<path d="M7 7h6v6H7z M17 7h6v6h-6z M7 17h6v6H7z M17 17h2 M21 17v2 M17 21h6"/>',
  cart: '<path d="M5 8h3l2.6 10h10l2.2-7H9"/><circle cx="12" cy="22" r="1.4"/><circle cx="20" cy="22" r="1.4"/>',
  chat: '<path d="M7 9a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6l-4 3.5V19a3 3 0 0 1-3-3z"/>',
  person:
    '<circle cx="15" cy="11" r="3.6"/><path d="M8 23c0-4 3-6.2 7-6.2s7 2.2 7 6.2"/>',
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

// Rounds to at most one decimal and drops a trailing ".0".
const n = (v) => String(Math.round(v * 10) / 10);
const attrs = (extra) => (extra ? ` ${extra}` : "");

/**
 * Creates the helpers for one card. Animation percentages are of the loop.
 */
export function createKit(loop = LOOP) {
  const kf = new Map();
  const defs = new Map();
  const fonts = new Map();

  // Adds keyframes and returns the attributes that run them.
  const custom = (name, body, extraClass = "") => {
    kf.set(name, `@keyframes ${name}{${body}}`);
    return `class="a${extraClass ? ` ${extraClass}` : ""}" style="animation:${name} ${loop}s infinite"`;
  };
  const id = (s) => s.replace(/\./g, "_");
  // Appear at a% and stay until b%.
  const show = (a, b = 92) =>
    custom(
      id(b === 92 ? `s${n(a)}` : `s${n(a)}_${n(b)}`),
      `0%,${n(a)}%{opacity:0;transform:translateY(6px)}${n(a + 3)}%,${n(b)}%{opacity:1;transform:none}${n(b + 3)}%,to{opacity:0}`,
    );
  // Visible until a%: the "before" state. Hidden with reduced motion.
  const pre = (a) =>
    custom(
      id(`p${n(a)}`),
      `0%,${n(a)}%{opacity:1}${n(a + 2)}%,98%{opacity:0}to{opacity:1}`,
      "pre",
    );
  // Visible only between a% and b%. Hidden with reduced motion.
  const win = (a, b) =>
    custom(
      id(`w${n(a)}_${n(b)}`),
      `0%,${n(a)}%{opacity:0}${n(a + 2)}%,${n(b)}%{opacity:1}${n(b + 2)}%,to{opacity:0}`,
      "pre",
    );
  // A button flashes as it is pressed at a%.
  const press = (a) =>
    custom(
      id(`k${n(a)}`),
      `0%,${n(a)}%{opacity:1}${n(a + 1.5)}%{opacity:.55}${n(a + 3.5)}%,to{opacity:1}`,
    );

  // Markup drawn once in <defs> and placed with <use>.
  const def = (key, markup) => {
    if (!defs.has(key)) defs.set(key, { id: `d${defs.size}`, markup });
    return defs.get(key).id;
  };

  const mid = 'text-anchor="middle"';
  const end = 'text-anchor="end"';
  // Text style as a shared CSS class. A text-anchor passed as extra joins it.
  const font = (size, fill, weight = 400, extra = "") => {
    let rule = `font-size:${size}px;fill:${fill}`;
    if (weight !== 400) rule += `;font-weight:${weight}`;
    if (extra === mid || extra === end) {
      rule += `;text-anchor:${extra === mid ? "middle" : "end"}`;
      extra = "";
    }
    if (!fonts.has(rule)) fonts.set(rule, `f${fonts.size}`);
    return `class="${fonts.get(rule)}"${attrs(extra)}`;
  };
  // Joins the class attributes of font() and an animation into one.
  const merge = (a) => {
    const classes = [];
    const rest = a
      .replace(/\s*class="([^"]*)"/g, (_, cls) => (classes.push(cls), ""))
      .trim();
    return [classes.length ? `class="${classes.join(" ")}"` : "", rest]
      .filter(Boolean)
      .join(" ");
  };
  const t = (x, y, s, a = "") =>
    `<text x="${n(x)}" y="${n(y)}"${attrs(merge(a))}>${esc(s)}</text>`;
  const pill = (x, y, w, h, fill, color, s, extra = "", size = 14) => {
    const body = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(h / 2)}" fill="${fill}"/>${t(x + w / 2, y + h / 2 + size * 0.35, s, font(size, color, 600, mid))}`;
    return extra ? `<g ${extra}>${body}</g>` : body;
  };
  const comingNext = (x, y, extra = "") =>
    pill(
      x,
      y,
      100,
      24,
      palette.amberBg,
      palette.amberInk,
      "Coming next",
      extra,
      13,
    );
  const card = (x, y, w, h, extra = "") =>
    `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="12" fill="#fff" stroke="${palette.line}"${attrs(extra)}/>`;
  const check = (cx, cy, s = 1, color = "#fff") =>
    `<path d="M${n(cx - 5 * s)} ${n(cy)}l${n(3.5 * s)} ${n(3.5 * s)} ${n(6.5 * s)}-${n(7 * s)}" fill="none" stroke="${color}" stroke-width="${n(2.2 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  // A filled circle with a white check.
  const done = (cx, cy, r, fill) =>
    `<circle cx="${n(cx)}" cy="${n(cy)}" r="${r}" fill="${fill}"/>${check(cx, cy, (r + 4) / 17)}`;

  // A 9×9 QR-like pattern, the same for the same seed.
  const qr = (x, y, s, seed, fg = palette.ink) => {
    let h = 2166136261;
    for (const ch of String(seed))
      h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    let r = h % 233280;
    const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
    const grid = Array.from({ length: 9 }, () => Array(9).fill(false));
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 9; j++) {
        const fi = i < 4 ? 0 : i > 4 ? 6 : -1;
        const fj = j < 4 ? 0 : j > 4 ? 6 : -1;
        const finder = fi >= 0 && fj >= 0 && !(fi === 6 && fj === 6);
        if (!finder) grid[j][i] = rnd() > 0.5;
        else {
          const [u, v] = [i - fi, j - fj];
          grid[j][i] =
            u >= 0 && v >= 0 && u < 3 && v < 3 && !(u === 1 && v === 1);
        }
      }
    let d = "";
    grid.forEach((row, j) => {
      for (let i = 0; i < 9; i++) {
        if (!row[i]) continue;
        let len = 1;
        while (row[i + len]) len++;
        d += `M${i} ${j}h${len}v1h-${len}z`;
        i += len;
      }
    });
    const ref = def(`qr ${seed}`, `<path id="@" d="${d}"/>`);
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(s)}" height="${n(s)}" fill="#fff"/><use href="#${ref}" transform="translate(${n(x)} ${n(y)}) scale(${Math.round((s / 9) * 1000) / 1000})" fill="${fg}"/>`;
  };

  // Isometric projection: x runs right-down, y left-down, z up, S px per unit.
  const iso = (S, ox = 0, oy = 0) => {
    const rel = (x, y, z = 0) => [(x - y) * 0.866 * S, ((x + y) / 2 - z) * S];
    const at = (x, y, z = 0) => {
      const [a, b] = rel(x, y, z);
      return [ox + a, oy + b];
    };
    const pts = (list, p = at) =>
      list
        .map((q) =>
          p(...q)
            .map(n)
            .join(","),
        )
        .join(" ");
    const poly = (list, fill, stroke, extra = "") =>
      `<polygon points="${pts(list)}" fill="${fill}" stroke="${stroke}" stroke-linejoin="round"${attrs(extra)}/>`;
    // A box with its top, left and right faces. Same-sized boxes share one def.
    const box = (x, y, z, w, d, h, [top, left, right], stroke, extra = "") => {
      const face = (list, fill) =>
        `<polygon points="${pts(list, rel)}" fill="${fill}"/>`;
      const ref = def(
        `box ${S} ${w} ${d} ${h} ${top} ${left} ${right} ${stroke}`,
        `<g id="@" stroke="${stroke}" stroke-linejoin="round">${face(
          [
            [0, 0, h],
            [w, 0, h],
            [w, d, h],
            [0, d, h],
          ],
          top,
        )}${face(
          [
            [0, d, 0],
            [w, d, 0],
            [w, d, h],
            [0, d, h],
          ],
          left,
        )}${face(
          [
            [w, 0, 0],
            [w, d, 0],
            [w, d, h],
            [w, 0, h],
          ],
          right,
        )}</g>`,
      );
      const [ux, uy] = at(x, y, z);
      return `<use href="#${ref}" x="${n(ux)}" y="${n(uy)}"${attrs(extra)}/>`;
    };
    return { at, poly, box };
  };

  return {
    n,
    mid,
    end,
    font,
    show,
    pre,
    win,
    press,
    custom,
    t,
    pill,
    comingNext,
    card,
    check,
    done,
    qr,
    iso,
    styles: () =>
      [
        ...[...fonts].map(([rule, cls]) => `.${cls}{${rule}}`),
        ...kf.values(),
      ].join("\n"),
    defs: () =>
      [...defs.values()]
        .map(({ id: ref, markup }) => markup.replace('id="@"', `id="${ref}"`))
        .join(""),
  };
}

export function renderCard(k, m) {
  const H = m.height;
  const defs = k.defs();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${H}" width="${WIDTH}" height="${H}" role="img" aria-label="${esc(m.title)}">
<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans Thai",sans-serif}
.bar{transform-box:fill-box;transform-origin:left center}
${k.styles()}
@media (prefers-reduced-motion:reduce){.a{animation:none!important}.pre{opacity:0}}
</style>
${defs ? `<defs>${defs}</defs>\n` : ""}<rect x="1" y="1" width="${WIDTH - 2}" height="${H - 2}" rx="24" fill="#fff" stroke="#dbe4f0" stroke-width="2"/>
<rect x="32" y="26" width="48" height="48" rx="13" fill="${m.color}"/><g transform="translate(38 32) scale(1.2)" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[m.icon]}</g>
<text x="98" y="48" font-size="24" font-weight="700" fill="${palette.ink}">${esc(m.title)}</text>
<text x="98" y="74" font-size="16" fill="${palette.muted}">${esc(m.subtitle)}</text>
<g transform="translate(${SCENE_X} ${SCENE_Y})">${m.scene}</g>
</svg>
`;
}
