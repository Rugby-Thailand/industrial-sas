import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { loadFocusPlan, assertFocusPlan } from "./focus-plan.mjs";
const plan = loadFocusPlan();
async function fixture({ failAt, closeFailure, noWrap } = {}) {
  const calls = [],
    results = [],
    assertions = [],
    contexts = [];
  let width = 390,
    current,
    screenshotCount = 0;
  const source = readFileSync(
    new URL("./focus-core.mjs", import.meta.url),
    "utf8",
  )
    .replace(/^import .*;\n/gm, "")
    .replace("export async function", "async function");
  const expect = (value) => ({
    toBe: (expected) => {
      assert.equal(value, expected);
    },
    toEqual: (expected) =>
      assert.deepEqual(
        JSON.parse(JSON.stringify(value)),
        JSON.parse(JSON.stringify(expected)),
      ),
    toHaveValue: async (expected) => {
      assert.equal(expected, "1");
      assertions.push("value");
    },
    toBeFocused: async () => {
      assertions.push("focused");
    },
  });
  expect.poll = (fn) => ({
    toBe: async (value) => assert.equal(await fn(), value),
  });
  const sandbox = vm.createContext({
    readFileSync,
    writeFileSync: () => {},
    assertFocusPlan,
    expect,
    safeErrorType: () => "Error",
    enlargeFocusText: async () => {
      calls.push("text200:" + current + ":" + width);
      return {
        allDoubled: true,
        rootFontBefore: "16px",
        rootFontAfter: "16px",
      };
    },
  });
  const makePage = () => {
    const locale = current;
    const locator = {
      click: async () => calls.push("edit:" + locale),
      fill: async () => {},
      focus: async () => {},
      evaluate: async () => true,
      boundingBox: async () => ({ x: 0, y: 5, width: 100, height: 50 }),
    };
    return {
      on() {},
      goto: async (url) =>
        calls.push("goto:" + locale + ":" + url.endsWith(plan.paths[locale])),
      getByRole: (role, { name }) => ({
        ...locator,
        boundingBox: async () => ({
          x: 0,
          y:
            !noWrap && (name.includes("Save") || name.includes("บันทึก"))
              ? 60
              : 5,
          width: 100,
          height: 50,
        }),
      }),
      addScriptTag: async () => {},
      setViewportSize: async (v) => {
        width = v.width;
        calls.push("resize:" + locale + ":" + width);
      },
      evaluate: async (fn) => {
        const text = fn.toString();
        if (text.includes("scrollWidth")) return 0;
        if (text.includes("classList"))
          return { dark: locale === "en", lang: locale };
        if (text.includes("axe.run")) return { violations: [] };
        throw Error("Unexpected evaluation");
      },
      screenshot: async () => {
        screenshotCount++;
        if (screenshotCount === failAt) throw Error("fake-private-error");
        calls.push("shot:" + locale + ":" + width);
      },
    };
  };
  const session = {
    focusPlan: plan,
    base: "http://localhost:3173",
    context: { storageState: async () => ({ cookies: [] }) },
    ownPage: () => calls.push("own:" + current),
    createContext: async (options, { focusLocale }) => {
      current = focusLocale;
      const context = { newPage: async () => makePage() };
      contexts.push(context);
      calls.push("context:" + current);
      return context;
    },
    closeContext: async (context) => {
      calls.push("close:" + contexts.indexOf(context));
      if (closeFailure) throw Error("fake close");
    },
  };
  vm.runInContext(source + "\nglobalThis.run = runFocusProof", sandbox);
  return {
    calls,
    results,
    assertions,
    run: () =>
      sandbox.run(session, {
        out: "/offline",
        privateOut: "/offline",
        axeSource: "fake",
        assertHealthy: () => {},
        results,
      }),
  };
}
test("focus runner owns exactly two contexts/pages with one setup each and six ordered resizes/shots", async () => {
  const f = await fixture();
  await f.run();
  assert.equal(f.calls.filter((x) => x.startsWith("context:")).length, 2);
  assert.equal(f.calls.filter((x) => x.startsWith("goto:")).length, 2);
  assert.equal(f.calls.filter((x) => x.startsWith("edit:")).length, 2);
  assert.deepEqual(
    f.calls.filter((x) => x.startsWith("shot:")),
    [
      "shot:th:390",
      "shot:th:1440",
      "shot:th:320",
      "shot:en:390",
      "shot:en:1440",
      "shot:en:320",
    ],
  );
  assert.equal(f.assertions.length, 12);
  assert.equal(f.results.length, 6);
  assert.deepEqual(
    f.calls.filter((x) => x.startsWith("text200:")),
    ["text200:th:320", "text200:en:320"],
  );
  assert.equal(f.results.filter((r) => r.scenario === "normal").length, 4);
});
test("focus runner failure aborts locale/operation after closing context, with no next auth context", async () => {
  for (const options of [{ failAt: 2 }, { closeFailure: true }]) {
    const f = await fixture(options);
    await assert.rejects(f.run());
    assert.equal(f.calls.filter((x) => x.startsWith("context:")).length, 1);
    assert.ok(f.calls.includes("close:0"));
    assert.ok(!JSON.stringify(f.results).includes("fake-private-error"));
  }
});

test("text200 scenario refuses unwrapped actions and closes its context without opening the next locale", async () => {
  const f = await fixture({ noWrap: true });
  await assert.rejects(f.run());
  assert.equal(f.calls.filter((x) => x.startsWith("context:")).length, 1);
  assert.ok(f.calls.includes("close:0"));
  assert.equal(f.results.filter((r) => r.passed).length, 2);
});
