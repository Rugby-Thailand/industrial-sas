import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { JSDOM } from "jsdom";
import {
  captureContract,
  readCaptureState,
  capturePair,
} from "./capture-pair.mjs";

const screen = {
  id: "buildings-empty",
  state: "empty-filter",
  captureState: {
    name: "empty-filter",
    checks: [
      {
        name: "empty message",
        selector: "main h2",
        text: { en: "No results", th: "ไม่มีผลลัพธ์" },
        exactText: true,
      },
      { name: "search intent", selector: "input", value: "unmatched" },
    ],
    forbidden: ['[aria-busy="true"]', "main article"],
  },
};

test("requires the exact named screen state and localized indicators", () => {
  assert.throws(
    () => captureContract({ ...screen, captureState: undefined }, "en"),
    /Missing named/,
  );
  assert.throws(
    () => captureContract({ ...screen, state: "populated" }, "en"),
    /Missing named/,
  );
  assert.throws(() => captureContract(screen, "fr"), /Missing fr/);
  assert.equal(captureContract(screen, "th").checks[0].text, "ไม่มีผลลัพธ์");
  const attributed = {
    ...screen,
    captureState: {
      ...screen.captureState,
      checks: [
        {
          name: "named toggle",
          selector: "button",
          attributes: {
            "aria-label": { en: "Open", th: "เปิด" },
            "aria-expanded": "true",
          },
        },
      ],
    },
  };
  assert.deepEqual(captureContract(attributed, "th").checks[0].attributes, {
    "aria-label": "เปิด",
    "aria-expanded": "true",
  });
  assert.throws(() => captureContract(attributed, "fr"), /Missing fr/);
});

test("checks live named empty/data/loading indicators and retained input independently of ARIA", (t) => {
  const dom = new JSDOM(
    '<main><h2>No results</h2><input value="unmatched"></main>',
    { url: "http://127.0.0.1:3174/en/master-data/storage-layouts?keep=1#list" },
  );
  const names = [
    "document",
    "location",
    "getComputedStyle",
    "innerWidth",
    "innerHeight",
    "window",
    "MutationObserver",
  ];
  const previous = names.map((key) =>
    Object.getOwnPropertyDescriptor(globalThis, key),
  );
  const values = [
    dom.window.document,
    dom.window.location,
    dom.window.getComputedStyle.bind(dom.window),
    390,
    844,
    dom.window,
    dom.window.MutationObserver,
  ];
  names.forEach((key, i) =>
    Object.defineProperty(globalThis, key, {
      value: values[i],
      configurable: true,
    }),
  );
  t.after(() => {
    names.forEach((key, i) =>
      previous[i]
        ? Object.defineProperty(globalThis, key, previous[i])
        : delete globalThis[key],
    );
    dom.window.close();
  });
  // jsdom has no layout. These rectangles only exercise semantic guard logic.
  dom.window.Element.prototype.getClientRects = () => [
    { x: 0, y: 0, width: 100, height: 20 },
  ];
  const contract = captureContract(screen, "en");
  assert.equal(readCaptureState({ contract }).ready, true);
  dom.window.document.querySelector("main").setAttribute("aria-busy", "true");
  assert.equal(readCaptureState({ contract }).ready, false);
  dom.window.document.querySelector("main").removeAttribute("aria-busy");
  dom.window.document.querySelector("input").value = "different";
  assert.equal(readCaptureState({ contract }).ready, false);
  dom.window.document.querySelector("input").value = "unmatched";
  dom.window.document
    .querySelector("main")
    .append(dom.window.document.createElement("article"));
  assert.equal(readCaptureState({ contract }).ready, false);
  dom.window.document.querySelector("article").remove();
  dom.window.document.querySelector("h2").textContent = "Loading";
  assert.equal(readCaptureState({ contract }).ready, false);
  dom.window.document.querySelector("h2").textContent = "No results";
  const observed = readCaptureState({ contract, observe: true });
  const input = dom.window.document.querySelector("input");
  input.value = "transient different intent";
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  input.value = "unmatched";
  assert.equal(readCaptureState({ contract }).ready, true);
  assert.equal(observed.state.pendingSeen, true);
  assert.equal(observed.state.textChanged, true);
  observed.stop();
  const stopped = readCaptureState({ contract, observe: true });
  stopped.stop();
  input.value = "after observer cleanup";
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.deepEqual(stopped.state, { pendingSeen: false, textChanged: false });
});

function adapterFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "s4-pair-guard-"));
  const out = join(root, "s4", "loop-3");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "changes-owned.json"), "[]");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const name = "buildings-empty__en-mobile-dark";
  const screenshotOptions = {
    path: join(out, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  };
  let shots = 0,
    stopped = 0;
  const measurements = {
    url: "/en/master-data/storage-layouts",
    overflowPx: 0,
    boxes: [],
  };
  const stable = { name: "empty-filter", ready: true, measurements };
  const page = {
    evaluate: async () => stable,
    locator: () => ({ ariaSnapshot: async () => "empty state" }),
    screenshot: async (options) => {
      assert.equal(options.path, undefined);
      assert.deepEqual(options, { fullPage: true, animations: "disabled" });
      assert.equal(existsSync(screenshotOptions.path), false);
      return Buffer.from(`guard-adapter-bytes-${++shots}`);
    },
    evaluateHandle: async () => ({
      evaluate: async () => ({ pendingSeen: false, textChanged: false }),
      dispose: async () => {
        stopped++;
      },
    }),
  };
  return {
    page,
    out,
    name,
    screenshotOptions,
    stable,
    counts: () => ({ shots, stopped }),
  };
}

test("publishes only the accepted retry and returns its matching measurements", async (t) => {
  const f = adapterFixture(t);
  let observed = 0;
  f.page.evaluateHandle = async () => {
    const failed = ++observed === 1;
    return {
      evaluate: async () => ({ pendingSeen: failed, textChanged: failed }),
      dispose: async () => {},
    };
  };
  const receipt = await capturePair({ ...f, screen, locale: "en" });
  assert.equal(receipt.accepted, true);
  assert.equal(receipt.attempts, 2);
  assert.deepEqual(receipt.measurements, f.stable.measurements);
  assert.equal(
    readFileSync(f.screenshotOptions.path, "utf8"),
    "guard-adapter-bytes-2",
  );
  assert.equal(
    readFileSync(join(receipt.attemptDir, "attempt-1.png"), "utf8"),
    "guard-adapter-bytes-1",
  );
  assert.equal(
    JSON.parse(readFileSync(join(receipt.attemptDir, "attempt-1.json")))
      .accepted,
    false,
  );
  assert.equal(
    readFileSync(join(f.out, `${f.name}.aria.yml`), "utf8"),
    "empty state",
  );
});

test("retains partial attempt and never falls back when the post-PNG ARIA read fails", async (t) => {
  const f = adapterFixture(t);
  let reads = 0;
  f.page.locator = () => ({
    ariaSnapshot: async () => {
      if (++reads === 2) throw Error("offline ARIA failure");
      return "empty state";
    },
  });
  await assert.rejects(
    capturePair({ ...f, screen, locale: "en" }),
    /offline ARIA failure/,
  );
  assert.equal(existsSync(f.screenshotOptions.path), false);
  assert.equal(existsSync(join(f.out, `${f.name}.aria.yml`)), false);
  assert.deepEqual(f.counts(), { shots: 1, stopped: 1 });
  const attempt = join(
    f.out,
    "pair-attempts",
    readdirSync(join(f.out, "pair-attempts"))[0],
  );
  assert.equal(existsSync(join(attempt, "attempt-1.png")), true);
  assert.equal(existsSync(join(attempt, "attempt-1.before.aria.yml")), true);
});

test("refuses frozen output and mismatched destination before using the page", async (t) => {
  const f = adapterFixture(t);
  await assert.rejects(
    capturePair({
      ...f,
      out: f.out.replace("loop-3", "loop-2"),
      screen,
      locale: "en",
    }),
    /frozen/,
  );
  await assert.rejects(
    capturePair({
      ...f,
      screenshotOptions: {
        ...f.screenshotOptions,
        path: join(f.out, "wrong.png"),
      },
      screen,
      locale: "en",
    }),
    /Unexpected canonical/,
  );
  assert.deepEqual(f.counts(), { shots: 0, stopped: 0 });
});

test("capture batches refuse frozen or invalid loops before build, browser, or authentication", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "s4-pair-preflight-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const loop of ["0", "1", "2", "not-a-loop"]) {
    for (const script of ["capture-batch.mjs", "capture-supplement.mjs"]) {
      const result = spawnSync(
        process.execPath,
        [resolve(`scripts/ui-loop/s4/${script}`), loop],
        { encoding: "utf8", cwd, env: {} },
      );
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Loops 0–2 are frozen/);
      assert.equal(result.stdout, "");
    }
  }
});
