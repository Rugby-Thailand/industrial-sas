import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadInitialSeriesPlan,
  initialBatch,
  assertInitialBatchPlan,
  claimInitialBatchPlan,
  initialStateEvidence,
} from "./initial-state-plan.mjs";
import { openInitialSeriesAttempt } from "./initial-series-ledger.mjs";
import { createUnitsCardsAllocation } from "./units-cards-plan.mjs";
import { createUnitsCardsDocuments } from "./document-budget.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { createAccounting } from "./runtime-guards.mjs";
import { runUnitsCards } from "./units-cards-core.mjs";
import { withSession } from "./session.mjs";
import { spawnSync } from "node:child_process";
const series = loadInitialSeriesPlan(),
  base = "http://localhost:3173";
const options = (s) => ({
  viewport: { width: s.width, height: s.height },
  deviceScaleFactor: s.deviceScaleFactor,
  colorScheme: s.theme,
  locale: s.locale === "th" ? "th-TH" : "en-US",
  timezoneId: "Asia/Bangkok",
  reducedMotion: "reduce",
});
async function fixture(plan, shot) {
  const accounting = createAccounting(),
    documents = createUnitsCardsDocuments(
      base,
      accounting,
      {},
      plan,
      shot.role,
    );
  let url = base + shot.path,
    token = "11111111-1111-1111-1111-111111111111",
    admit,
    navigate;
  const frame = { url: () => url, evaluate: async () => token },
    page = {
      mainFrame: () => frame,
      isClosed: () => false,
      on: (_, fn) => {
        navigate = fn;
      },
    };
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
    change: (next) => {
      url = next;
      navigate(frame);
    },
    foreign: () =>
      admit({ page, frame: {} }, token, { origin: base, pathname: shot.path }),
  };
}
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
test("fixed table covers exactly 17 definitions/68 shots in nine bounded batches, preserving blocked evidence and exclusions", () => {
  assert.equal(series.batches.length, 9);
  assert.equal(series.batches.flatMap((b) => b.shots).length, 68);
  const ids = series.batches.flatMap((b) => [
    ...new Set(b.shots.map((s) => s.screen.id)),
  ]);
  assert.equal(new Set(ids).size, 17);
  assert.deepEqual(ids.slice(0, 4), [
    "fg-catalogue",
    "fg-new",
    "fg-empty",
    "fg-product",
  ]);
  assert.equal(ids.at(-1), "fg-move-editor");
  for (const id of [
    "fg-units",
    "fg-cards",
    "fg-pallet-reserved-resolved",
    "fg-destination-manual",
    "fg-destination-denied",
  ])
    assert.equal(ids.includes(id), false);
  for (const b of series.batches) {
    assert.deepEqual(
      [b.contexts, b.documents, b.phases, b.shots.length],
      b.batch === 9 ? [5, 6, 6, 4] : [9, 10, 10, 8],
    );
    assert.ok(
      b.shots.every(
        (s) =>
          !s.screen.steps &&
          !s.screen.after &&
          !s.screen.block &&
          !s.screen.failQuery,
      ),
    );
  }
  for (const id of ["fg-pallet-stored", "fg-pallet-reserved", "fg-move"])
    assert.ok(
      series.batches
        .flatMap((b) => b.shots)
        .filter((s) => s.screen.id === id)
        .every(
          (s) =>
            s.screen.state === "blocked" &&
            s.coverage === "blocked-unavailable-destination",
        ),
    );
});
test("blocked stored/reserved/move evidence requires the actual warning and reserved Confirm stored disabled; resolved/blank/enabled ARIA fails", () => {
  for (const plan of series.batches)
    for (const shot of plan.shots) {
      if (shot.coverage !== "blocked-unavailable-destination") {
        assert.equal(initialStateEvidence(plan, shot.role, "").passed, true);
        continue;
      }
      const title =
        shot.screen.id === "fg-move"
          ? shot.locale === "th"
            ? "ไม่พบข้อมูลจุดจัดเก็บต้นทางที่บันทึกไว้"
            : "The saved source location is unavailable."
          : shot.locale === "th"
            ? "ไม่พบข้อมูลปลายทาง"
            : "Destination unavailable";
      const button =
        shot.locale === "th" ? "ยืนยันว่าจัดเก็บแล้ว" : "Confirm stored";
      const warning = `  - paragraph: ${title}`;
      const goodAria = `${warning}\n  - button "${button}" [disabled]`;
      assert.equal(
        initialStateEvidence(plan, shot.role, goodAria).passed,
        true,
      );
      for (const wrong of ["", "- paragraph: Ready", `- link \"${title}\"`])
        assert.equal(
          initialStateEvidence(plan, shot.role, wrong).passed,
          false,
        );
      if (shot.screen.id === "fg-pallet-reserved") {
        assert.equal(
          initialStateEvidence(plan, shot.role, warning).passed,
          false,
        );
        assert.equal(
          initialStateEvidence(
            plan,
            shot.role,
            `${warning}\n- button "${button}"`,
          ).passed,
          false,
        );
      }
    }
  assert.throws(() => initialStateEvidence(series.batches[0], "foreign", ""));
});
test("only branded fixed batches are accepted; session attempt cannot claim a batch twice or mutate nested paths", () => {
  assert.throws(() => initialBatch({ ...series }, 1));
  for (const n of [0, 10, "1", NaN, 1.1])
    assert.throws(() => initialBatch(series, n));
  const b = initialBatch(loadInitialSeriesPlan(), 1);
  assert.throws(() => assertInitialBatchPlan({ ...b }));
  assert.throws(() => {
    b.shots[0].screen.path = "/other";
  });
  assert.throws(() => {
    b.shots.push({});
  });
  claimInitialBatchPlan(b);
  assert.throws(() => claimInitialBatchPlan(b));
});
test("installed session rejects forged/mismatched/reused series plans before environment loading, browser or ticket creation", async () => {
  const original = process.loadEnvFile;
  let loads = 0;
  process.loadEnvFile = () => {
    loads++;
    throw Error("offline preflight stop");
  };
  try {
    const callback = () => assert.fail("No callback/auth");
    await assert.rejects(
      withSession(callback, {
        operation: "initial-series",
        initialBatchPlan: {},
      }),
      /Unreviewed/,
    );
    const plan = initialBatch(loadInitialSeriesPlan(), 1);
    await assert.rejects(
      withSession(callback, { initialBatchPlan: plan }),
      /Unsupported/,
    );
    assert.equal(loads, 0);
    await assert.rejects(
      withSession(callback, {
        operation: "initial-series",
        initialBatchPlan: plan,
      }),
      /offline preflight/,
    );
    await assert.rejects(
      withSession(callback, {
        operation: "initial-series",
        initialBatchPlan: plan,
      }),
      /already owns/,
    );
    assert.equal(loads, 1);
  } finally {
    process.loadEnvFile = original;
  }
});
test("shared allocator and scoped drain enforce every batch ceiling, exact options, duplicate role/page and unsafe-state refusals", () => {
  for (const b of series.batches) {
    const a = createAccounting(),
      alloc = createUnitsCardsAllocation(b, a),
      drains = createScopedAuthDrains(a, () => {}, b),
      page = {};
    alloc.allocate("bootstrap");
    alloc.own("bootstrap", page);
    drains.createScope();
    for (const s of b.shots) {
      assert.throws(() =>
        alloc.allocate(s.role, { ...options(s), colorScheme: "foreign" }),
      );
      alloc.allocate(s.role, options(s));
      assert.throws(() => alloc.own(s.role, page));
      alloc.own(s.role, {});
      drains.createScope();
      assert.throws(() => alloc.allocate(s.role, options(s)));
      assert.throws(() => alloc.own(s.role, {}));
    }
    assert.deepEqual(alloc.summary(), {
      contexts: b.contexts,
      pages: b.contexts,
    });
    assert.throws(() => alloc.allocate("extra"));
    assert.throws(() => drains.createScope());
    assert.throws(() => createUnitsCardsAllocation({ ...b }, a));
  }
  for (const fault of [
    (a) => a.refuse("fake"),
    (a) => a.uncertain("fake"),
    (a) => a.freezeAuth(),
    (a) => a.closed(),
  ]) {
    const a = createAccounting(),
      b = initialBatch(series, 1),
      alloc = createUnitsCardsAllocation(b, a);
    fault(a);
    assert.throws(() => alloc.allocate("bootstrap"));
  }
});
test("all 68 exact entries admit once with unchanged touch/token/final checks; reload and post-admission path changes refuse", async () => {
  for (const b of series.batches)
    for (const s of b.shots) {
      const f = await fixture(b, s);
      assert.equal(f.admit(), true);
      const cap = await f.documents.capture(f.request);
      assert.equal(await f.documents.verify(cap), true);
      f.documents.consume(cap);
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
      const moved = await fixture(b, s);
      assert.equal(moved.admit(), true);
      const proof = await moved.documents.capture(moved.request);
      moved.change(base + s.path + "?foreign=1");
      assert.equal(await moved.documents.verify(proof), false);
    }
});
test("foreign IDs, encoded path characters, query reencoding/duplicates/changes, fragments, origins, frames and other batch roles are refused", async () => {
  for (const b of series.batches)
    for (const s of b.shots) {
      const exact = base + s.path;
      const wrong = [
        exact + (exact.includes("?") ? "&" : "?") + "extra=1",
        exact + "#",
        exact + "#foreign",
        exact.replace("localhost", "127.0.0.1"),
        exact.replace("/finished-goods", "/%66inished-goods"),
        exact + "/foreign",
      ];
      if (s.path.includes("?"))
        wrong.push(
          exact.split("?")[0],
          exact + "&fg=%7B%7D",
          exact.replaceAll("%7B", "%7b"),
          exact.replaceAll("%22", '"'),
          exact.replace("S3-NO-MATCH-20261106", "OTHER"),
        );
      const parts = s.path.split("/");
      const id = parts.find((v) => /^[a-z0-9]{20,}$/.test(v));
      if (id)
        wrong.push(
          exact.replace(id, "foreignfixtureid000000000000000"),
          exact.replace(id, "%" + id.charCodeAt(0).toString(16) + id.slice(1)),
        );
      for (const url of wrong) {
        assert.notEqual(url, exact);
        const f = await fixture(b, s);
        assert.equal(f.admit(url), false);
        assert.equal(f.documents.summary().admitted, 0);
      }
      const f = await fixture(b, s);
      assert.equal(f.foreign(), false);
      assert.throws(() =>
        createUnitsCardsDocuments(
          base,
          createAccounting(),
          {},
          b,
          "fg-units:th:mobile",
        ),
      );
    }
});
test("shared capture core preserves all exact batch variants including last four shots and aborts at first failed capture/accounting/closure", async () => {
  for (const b of series.batches) {
    const state = {},
      results = [];
    await runUnitsCards(
      { unitsCardsPlan: b, context: { storageState: async () => state } },
      { results, assertHealthy: () => {} },
      async (session, screen, shot, config) => {
        assert.equal(session.storageState, state);
        assert.equal(screen, shot.screen);
        assert.equal(config.unitsCardsRole, shot.role);
        return good(shot);
      },
    );
    assert.equal(results.length, b.shots.length);
    assert.ok(results.every((r) => r.passed));
  }
  for (const failure of ["capture", "accounting", "close"]) {
    let count = 0,
      unsafe = false;
    const results = [],
      b = series.batches[0];
    await assert.rejects(
      runUnitsCards(
        { unitsCardsPlan: b, context: { storageState: async () => ({}) } },
        {
          results,
          assertHealthy: () => {
            if (unsafe) throw Error("unsafe");
          },
        },
        async (_session, _screen, shot) => {
          count++;
          if (count === 2) {
            if (failure === "capture") return { ...good(shot), error: "fake" };
            if (failure === "close") throw Error("fake closure");
            unsafe = true;
          }
          return good(shot);
        },
      ),
    );
    assert.equal(count, 2);
  }
});
function withTemp(run) {
  const dir = mkdtempSync(join(tmpdir(), "s3-initial-ledger-"));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function receipt(dir, attempt, plan, change = () => {}) {
  const r = {
    seriesAttemptId: attempt.attemptId,
    seriesBatch: attempt.batch,
    sourceCommit: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
    buildId: "Y25a37TZriCUpCaMx-gY0",
    fullSuccess: true,
    completed: true,
    callbackCompleted: true,
    postflight: { verified: true },
    accounting: {
      safe: true,
      refusals: 0,
      uncertainties: 0,
      applicationMutationDeliveries: 0,
      sessionsClosed: true,
      transportsClosed: true,
      authDeliveries: [{ status: "responded" }],
    },
    captureResults: plan.shots.map((s) => ({
      passed: true,
      role: s.role,
      stateEvidence: {
        passed: true,
        warningPresentInAria: true,
        confirmStoredDisabled: true,
      },
    })),
    authDrainSummary: {
      frozen: true,
      pendingHandlers: 0,
      deliveries: [{ responseComplete: true, fulfilled: true }],
      cancellations: [],
    },
    cleanupOutcomes: [
      {
        privateMode0600: true,
        ticketDelivery: "responded",
        consumedCleanupVerified: true,
        sessionRevoke: "responded",
        sessionReadbackVerified: true,
        failures: [],
      },
    ],
  };
  change(r);
  const p = join(dir, "receipt-" + attempt.batch + ".json");
  writeFileSync(p, JSON.stringify(r));
  return p;
}
test("durable ledger admits all nine batches once in order across fresh invocations, then refuses repeats", () =>
  withTemp((dir) => {
    for (let i = 1; i <= 9; i++) {
      const a = openInitialSeriesAttempt(i, dir),
        p = a.loadPlan();
      assert.throws(() => a.loadPlan());
      a.finish(receipt(dir, a, p));
      assert.throws(() => a.finish("unused"));
    }
    const state = JSON.parse(readFileSync(join(dir, "series.json")));
    assert.equal(state.status, "complete");
    assert.equal(state.attempts.length, 9);
    assert.ok(
      state.attempts.every((a) => a.status === "passed" && a.receiptSha256),
    );
    assert.throws(() => openInitialSeriesAttempt(9, dir));
  }));
test("duplicate/out-of-order batch and concurrent/incomplete attempt cannot mint another batch or retry", () => {
  withTemp((dir) => {
    assert.throws(() => openInitialSeriesAttempt(2, dir));
    assert.throws(() => openInitialSeriesAttempt(1, dir));
  });
  withTemp((dir) => {
    const a = openInitialSeriesAttempt(1, dir);
    a.loadPlan();
    assert.throws(() => openInitialSeriesAttempt(1, dir));
    assert.throws(() => openInitialSeriesAttempt(2, dir));
    assert.equal(existsSync(join(dir, "attempt.lock")), true);
    a.fail("operation");
    assert.throws(() => openInitialSeriesAttempt(1, dir));
  });
  withTemp((dir) => {
    const a = openInitialSeriesAttempt(1, dir),
      p = a.loadPlan();
    a.finish(receipt(dir, a, p));
    assert.throws(() => openInitialSeriesAttempt(1, dir));
    assert.throws(() => openInitialSeriesAttempt(2, dir));
  });
});
test("any preflight/operation/cleanup failure, unsafe result, foreign receipt or incomplete response stops the whole series", () => {
  for (const reason of [
    "preflight",
    "operation",
    "process-ended-before-receipt",
  ])
    withTemp((dir) => {
      const a = openInitialSeriesAttempt(1, dir);
      a.fail(reason);
      assert.throws(() => openInitialSeriesAttempt(2, dir));
      assert.throws(() => openInitialSeriesAttempt(1, dir));
    });
  for (const change of [
    (r) => (r.fullSuccess = false),
    (r) => (r.seriesAttemptId = "foreign"),
    (r) => (r.seriesBatch = 2),
    (r) => r.captureResults.pop(),
    (r) => (r.captureResults[0].stateEvidence.passed = false),
    (r) => (r.accounting.uncertainties = 1),
    (r) => (r.accounting.refusals = 1),
    (r) => (r.accounting.applicationMutationDeliveries = 1),
    (r) => (r.authDrainSummary.deliveries[0].fulfilled = false),
    (r) => (r.cleanupOutcomes[0].sessionReadbackVerified = false),
    (r) => (r.cleanupOutcomes[0].consumedCleanupVerified = false),
  ])
    withTemp((dir) => {
      const a = openInitialSeriesAttempt(1, dir),
        p = a.loadPlan();
      assert.throws(() => a.finish(receipt(dir, a, p, change)));
      assert.throws(() => openInitialSeriesAttempt(2, dir));
    });
});
test("real process exit preflight hook records failure; an abrupt incomplete process keeps durable lock and prevents continuation", () => {
  for (const hook of [true, false])
    withTemp((directory) => {
      const source = `import {openInitialSeriesAttempt} from ${JSON.stringify(new URL("./initial-series-ledger.mjs", import.meta.url).href)};
      const attempt=openInitialSeriesAttempt(1,${JSON.stringify(directory)});
      ${hook ? 'process.once("exit",()=>attempt.fail("preflight"));' : ""}
      attempt.loadPlan(); process.exit(13);`;
      const child = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", source],
        { encoding: "utf8", timeout: 10000 },
      );
      assert.equal(child.status, 13);
      const state = JSON.parse(readFileSync(join(directory, "series.json")));
      assert.equal(state.status, hook ? "failed" : "running");
      assert.equal(existsSync(join(directory, "attempt.lock")), !hook);
      assert.throws(() => openInitialSeriesAttempt(2, directory));
    });
});
