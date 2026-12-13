// Shared helpers for the animated module cards in the README.
// Each module file exports a function that takes a kit and returns
// { slug, title, subtitle, color, icon, height, loop, scene }.
// Run `pnpm readme:modules` to write docs/readme/modules/<slug>.svg.

export const WIDTH = 1200;
// The scene is drawn inside translate(SCENE_X SCENE_Y) and may use
// SCENE_WIDTH by (height - SCENE_Y - 32) user units.
export const SCENE_X = 32;
export const SCENE_Y = 104;
export const SCENE_WIDTH = WIDTH - 2 * SCENE_X;

export const palette = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  faint: "#94a3b8",
  line: "#d5e0ef",
  panel: "#f4f7fc",
  blue: "#2563eb",
  teal: "#0d9488",
  sky: "#0284c7",
  indigo: "#4f46e5",
  green: "#16a34a",
  lineGreen: "#06c755",
  amber: "#d97706",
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

export const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

/**
 * Creates the animation helpers for one SVG. Percentages are of the loop.
 * Elements that use show/pre/win/custom carry class "a"; with reduced motion
 * they stop, "pre" (before-state) elements hide, and the rest show their
 * final state. So draw every element at its final position and animate
 * towards it.
 */
export function createKit(loop = 10) {
  const kf = new Map();
  const key = (name, body) => (
    kf.set(name, `@keyframes ${name}{${body}}`),
    name
  );
  const run = (name, extraClass = "") =>
    `class="a${extraClass ? ` ${extraClass}` : ""}" style="animation:${name} ${loop}s infinite"`;
  // Appear at a% and stay until b%.
  const show = (a, b = 92) =>
    run(
      key(
        `s${a}_${b}`.replace(/\./g, "_"),
        `0%,${a}%{opacity:0;transform:translateY(6px)}${a + 3}%,${b}%{opacity:1;transform:none}${b + 3}%,100%{opacity:0;transform:none}`,
      ),
    );
  // Visible until a%: the "before" state. Hidden with reduced motion.
  const pre = (a) =>
    run(
      key(
        `p${a}`.replace(/\./g, "_"),
        `0%,${a}%{opacity:1}${a + 2}%,98%{opacity:0}100%{opacity:1}`,
      ),
      "pre",
    );
  // Visible only between a% and b%. Hidden with reduced motion.
  const win = (a, b) =>
    run(
      key(
        `w${a}_${b}`.replace(/\./g, "_"),
        `0%,${a}%{opacity:0}${a + 2}%,${b}%{opacity:1}${b + 2}%,100%{opacity:0}`,
      ),
      "pre",
    );
  // Your own keyframes. Add "pre" as the third argument for before-states.
  const custom = (name, body, extraClass = "") =>
    run(key(name, body), extraClass);

  const t = (x, y, s, a = "") =>
    `<text x="${x}" y="${y}" ${a}>${esc(s)}</text>`;
  const pill = (x, y, w, h, fill, color, s, extra = "") =>
    `<g ${extra}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>${t(x + w / 2, y + h / 2 + 5, s, `font-size="14" font-weight="600" fill="${color}" text-anchor="middle"`)}</g>`;
  const card = (x, y, w, h, extra = "") =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="#fff" stroke="${palette.line}" ${extra}/>`;

  let seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const qr = (x, y, s, fg = palette.ink) => {
    const n = 9,
      c = s / n;
    const finder = (fx, fy) =>
      `<rect x="${x + fx * c}" y="${y + fy * c}" width="${3 * c}" height="${3 * c}" fill="${fg}"/><rect x="${x + (fx + 1) * c}" y="${y + (fy + 1) * c}" width="${c}" height="${c}" fill="#fff"/>`;
    let out =
      `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="#fff"/>` +
      finder(0, 0) +
      finder(6, 0) +
      finder(0, 6);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const inFinder =
          (i < 4 && j < 4) || (i > 4 && j < 4) || (i < 4 && j > 4);
        if (!inFinder && rnd() > 0.5)
          out += `<rect x="${(x + i * c).toFixed(1)}" y="${(y + j * c).toFixed(1)}" width="${c.toFixed(1)}" height="${c.toFixed(1)}" fill="${fg}"/>`;
      }
    return out;
  };

  const text = {
    muted: `font-size="14" fill="${palette.muted}"`,
    strong: `font-size="16" font-weight="600" fill="${palette.ink}"`,
  };

  return {
    loop,
    key,
    run,
    show,
    pre,
    win,
    custom,
    t,
    pill,
    card,
    qr,
    text,
    keyframes: () => [...kf.values()].join("\n"),
  };
}

export function renderCard(k, m) {
  const H = m.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${H}" width="${WIDTH}" height="${H}" role="img" aria-label="${esc(m.ariaLabel ?? `${m.title}: ${m.subtitle}`)}">
<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans Thai",sans-serif}
.bar{transform-box:fill-box;transform-origin:left center}
${k.keyframes()}
@media (prefers-reduced-motion:reduce){.a{animation:none!important}.pre{opacity:0}}
</style>
<rect x="1" y="1" width="${WIDTH - 2}" height="${H - 2}" rx="24" fill="#fff" stroke="#dbe4f0" stroke-width="2"/>
<rect x="32" y="26" width="48" height="48" rx="13" fill="${m.color}"/><g transform="translate(38 32) scale(1.2)" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[m.icon]}</g>
<text x="98" y="48" font-size="24" font-weight="700" fill="${palette.ink}">${esc(m.title)}</text>
<text x="98" y="74" font-size="16" fill="${palette.muted}">${esc(m.subtitle)}</text>
<g transform="translate(${SCENE_X} ${SCENE_Y})">${m.scene}</g>
</svg>
`;
}
