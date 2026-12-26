/**
 * Opens the bench in a headless browser. It starts and stops its own server.
 *
 *   node scripts/storage-map-preview/capture.mjs actions
 *   node scripts/storage-map-preview/capture.mjs speed
 *   node scripts/storage-map-preview/capture.mjs pictures <folder>
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const [task = "actions", folder] = process.argv.slice(2);
const BUILDINGS = ["hall", "fg1", "pd", "sb", "racks", "odd", "big"];
const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844, touch: true },
  { width: 844, height: 390, touch: true },
  { width: 820, height: 1180, touch: true },
];

const server = await createServer({
  configFile: join(here, "vite.config.mjs"),
  // Any free port, so it works next to an open preview.
  server: { port: 0, strictPort: false },
  logLevel: "error",
});
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({
  args: [
    "--use-angle=metal",
    "--enable-gpu",
    // Otherwise a fast frame waits for the screen and cannot be measured.
    ...(task === "speed"
      ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"]
      : []),
  ],
});

async function open(query, { width, height, touch = false, scale = 1 }) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: scale,
    // Turns at once instead of flying there, so each frame can be counted.
    reducedMotion: task === "speed" ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    console.error(`${query}: ${error.message}`);
    process.exitCode = 1;
  });
  await page.goto(`${base}?${query}`);
  await page.waitForFunction(() => window.__bench?.readyMs > 0);
  await page.waitForTimeout(150);
  return page;
}

/* ---------- Speed ---------- */

async function speed() {
  for (const building of ["hall", "odd", "big"]) {
    const ready = [];
    let page;
    for (let i = 0; i < 5; i++) {
      await page?.context().close();
      page = await open(`building=${building}&bare=1`, {
        ...SIZES[0],
        scale: 2,
      });
      ready.push(await page.evaluate(() => window.__bench.readyMs));
    }
    const result = await page.evaluate(async () => {
      const { map, layout } = window.__bench;
      const canvas = document.querySelector("canvas[role=application]");
      const gl = canvas.getContext("webgl2");
      const pixel = new Uint8Array(4);
      /** Milliseconds for each frame, until the graphics card is done. */
      const frames = async (count, change) => {
        const times = [];
        let last = performance.now();
        for (let i = 0; i < count; i++) {
          change(i);
          await new Promise(requestAnimationFrame);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          const now = performance.now();
          times.push(now - last);
          last = now;
        }
        // The first ones wake up the graphics card.
        return times.slice(count / 4).sort((a, b) => a - b);
      };
      const at = (times, share) =>
        +times[Math.floor(times.length * share)].toFixed(1);
      // Somebody moved the map, so it turns without fitting it again.
      map.zoomBy(1);
      const turning = await frames(400, () => map.rotateBy(0.5));
      const script = +map.inspect().frameMs.toFixed(1);
      const selecting = await frames(40, (i) =>
        map.select([layout.places[i % layout.places.length].code]),
      );
      const { boxes, quality } = map.inspect();
      return {
        turning: at(turning, 0.5),
        turningSlowest5percent: at(turning, 0.95),
        script,
        selecting: at(selecting, 0.5),
        boxes,
        quality,
      };
    });
    ready.sort((a, b) => a - b);
    console.log(building, { ready: Math.round(ready[2]), ...result });
    await page.context().close();
  }
}

/* ---------- Every pointer, touch and key action ---------- */

const events = (page, name) =>
  page.evaluate(
    (wanted) => window.__bench.events.filter(([n]) => n === wanted),
    name,
  );
const forget = (page) =>
  page.evaluate(() => {
    window.__bench.events.length = 0;
  });
/** Where a place is in the window. */
async function placeOn(page, code) {
  const at = await page.evaluate(
    (c) => window.__bench.map.inspect().at(c),
    code,
  );
  const box = await page.getByRole("application").boundingBox();
  return [box.x + at[0], box.y + at[1] + 2];
}
const atOf = (page, code) =>
  page.evaluate((c) => window.__bench.map.inspect().at(c), code);
const settle = (page) => page.waitForTimeout(750);
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

async function mouse() {
  const page = await open("building=fg1", SIZES[0]);
  const code = "FG1-R05";
  const [x, y] = await placeOn(page, code);

  await page.mouse.move(x, y);
  assert.equal((await events(page, "hover")).at(-1)[1], code, "hover");
  await page.mouse.click(x, y);
  assert.equal((await events(page, "pick")).at(-1)[1], code, "click");
  await page.getByText(/FG1-R05: 0 of/).waitFor({ state: "attached" });

  const other = await placeOn(page, "FG1-R06");
  await page.keyboard.down("Meta");
  await page.mouse.click(...other);
  await page.keyboard.up("Meta");
  assert.equal(
    (await events(page, "pick")).at(-1)[2].additive,
    true,
    "a modifier key adds",
  );
  await page.getByRole("button", { name: "Route" }).click();
  await page.getByRole("button", { name: /Hide route/ }).click();

  let before = await atOf(page, code);
  await page.mouse.move(700, 850);
  await page.mouse.down();
  await page.mouse.move(760, 830, { steps: 4 });
  await page.mouse.up();
  let after = await atOf(page, code);
  assert.ok(far(before, after) > 30, "a drag moves the map");

  before = after;
  await page.mouse.down({ button: "right" });
  await page.mouse.move(860, 830, { steps: 4 });
  await page.mouse.up({ button: "right" });
  after = await atOf(page, code);
  assert.ok(far(before, after) > 30, "a right drag turns the map");

  const [wx, wy] = await placeOn(page, code);
  await page.mouse.move(wx, wy);
  const apart = async () =>
    far(await atOf(page, code), await atOf(page, "FG1-R08"));
  const small = await apart();
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(150);
  assert.ok((await apart()) > small * 1.2, "the wheel zooms in");
  assert.ok(
    far([wx, wy], await placeOn(page, code)) < 12,
    "and keeps the point under the pointer",
  );

  await page.getByRole("button", { name: "Show the whole floor" }).click();
  await settle(page);
  const whole = await apart();
  for (const [name, check] of [
    ["Zoom in", (now) => now > whole * 1.3],
    ["Zoom out", (now) => now < whole * 1.1],
  ]) {
    await page.getByRole("button", { name }).click();
    await settle(page);
    assert.ok(check(await apart()), name);
  }
  before = await atOf(page, code);
  await page.getByRole("button", { name: "Turn the map" }).click();
  await settle(page);
  assert.ok(far(before, await atOf(page, code)) > 10, "turn");
  await page.getByRole("button", { name: "Show the whole floor" }).click();
  await settle(page);

  const target = await placeOn(page, "FG1-R08");
  await page.mouse.dblclick(...target);
  await settle(page);
  const map = await page.getByRole("application").boundingBox();
  const middle = [map.x + map.width / 2, map.y + map.height / 2];
  assert.ok(
    far(await placeOn(page, "FG1-R08"), middle) < 130,
    "a double click flies to the spot",
  );
  await page.context().close();
}

async function pallets() {
  const page = await open("building=fg1", SIZES[0]);
  const [x, y] = await placeOn(page, "FG1-L05");
  await page.mouse.click(x, y);
  const [tx, ty] = await placeOn(page, "FG1-R05");
  await forget(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move((x + tx) / 2, (y + ty) / 2, { steps: 3 });
  await page.mouse.move(tx, ty, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  let drops = await events(page, "drop");
  assert.equal(drops.length, 1, "Escape ends the drag once");
  assert.equal(drops[0][3], null, "and moves nothing");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps: 6 });
  await page.mouse.up();
  drops = await events(page, "drop");
  assert.deepEqual(drops.at(-1).slice(2), ["FG1-L05", "FG1-R05"], "drop");
  assert.equal((await events(page, "dragStart")).length, 2);
  await page.mouse.click(tx, ty);
  await page.getByText(/FG1-R05: 1 of/).waitFor({ state: "attached" });
  await page.context().close();
}

async function tools() {
  const page = await open("building=fg1&view=2d", SIZES[0]);
  const measure = page.getByRole("button", { name: "Measure" });
  await measure.click();
  const [ax, ay] = await placeOn(page, "FG1-R05");
  const [bx, by] = await placeOn(page, "FG1-R06");
  await page.mouse.click(ax, ay);
  await page.mouse.click(bx, by);
  await page.getByText(/^\d+\.\d\d m$/).waitFor();
  await measure.click();
  await page.getByRole("button", { name: "Select several spots" }).click();
  await page.mouse.move(ax - 60, ay - 40);
  await page.mouse.down();
  await page.mouse.move(bx + 30, by + 40, { steps: 5 });
  await page.mouse.up();
  assert.deepEqual(
    (await events(page, "area")).at(-1)[1].slice().sort(),
    ["FG1-R05", "FG1-R06"],
    "a box selects",
  );
  await page.context().close();
}

async function keys() {
  const page = await open("building=hall&view=2d", SIZES[0]);
  await page.getByRole("application").focus();
  const code = "F1-L20-6";
  await page.mouse.click(...(await placeOn(page, code)));
  for (const [key, expected] of [
    ["ArrowUp", "F1-L20-7"],
    ["ArrowDown", code],
    ["ArrowRight", "F1-L19-6"],
    ["ArrowLeft", code],
  ]) {
    await page.keyboard.press(key);
    assert.equal((await events(page, "pick")).at(-1)[1], expected, key);
  }
  const apart = async () =>
    far(await atOf(page, code), await atOf(page, "F1-L20-7"));
  const start = await apart();
  await page.keyboard.press("+");
  await page.waitForTimeout(100);
  const near = await apart();
  assert.ok(near > start * 1.1, "plus");
  await page.keyboard.press("-");
  await page.waitForTimeout(100);
  assert.ok((await apart()) < near * 0.9, "minus");
  await page.keyboard.press("Enter");
  await settle(page);
  assert.ok((await apart()) > start * 1.5, "Enter flies to the spot");
  await page.context().close();
}

async function touch() {
  const page = await open("building=fg1", SIZES[1]);
  const code = "FG1-R05";
  const [x, y] = await placeOn(page, code);
  await page.touchscreen.tap(x, y);
  assert.equal((await events(page, "pick")).at(-1)[1], code, "tap");
  const device = await page.context().newCDPSession(page);
  const send = (type, points) =>
    device.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })),
    });
  const apart = async () =>
    far(await atOf(page, code), await atOf(page, "FG1-R08"));

  let before = await atOf(page, code);
  await send("touchStart", [[200, 700]]);
  for (let i = 1; i <= 5; i++) await send("touchMove", [[200 + i * 10, 700]]);
  await send("touchEnd", []);
  await page.waitForTimeout(100);
  assert.ok(far(before, await atOf(page, code)) > 25, "one finger moves");

  const small = await apart();
  await send("touchStart", [
    [160, 600],
    [220, 600],
  ]);
  for (let i = 1; i <= 6; i++)
    await send("touchMove", [
      [160 - i * 8, 600],
      [220 + i * 8, 600],
    ]);
  await send("touchEnd", []);
  await page.waitForTimeout(100);
  assert.ok((await apart()) > small * 1.5, "two fingers zoom");

  before = await atOf(page, code);
  await send("touchStart", [
    [120, 600],
    [260, 600],
  ]);
  for (let i = 1; i <= 6; i++)
    await send("touchMove", [
      [120, 600 - i * 10],
      [260, 600 + i * 10],
    ]);
  await send("touchEnd", []);
  await page.waitForTimeout(100);
  assert.ok(far(before, await atOf(page, code)) > 15, "two fingers turn");
  await page.context().close();
}

/** The graphics card goes away, and comes back or not. */
async function lost() {
  const page = await open("building=fg1&bare=1", SIZES[0]);
  const lose = () =>
    page.evaluate(() => {
      const canvas = document.querySelector("canvas[role=application]");
      const tool = canvas
        .getContext("webgl2")
        .getExtension("WEBGL_lose_context");
      tool.loseContext();
      window.__restore = () => tool.restoreContext();
    });
  await forget(page);
  await lose();
  await page.waitForTimeout(200);
  await page.evaluate(() => window.__restore());
  await page.waitForTimeout(400);
  assert.equal((await events(page, "ready")).length, 1, "it comes back");
  assert.equal(
    await page.evaluate(() => window.__bench.map.inspect().software),
    false,
  );
  await lose();
  await page.waitForTimeout(3400);
  assert.equal(
    await page.evaluate(() => window.__bench.map.inspect().software),
    true,
    "after three seconds it paints without the graphics card",
  );
  const at = await placeOn(page, "FG1-R05");
  await page.mouse.click(...at);
  assert.equal((await events(page, "pick")).at(-1)[1], "FG1-R05");
  await page.context().close();
}

async function actions() {
  const parts = { mouse, pallets, tools, keys, touch, lost };
  await Promise.all(
    Object.entries(parts).map(async ([name, part]) => {
      try {
        await part();
        console.log(`ok    ${name}`);
      } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
      }
    }),
  );
}

/* ---------- Pictures ---------- */

async function pictures() {
  assert.ok(folder, "Name a folder for the pictures");
  mkdirSync(folder, { recursive: true });
  for (const size of SIZES)
    await Promise.all(
      BUILDINGS.map(async (building) => {
        for (const theme of ["light", "dark"])
          for (const view of ["3d", "2d"]) {
            const page = await open(
              `building=${building}&theme=${theme}&view=${view}`,
              size,
            );
            const name = `${building}-${view}-${theme}-${size.width}.png`;
            await page.screenshot({ path: join(folder, name) });
            await page.context().close();
          }
      }),
    );
}

try {
  await { actions, speed, pictures }[task]();
} finally {
  await browser.close();
  await server.close();
}
