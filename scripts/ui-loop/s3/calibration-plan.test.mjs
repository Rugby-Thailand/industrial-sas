import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadCalibrationPlan,
  assertCalibrationPlan,
  createCalibrationAllocation,
} from "./calibration-plan.mjs";
import { createCalibrationDocuments } from "./document-budget.mjs";
import { createAccounting } from "./runtime-guards.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import {
  runCalibration,
  calibrationResultPassed,
} from "./calibration-core.mjs";
const plan = loadCalibrationPlan(),
  base = "http://localhost:3173";
const options = (s) => ({
  viewport: { width: s.width, height: s.height },
  deviceScaleFactor: s.deviceScaleFactor,
  colorScheme: s.theme,
  locale: s.locale === "th" ? "th-TH" : "en-US",
  timezoneId: "Asia/Bangkok",
  reducedMotion: "reduce",
});
test("calibration binds exact two definitions and eight locale/viewport variants, nine contexts and ten documents/phases", () => {
  assert.deepEqual(
    [plan.contexts, plan.documents, plan.phases, plan.shots.length],
    [9, 10, 10, 8],
  );
  assert.deepEqual(
    [...new Set(plan.shots.map((s) => s.path))],
    [
      "/th/finished-goods",
      "/en/finished-goods",
      "/th/finished-goods/new",
      "/en/finished-goods/new",
    ],
  );
  assert.throws(() => assertCalibrationPlan({ ...plan }));
  assert.throws(() => {
    plan.shots[0].path = "/other";
  });
  const accounting = createAccounting(),
    a = createCalibrationAllocation(plan, accounting);
  assert.throws(() => a.allocate(plan.shots[0].role, options(plan.shots[0])));
  a.allocate("bootstrap");
  a.own("bootstrap", {});
  for (const shot of plan.shots) {
    assert.throws(() =>
      a.allocate(shot.role, { ...options(shot), deviceScaleFactor: 99 }),
    );
    a.allocate(shot.role, options(shot));
    a.own(shot.role, {});
    assert.throws(() => a.own(shot.role, {}));
    assert.throws(() => a.allocate(shot.role, options(shot)));
  }
  assert.deepEqual(a.summary(), { contexts: 9, pages: 9 });
  assert.throws(() => a.allocate("extra"));
  const drains = createScopedAuthDrains(accounting, () => {}, plan);
  for (let i = 0; i < 9; i++) drains.createScope();
  assert.throws(() => drains.createScope());
  assert.throws(() =>
    createScopedAuthDrains(accounting, () => {}, { ...plan }),
  );
});
test("calibration refuses further allocation on refusal/uncertainty/freeze/closure and cannot recycle pages", () => {
  for (const fail of [
    (a) => a.refuse("fake"),
    (a) => a.uncertain("fake"),
    (a) => a.freezeAuth(),
    (a) => a.closed(),
  ]) {
    const accounting = createAccounting(),
      a = createCalibrationAllocation(plan, accounting),
      page = {};
    a.allocate("bootstrap");
    a.own("bootstrap", page);
    const s = plan.shots[0];
    a.allocate(s.role, options(s));
    assert.throws(() => a.own(s.role, page));
    fail(accounting);
    assert.throws(() => a.own(s.role, {}));
    assert.throws(() => a.allocate(plan.shots[1].role, options(plan.shots[1])));
  }
});
async function fixture(shot) {
  const accounting = createAccounting(),
    documents = createCalibrationDocuments(
      base,
      accounting,
      {},
      plan,
      shot.role,
    );
  let url = base + shot.path,
    token = "11111111-1111-1111-1111-111111111111",
    admit;
  const frame = { url: () => url, evaluate: async () => token },
    page = { mainFrame: () => frame, isClosed: () => false, on: () => {} };
  await documents.install({
    addInitScript: async () => {},
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
  });
  documents.own(page);
  return {
    accounting,
    documents,
    request: { frame: () => frame },
    admit: (next = url, nextToken = token, source = { page, frame }) => {
      url = next;
      token = nextToken;
      return admit(source, token, {
        origin: new URL(url).origin,
        pathname: new URL(url).pathname,
      });
    },
    foreign: () =>
      admit({ page, frame: {} }, token, { origin: base, pathname: shot.path }),
  };
}
test("all eight exact paths admit one document/touch only; reload refuses without resetting counts", async () => {
  for (const shot of plan.shots) {
    const f = await fixture(shot);
    assert.equal(f.admit(), true);
    const cap = await f.documents.capture(f.request);
    assert.equal(await f.documents.verify(cap), true);
    f.documents.consume(cap);
    assert.equal(await f.documents.capture(f.request), undefined);
    assert.equal(
      f.admit(undefined, "22222222-2222-2222-2222-222222222222"),
      false,
    );
    assert.deepEqual(
      [
        f.documents.summary().admitted,
        f.documents.summary().touches,
        f.documents.summary().routePhasesConsumed,
      ],
      [1, 1, 1],
    );
    assert.equal(await f.documents.verify(cap), false);
  }
});
test("calibration denies extra query/hash/route/origin and foreign frame, retaining current exact-path policy", async () => {
  for (const shot of plan.shots) {
    for (const url of [
      base + shot.path + "?extra=1",
      base + shot.path + "#hash",
      base + shot.path + "/other",
      "http://127.0.0.1:3173" + shot.path,
    ]) {
      const f = await fixture(shot);
      assert.equal(f.admit(url), false);
      assert.equal(f.documents.summary().admitted, 0);
    }
    const f = await fixture(shot);
    assert.equal(f.foreign(), false);
    assert.equal(f.documents.summary().admitted, 0);
  }
  assert.throws(() =>
    createCalibrationDocuments(base, createAccounting(), {}, plan, "extra"),
  );
});
const good = (s) => ({
  png: {
    width: s.width * s.deviceScaleFactor,
    height: s.height * s.deviceScaleFactor,
  },
  overflowPx: 0,
  consoleErrors: [],
  axe: [],
  semanticStability: { matches: true, exactUrl: true },
  presentation: {
    width: s.width,
    height: s.height,
    deviceScaleFactor: s.deviceScaleFactor,
    dark: s.theme === "dark",
    lang: s.locale,
  },
});
test("capture sequence reuses one in-memory state, preserves exact variants, and stops first result/accounting/teardown failure", async () => {
  for (const failure of ["result", "accounting", "teardown", null]) {
    const results = [],
      storage = {},
      seen = [];
    let unhealthy = false;
    const session = {
      calibrationPlan: plan,
      context: { storageState: async () => storage },
    };
    const run = () =>
      runCalibration(
        session,
        {
          results,
          assertHealthy: () => {
            if (unhealthy) throw Error("unsafe");
          },
        },
        async (s, screen, shot, config) => {
          assert.equal(s.storageState, storage);
          assert.equal(screen, shot.screen);
          assert.equal(config.calibrationRole, shot.role);
          seen.push(shot.role);
          if (seen.length === 2) {
            if (failure === "teardown") throw Error("close failed");
            if (failure === "accounting") unhealthy = true;
            if (failure === "result") return { ...good(shot), error: "failed" };
          }
          return good(shot);
        },
      );
    if (failure) {
      await assert.rejects(run);
      assert.equal(seen.length, 2);
    } else {
      await run();
      assert.equal(results.length, 8);
      assert.ok(results.every((r) => r.passed));
    }
  }
});
test("calibration cannot pass missing or inconsistent PNG/ARIA/theme/viewport, local result error, overflow, serious axe or console", () => {
  const shot = plan.shots[0];
  assert.equal(calibrationResultPassed(good(shot), shot), true);
  for (const patch of [
    { error: "failure" },
    { png: { width: 390, height: 844 } },
    { overflowPx: 1 },
    { consoleErrors: ["error"] },
    { axe: [{ impact: "serious" }] },
    { semanticStability: { matches: false, exactUrl: true } },
    { semanticStability: { matches: true, exactUrl: false } },
    { presentation: { ...good(shot).presentation, deviceScaleFactor: 1 } },
    { presentation: { ...good(shot).presentation, dark: true } },
  ])
    assert.equal(
      calibrationResultPassed({ ...good(shot), ...patch }, shot),
      false,
    );
});
