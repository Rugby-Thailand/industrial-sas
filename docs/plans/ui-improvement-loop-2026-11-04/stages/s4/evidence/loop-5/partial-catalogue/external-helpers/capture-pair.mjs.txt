// Stage-owned, capture-only adapter for the optional shared harness hook.
// Contracts describe the named DOM state; ARIA is a separate consistency check.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { captureConsistentPair } from "./capture-consistent-pair.mjs";

export function captureContract(screen, locale) {
  const contract = screen.captureState;
  if (!contract || contract.name !== screen.state || !contract.checks?.length)
    throw Error(`Missing named capture-state contract: ${screen.id}`);
  const localize = (value) => {
    if (value === undefined || typeof value === "string") return value;
    if (typeof value?.[locale] !== "string")
      throw Error(`Missing ${locale} capture-state text: ${screen.id}`);
    return value[locale];
  };
  const checks = contract.checks.map((check) => {
    if (!check.name || !check.selector)
      throw Error(`Unnamed semantic indicator: ${screen.id}`);
    return {
      ...check,
      text: localize(check.text),
      value: localize(check.value),
      attributes: Object.fromEntries(
        Object.entries(check.attributes ?? {}).map(([key, value]) => [
          key,
          localize(value),
        ]),
      ),
    };
  });
  if (new Set(checks.map((check) => check.name)).size !== checks.length)
    throw Error(`Duplicate semantic indicator: ${screen.id}`);
  if (!Array.isArray(contract.forbidden))
    throw Error(`Missing pending/competing-state exclusions: ${screen.id}`);
  return { name: contract.name, checks, forbidden: contract.forbidden };
}

// Runs in the browser through page.evaluate; no application calls or mutations.
export function readCaptureState({ contract, markers = [], observe = false }) {
  const read = () => {
    const visible = (node) =>
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility !== "hidden";
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const normalize = (text) => text.replace(/\s+/g, " ").trim();
    const checks = contract.checks.map((check) => {
      const nodes = [...document.querySelectorAll(check.selector)].filter(
        (node) =>
          visible(node) &&
          (check.text === undefined ||
            (check.exactText
              ? normalize(node.textContent ?? "") === normalize(check.text)
              : normalize(node.textContent ?? "").includes(
                  normalize(check.text),
                ))),
      );
      const observations = nodes.map((node) => {
        const box = rect(node);
        return {
          text: normalize(node.textContent ?? ""),
          ...(check.value === undefined ? {} : { value: node.value }),
          attributes: Object.fromEntries(
            Object.keys(check.attributes ?? {}).map((key) => [
              key,
              node.getAttribute(key),
            ]),
          ),
          ...(check.inViewport
            ? {
                inViewport:
                  box.x < innerWidth &&
                  box.y < innerHeight &&
                  box.x + box.width > 0 &&
                  box.y + box.height > 0,
              }
            : {}),
        };
      });
      const ready =
        nodes.length >= (check.min ?? 1) &&
        nodes.length <= (check.max ?? Infinity) &&
        observations.every(
          (observation) =>
            (check.value === undefined || observation.value === check.value) &&
            (!check.inViewport || observation.inViewport) &&
            Object.entries(check.attributes ?? {}).every(
              ([key, value]) => observation.attributes[key] === value,
            ),
        );
      return { name: check.name, ready, count: nodes.length, observations };
    });
    const forbidden = contract.forbidden.map((selector) => ({
      selector,
      count: [...document.querySelectorAll(selector)].filter(visible).length,
    }));
    return {
      name: contract.name,
      ready:
        checks.every((check) => check.ready) &&
        forbidden.every((item) => item.count === 0),
      checks,
      forbidden,
      measurements: {
        url: `${location.pathname}${location.search}${location.hash}`,
        overflowPx: document.documentElement.scrollWidth - innerWidth,
        boxes: markers.map((locator) => {
          const node = document.querySelector(locator);
          return { locator, box: node && visible(node) ? rect(node) : null };
        }),
      },
    };
  };
  if (!observe) return read();
  const initialText = document.body.textContent;
  const initialState = JSON.stringify(read());
  const state = { pendingSeen: false, textChanged: false };
  const sample = () => {
    const current = read();
    state.pendingSeen ||= !current.ready;
    state.textChanged ||=
      document.body.textContent !== initialText ||
      JSON.stringify(current) !== initialState;
  };
  const observer = new MutationObserver(sample);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  document.addEventListener("input", sample, true);
  document.addEventListener("change", sample, true);
  window.addEventListener("resize", sample);
  sample();
  return {
    state,
    sample,
    stop: () => {
      observer.disconnect();
      document.removeEventListener("input", sample, true);
      document.removeEventListener("change", sample, true);
      window.removeEventListener("resize", sample);
    },
  };
}

export async function capturePair({
  page,
  screen,
  locale,
  name,
  out,
  screenshotOptions,
}) {
  const loop = resolve(out).match(/\/s4\/loop-(\d+)$/)?.[1];
  if (loop === undefined || Number(loop) < 3)
    throw Error(
      "The Stage 4 pair adapter cannot replace frozen Loop0–2 evidence",
    );
  const contract = captureContract(screen, locale);
  const canonical = join(out, `${name}.png`);
  if (resolve(screenshotOptions.path) !== resolve(canonical))
    throw Error("Unexpected canonical PNG path");
  const markers = readdirSync(out)
    .filter((file) => /^changes(-.*)?\.json$/.test(file))
    .flatMap((file) => JSON.parse(readFileSync(join(out, file), "utf8")))
    .filter((marker) => marker.screen === screen.id)
    .map((marker) => marker.locator);
  const attemptDir = join(out, "pair-attempts", `${name}-${randomUUID()}`);
  mkdirSync(attemptDir, { recursive: true });
  const { path: _canonicalPath, ...options } = screenshotOptions;
  const readState = () =>
    page.evaluate(readCaptureState, { contract, markers });
  const records = await captureConsistentPair({
    waitUntilReady: () =>
      expect
        .poll(async () => (await readState()).ready, { timeout: 30_000 })
        .toBe(true),
    readState,
    ready: (state) => state.ready,
    readAria: () => page.locator("body").ariaSnapshot(),
    observe: async () => {
      const handle = await page.evaluateHandle(readCaptureState, {
        contract,
        markers,
        observe: true,
      });
      return async () => {
        try {
          return await handle.evaluate(({ state, sample, stop }) => {
            sample();
            stop();
            return state;
          });
        } finally {
          await handle.dispose();
        }
      };
    },
    // Never pass the canonical path here: rejected attempts must not publish it.
    screenshot: () => page.screenshot(options),
    retainAttempt: async (record, assets) => {
      const prefix = join(attemptDir, `attempt-${record.attempt}`);
      writeFileSync(`${prefix}.json`, JSON.stringify(record, null, 2) + "\n");
      if (assets.png) writeFileSync(`${prefix}.png`, assets.png);
      if (assets.beforeAria !== undefined)
        writeFileSync(`${prefix}.before.aria.yml`, assets.beforeAria);
      if (assets.aria !== undefined)
        writeFileSync(`${prefix}.after.aria.yml`, assets.aria);
    },
    accept: async ({ png, aria }) => {
      writeFileSync(canonical, png);
      writeFileSync(join(out, `${name}.aria.yml`), aria);
    },
  });
  const accepted = records.find((record) => record.accepted);
  return {
    name: contract.name,
    accepted: true,
    attempts: records.length,
    attemptDir,
    measurements: accepted.after.measurements,
    measurementBinding:
      "Measurements matched immediately before PNG and after ARIA; shared pre-hook measurements are historical only.",
  };
}
