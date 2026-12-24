// Lays a recorded task beside its captions and writes a silent H.264 MP4.
// Captions are drawn by Chromium, so Thai vowels and tone marks stack correctly.
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const FPS = 30;
const INK = "#0f172a";
const BLUE = "#1d4ed8";

/** Where the app sits in each frame, and the viewport it is recorded at. */
export const SHAPES = {
  tall: {
    width: 1080,
    height: 1920,
    viewport: { width: 390, height: 690 },
    app: { x: 140, y: 456, w: 800, h: 1416 },
    radius: 40,
  },
  wide: {
    width: 1920,
    height: 1080,
    viewport: { width: 1280, height: 840 },
    app: { x: 584, y: 116, w: 1288, h: 846 },
    radius: 18,
  },
};

const page = (shape, css, body) => `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:${shape.width}px;height:${shape.height}px;background:#eaf1fb;color:${INK};
font-family:"Sukhumvit Set","Noto Sans Thai",sans-serif;position:relative;overflow:hidden}
${css}</style><body>${body}`;

const badge = (label, size, on, done) =>
  `<b style="flex:none;display:grid;place-items:center;width:${size}px;height:${size}px;border-radius:50%;font-size:${size * 0.55}px;
line-height:1;background:${done ? "#15803d" : on ? BLUE : "#cbd5e1"};color:#fff">${label}</b>`;

const appFrame = ({ app, radius }) =>
  `<div style="position:absolute;left:${app.x - 6}px;top:${app.y - 6}px;width:${app.w + 12}px;height:${app.h + 12}px;
border-radius:${radius + 6}px;background:#0f172a;box-shadow:0 30px 60px -24px rgb(15 23 42/.5)"></div>`;

/** The caption state for one step. */
function stepHtml(shape, { module, task }, steps, index) {
  const step = steps[index];
  const label = step.done ? "✓" : index + 1;
  if (shape === SHAPES.tall)
    return page(
      shape,
      "",
      `<div style="position:absolute;left:64px;right:64px;top:52px">
<div style="font-size:32px;font-weight:600;color:${BLUE}">${module}</div>
<div style="font-size:52px;font-weight:700;line-height:1.3;margin-top:2px">${task}</div>
<div style="display:flex;gap:10px;margin:18px 0 22px">${steps.map((_, i) => `<i style="flex:1;height:8px;border-radius:4px;background:${i <= index ? BLUE : "#cbd5e1"}"></i>`).join("")}</div>
<div style="display:flex;gap:24px;align-items:flex-start">${badge(label, 68, true, step.done)}
<div style="font-size:42px;font-weight:600;line-height:1.42;padding-top:3px">${step.text}</div></div></div>${appFrame(shape)}`,
    );
  return page(
    shape,
    "",
    `<div style="position:absolute;left:64px;width:470px;top:108px">
<div style="font-size:26px;font-weight:600;color:${BLUE}">${module}</div>
<div style="font-size:46px;font-weight:700;line-height:1.32;margin:4px 0 40px">${task}</div>
${steps
  .map(
    (s, i) =>
      `<div style="display:flex;gap:18px;margin-bottom:26px;opacity:${i > index ? 0.38 : i < index ? 0.62 : 1}">
${badge(s.done ? "✓" : i + 1, 46, i === index, s.done && i === index)}
<div style="font-size:${i === index ? 32 : 27}px;font-weight:${i === index ? 700 : 500};line-height:1.42;padding-top:2px">${s.text}</div></div>`,
  )
  .join("")}</div>${appFrame(shape)}`,
  );
}

/** The opening card: the module and its numbered tasks, one of them lit. */
function cardHtml(shape, module, tasks, lit) {
  const tall = shape === SHAPES.tall;
  return page(
    shape,
    `body{display:flex;flex-direction:column;justify-content:center;padding:0 ${tall ? 96 : 300}px;background:${INK};color:#fff}`,
    `<div style="font-size:${tall ? 38 : 34}px;font-weight:600;color:#93c5fd">Yongkit · วิธีใช้งาน</div>
<div style="font-size:${tall ? 88 : 92}px;font-weight:700;line-height:1.3;margin:6px 0 ${tall ? 56 : 44}px">${module}</div>
${tasks
  .map(
    (task, i) =>
      `<div style="display:flex;gap:28px;align-items:center;margin-bottom:${tall ? 34 : 24}px;opacity:${lit === undefined || lit === i ? 1 : 0.35}">
${badge(i + 1, tall ? 68 : 60, true)}<div style="font-size:${tall ? 48 : 44}px;font-weight:600;line-height:1.35">${task}</div></div>`,
  )
  .join("")}`,
  );
}

const maskHtml = ({ app, radius }) =>
  `<body style="margin:0;background:#000;width:${app.w}px;height:${app.h}px"><div style="width:100%;height:100%;background:#fff;border-radius:${radius}px"></div>`;

async function draw(browser, html, width, height, path) {
  const tab = await browser.newPage({ viewport: { width, height } });
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready);
  const overflow = await tab.evaluate(
    () => document.body.scrollHeight - document.body.clientHeight,
  );
  if (overflow > 2) throw new Error(`Caption does not fit: ${path}`);
  await tab.screenshot({ path });
  await tab.close();
}

const ffmpeg = (args) =>
  exec("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 26 });
const X264 = [
  ...["-c:v", "libx264", "-preset", "medium", "-crf", "21"],
  ...["-pix_fmt", "yuv420p", "-r", String(FPS), "-video_track_timescale"],
  ...["15360", "-movflags", "+faststart", "-an"],
];
const held = (rows) =>
  [
    "ffconcat version 1.0",
    ...rows.map(
      ({ file, seconds }) =>
        `file '${resolve(file)}'\nduration ${Math.max(seconds, 0.001).toFixed(4)}`,
    ),
    `file '${resolve(rows.at(-1).file)}'`,
  ].join("\n");

/** One task's clip: `dir` holds its frames and gets its captions. */
export async function filmTask(browser, shapeName, titles, dir) {
  const shape = SHAPES[shapeName];
  const { frames, end, steps } = JSON.parse(
    readFileSync(join(dir, "meta.json"), "utf8"),
  );
  const start = frames[0].t;
  await Promise.all([
    draw(browser, maskHtml(shape), shape.app.w, shape.app.h, `${dir}/mask.png`),
    ...steps.map((_, i) =>
      draw(
        browser,
        stepHtml(shape, titles, steps, i),
        shape.width,
        shape.height,
        `${dir}/step-${i}.png`,
      ),
    ),
  ]);
  writeFileSync(
    join(dir, "app.txt"),
    held(
      frames.map((f, i) => ({
        file: f.file,
        seconds: (frames[i + 1]?.t ?? end) - f.t,
      })),
    ),
  );
  writeFileSync(
    join(dir, "captions.txt"),
    held(
      steps.map((s, i) => ({
        file: `${dir}/step-${i}.png`,
        seconds: (steps[i + 1]?.at ?? end) - (i === 0 ? start : s.at),
      })),
    ),
  );
  const { app } = shape;
  const out = join(dir, "clip.mp4");
  await ffmpeg([
    ...["-f", "concat", "-safe", "0", "-i", join(dir, "captions.txt")],
    ...["-f", "concat", "-safe", "0", "-i", join(dir, "app.txt")],
    ...["-loop", "1", "-i", join(dir, "mask.png")],
    "-filter_complex",
    [
      `[0:v]fps=${FPS},format=rgba[c]`,
      `[1:v]fps=${FPS},scale=${app.w}:${app.h}:flags=lanczos,format=rgba[a]`,
      `[2:v]format=gray,fps=${FPS}[m]`,
      `[a][m]alphamerge[r]`,
      `[c][r]overlay=${app.x}:${app.y}:eof_action=repeat,fade=t=in:d=0.25,format=yuv420p`,
    ].join(";"),
    ...["-t", (end - start).toFixed(3), ...X264, out],
  ]);
  return { out, seconds: end - start };
}

/** Joins a module's task clips, with the numbered task list before each one. */
export async function joinModule(browser, shapeName, module, clips, dir, out) {
  const shape = SHAPES[shapeName];
  const tasks = clips.map((clip) => clip.task);
  const parts = await Promise.all(
    clips.map(async (clip, i) => {
      const card = join(dir, `card-${i}`);
      await draw(
        browser,
        cardHtml(shape, module, tasks, i),
        shape.width,
        shape.height,
        `${card}.png`,
      );
      await ffmpeg([
        ...["-loop", "1", "-t", i === 0 ? "2.6" : "1.6", "-i", `${card}.png`],
        ...["-vf", `fps=${FPS},fade=t=in:d=0.25`, ...X264, `${card}.mp4`],
      ]);
      return [`${card}.mp4`, clip.file];
    }),
  );
  const list = join(dir, "module.txt");
  writeFileSync(
    list,
    parts
      .flat()
      .map((file) => `file '${resolve(file)}'`)
      .join("\n"),
  );
  await ffmpeg([
    ...["-f", "concat", "-safe", "0", "-i", list, "-c", "copy"],
    ...["-movflags", "+faststart", out],
  ]);
}
