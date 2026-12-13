// Turns screencast frames into a framed, looping animated WebP.
// Needs ffmpeg and img2webp (`brew install ffmpeg webp`).
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const BRAND = "linear-gradient(135deg,#f5f9ff 0%,#dfeafc 55%,#d4e3fb 100%)";

/** Frame layouts. Content keeps the recorded viewport's aspect ratio. */
export const STAGES = {
  desktop: { width: 1600, pad: 56, bar: 40, radius: 14 },
  card: { width: 1000, pad: 34, bar: 28, radius: 10 },
  phone: {
    width: 720,
    height: 1200,
    phoneHeight: 1120,
    bezel: 16,
    radius: 46,
    status: 44,
  },
};
const BEZEL = "#0f172a";

function layout(kind, viewport) {
  const s = STAGES[kind];
  if (kind === "phone") {
    // The screen holds a status bar, then the app at the recorded aspect ratio.
    const sh = s.phoneHeight - 2 * s.bezel;
    const ch = sh - s.status;
    const cw = Math.round((ch * viewport.width) / viewport.height / 2) * 2;
    const sx = Math.round((s.width - cw) / 2);
    const sy = Math.round((s.height - s.phoneHeight) / 2) + s.bezel;
    return { ...s, cw, ch, sh, sx, sy, x: sx, y: sy + s.status };
  }
  const cw = s.width - 2 * s.pad;
  const ch = Math.round((cw * viewport.height) / viewport.width / 2) * 2;
  return {
    ...s,
    cw,
    ch,
    height: ch + 2 * s.pad + s.bar,
    x: s.pad,
    y: s.pad + s.bar,
  };
}

function stageHtml(kind, l, title) {
  const font = `'Helvetica Neue',Helvetica,Arial,sans-serif`;
  if (kind === "phone")
    return `<body style="margin:0;width:${l.width}px;height:${l.height}px;background:${BRAND};font-family:${font}">
<div style="position:absolute;left:${l.sx - l.bezel}px;top:${l.sy - l.bezel}px;width:${l.cw + 2 * l.bezel}px;height:${l.sh + 2 * l.bezel}px;
border-radius:${l.radius + l.bezel}px;background:${BEZEL};box-shadow:0 30px 60px -20px rgb(15 23 42/.45),0 0 0 1.5px #334155 inset"></div>
<div style="position:absolute;left:${l.sx}px;top:${l.sy}px;width:${l.cw}px;height:${l.sh}px;border-radius:${l.radius}px;background:#fff">
${statusBar(l)}</div></body>`;
  return `<body style="margin:0;width:${l.width}px;height:${l.height}px;background:${BRAND};font-family:${font}">
<div style="position:absolute;left:${l.x}px;top:${l.y - l.bar}px;width:${l.cw}px;height:${l.ch + l.bar}px;border-radius:${l.radius}px;
background:#fff;box-shadow:0 40px 80px -30px rgb(15 23 42/.42),0 0 0 1px rgb(15 23 42/.08)">
<div style="height:${l.bar}px;display:flex;align-items:center;gap:${l.bar / 5}px;padding:0 ${l.bar / 2.4}px;border-bottom:1px solid #e5e9f0;background:#f8fafc;border-radius:${l.radius}px ${l.radius}px 0 0">
${["#ff5f57", "#febc2e", "#28c840"].map((c) => `<i style="width:${l.bar / 3.3}px;height:${l.bar / 3.3}px;border-radius:50%;background:${c}"></i>`).join("")}
<span style="margin:0 auto;padding:${l.bar / 10}px ${l.bar / 1.5}px;border-radius:999px;background:#eef2f7;color:#64748b;font-size:${l.bar / 2.9}px">${title}</span>
<i style="width:${l.bar}px"></i></div></div></body>`;
}

// A made-up status bar, so the app header sits below the screen's rounded corners.
function statusBar(l) {
  const h = l.status;
  const icon = (w, body) =>
    `<svg width="${(w * h) / 30}" height="${(12 * h) / 30}" viewBox="0 0 ${w} 12" fill="${BEZEL}">${body}</svg>`;
  const signal = icon(
    18,
    [0, 1, 2, 3]
      .map(
        (i) =>
          `<rect x="${i * 5}" y="${9 - i * 3}" width="3" height="${3 + i * 3}" rx="1"/>`,
      )
      .join(""),
  );
  const wifi = icon(
    16,
    `<path d="M8 11.6 5.7 9.3a3.3 3.3 0 0 1 4.6 0Z"/><path d="M3.2 6.8a6.8 6.8 0 0 1 9.6 0l-1.4 1.4a4.8 4.8 0 0 0-6.8 0Z"/><path d="M.6 4.2a10.5 10.5 0 0 1 14.8 0L14 5.6a8.5 8.5 0 0 0-12 0Z"/>`,
  );
  const battery = icon(
    26,
    `<rect x=".6" y=".6" width="21.8" height="10.8" rx="3.2" fill="none" stroke="${BEZEL}" stroke-width="1.1" opacity=".4"/><rect x="2.2" y="2.2" width="15" height="7.6" rx="1.8"/><path d="M24 4.2v3.6a1.9 1.9 0 0 0 0-3.6Z" opacity=".45"/>`,
  );
  return `<div style="height:${h}px;display:flex;align-items:center;justify-content:space-between;padding:0 ${l.radius * 0.72}px;
color:${BEZEL};font-weight:600;font-size:${h * 0.4}px;letter-spacing:.01em"><span>10:24</span>
<span style="display:flex;align-items:center;gap:${h * 0.13}px">${signal}${wifi}${battery}</span></div>`;
}

// White where the clip shows. Its top edge meets the window bar or the status bar,
// so only the bottom corners are rounded.
function maskHtml(l) {
  return `<body style="margin:0;background:#000;width:${l.cw}px;height:${l.ch}px"><div style="width:100%;height:100%;background:#fff;border-radius:0 0 ${l.radius}px ${l.radius}px"></div></body>`;
}

function rgb(file) {
  return execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 1 << 26 },
  );
}

// Fails when the clip covers the frame: just outside the clip's rounded bottom
// corners and its edges, a composed frame must look exactly like the empty stage.
function verifyComposite(frame, stage, l) {
  const [a, b] = [rgb(frame), rgb(stage)];
  const { x, y, cw, ch } = l;
  const [mx, my] = [x + Math.round(cw / 2), y + Math.round(ch / 2)];
  const points = {
    "bottom-left corner": [x + 1, y + ch - 2],
    "bottom-right corner": [x + cw - 2, y + ch - 2],
    "left edge": [x - 2, my],
    "right edge": [x + cw + 1, my],
    "bottom edge": [mx, y + ch + 1],
  };
  for (const [name, [px, py]] of Object.entries(points)) {
    const i = (py * l.width + px) * 3;
    const diff = Math.max(
      ...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c])),
    );
    if (diff > 10)
      throw new Error(
        `The clip covers the frame at its ${name} (${px}, ${py}): check the mask and layout in encode.mjs.`,
      );
  }
}

async function renderPng(browser, html, width, height, path) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(html);
  await page.screenshot({ path });
  await page.close();
}

/**
 * frames: [{file, t}] from record(); end: wall-clock seconds when the scene ended.
 * Writes `${out}.webp` and returns its size in bytes.
 */
export async function encode(
  browser,
  {
    dir,
    frames,
    end,
    viewport,
    kind,
    title,
    out,
    fps = 20,
    quality = 80,
    fade = 0.5,
  },
) {
  const l = layout(kind, viewport);
  await renderPng(
    browser,
    stageHtml(kind, l, title),
    l.width,
    l.height,
    join(dir, "stage.png"),
  );
  await renderPng(browser, maskHtml(l), l.cw, l.ch, join(dir, "mask.png"));

  // Constant frame rate: hold each screencast frame until the next one.
  const t0 = frames[0].t;
  const list = frames.map((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    return `file '${resolve(f.file)}'\nduration ${Math.max(next - f.t, 0.001).toFixed(4)}`;
  });
  list.push(`file '${resolve(frames.at(-1).file)}'`);
  writeFileSync(join(dir, "list.txt"), list.join("\n"));
  const length = end - t0;

  const png = join(dir, "png");
  rmSync(png, { recursive: true, force: true });
  mkdirSync(png);
  const filter = [
    `[0:v]fps=${fps},scale=${l.cw}:${l.ch}:flags=lanczos,format=rgba,split[v][first]`,
    `[first]trim=end_frame=1,loop=loop=${Math.ceil(fade * fps)}:size=1,setpts=N/${fps}/TB[f]`,
    `[v][f]xfade=transition=fade:duration=${fade}:offset=${(length - fade).toFixed(3)}[x]`,
    `[2:v]format=gray,scale=${l.cw}:${l.ch}[m]`,
    `[x][m]alphamerge[c]`,
    `[1:v][c]overlay=${l.x}:${l.y}:shortest=1,format=rgb24`,
  ].join(";");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    join(dir, "list.txt"),
    "-loop",
    "1",
    "-i",
    join(dir, "stage.png"),
    "-loop",
    "1",
    "-i",
    join(dir, "mask.png"),
    "-filter_complex",
    filter,
    "-t",
    length.toFixed(3),
    join(png, "%05d.png"),
  ]);

  const pngs = readdirSync(png)
    .sort()
    .map((f) => join(png, f));
  verifyComposite(pngs[0], join(dir, "stage.png"), l);
  writeFileSync(`${out}.layout.json`, JSON.stringify(l));
  execFileSync(
    "img2webp",
    [
      "-loop",
      "0",
      "-lossy",
      "-q",
      String(quality),
      "-m",
      "6",
      "-kmin",
      "9",
      "-kmax",
      "10",
      "-d",
      String(Math.round(1000 / fps)),
      ...pngs,
      "-o",
      `${out}.webp`,
    ],
    { maxBuffer: 1 << 26 },
  );
  writeFileSync(
    `${out}.poster.png`,
    readFileSync(pngs[Math.floor(pngs.length * 0.6)]),
  );
  return statSync(`${out}.webp`).size;
}
