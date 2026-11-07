import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  loadSetupBatch,
  SETUP_IDS,
  claimSetupBatch,
  assertSetupShot,
} from "./setup-series-plan.mjs";
import { createUnitsCardsAllocation } from "./units-cards-plan.mjs";
import { createUnitsCardsDocuments } from "./document-budget.mjs";
import { createAccounting } from "./runtime-guards.mjs";
import { installLocalStateLease } from "./setup-local-state.mjs";
import { setupReadFault } from "./setup-read-fault.mjs";
import { createCaptureReadFault } from "./capture-read-faults.mjs";
import { observeSetupRoute } from "./setup-route-proof.mjs";
import { runSetupSteps } from "./setup-execution.mjs";
const base = "http://localhost:3173";
const opts = (s) => ({
  viewport: { width: s.width, height: s.height },
  deviceScaleFactor: s.deviceScaleFactor,
  colorScheme: s.theme,
  locale: s.locale === "th" ? "th-TH" : "en-US",
  timezoneId: "Asia/Bangkok",
  reducedMotion: "reduce",
});
test("fixed 18 setup/fault definitions give 72 original shots in ten separate bounded operations", () => {
  const plans = Array.from({ length: 10 }, (_, i) => loadSetupBatch(i + 1));
  assert.deepEqual(
    plans.flatMap((p) => [...new Set(p.shots.map((s) => s.screen.id))]),
    SETUP_IDS,
  );
  assert.equal(
    plans.reduce((n, p) => n + p.shots.length, 0),
    72,
  );
  for (const p of plans) {
    assert.ok(p.shots.length <= 8);
    assert.equal(p.contexts, p.shots.length + 1);
    assert.equal(p.documents, p.shots.length + 2);
    assert.equal(p.phases, p.batch === 10 ? 10 : p.shots.length + 2);
    assert.equal(p.kind, p.batch > 8 ? "fault" : "local-setup");
  }
  for (const n of [0, 11, 1.1, "1", undefined])
    assert.throws(() => loadSetupBatch(n));
  for (const p of plans)
    for (const s of p.shots) {
      assertSetupShot(s);
      assert.throws(() => assertSetupShot({ ...s }));
      assert.throws(() => {
        s.path = "/foreign";
      });
      assert.ok(!s.screen.after && !s.screen.holdRequest && !s.screen.retries);
    }
});
test("exact allocation, duplicate roles/claims, dimension and out-of-plan denial reuse old finite allocator", () => {
  const p = loadSetupBatch(2),
    a = createUnitsCardsAllocation(p, createAccounting());
  claimSetupBatch(p);
  assert.throws(() => claimSetupBatch(p));
  assert.throws(() => claimSetupBatch({ ...p }));
  a.allocate("bootstrap");
  a.own("bootstrap", {});
  for (const s of p.shots) {
    assert.throws(() => a.allocate(s.role, { ...opts(s), locale: "other" }));
    a.allocate(s.role, opts(s));
    a.own(s.role, {});
    assert.throws(() => a.allocate(s.role, opts(s)));
  }
  assert.throws(() => a.allocate("extra"));
  assert.equal(a.summary().contexts, 9);
});
async function doc(batch = 10) {
  const plan = loadSetupBatch(batch),
    s = plan.shots[0],
    accounting = createAccounting(),
    auth = {
      sessionId: "fake-session",
      durableSessionId: "fake-session",
      orgId: "fake-org",
    };
  const policy = createUnitsCardsDocuments(
    base,
    accounting,
    auth,
    plan,
    s.role,
  );
  let url = base + s.path,
    token = "11111111-1111-1111-1111-111111111111",
    admit,
    navigate,
    proof = true,
    hook;
  const frame = {
    url: () => url,
    evaluate: async (fn) => {
      if (fn === observeSetupRoute) {
        await hook?.();
        return proof;
      }
      return token;
    },
  };
  const page = {
    mainFrame: () => frame,
    isClosed: () => false,
    on: (_, f) => {
      navigate = f;
    },
  };
  policy.own(page);
  await policy.install({
    addInitScript: async () => {},
    exposeBinding: async (_, f) => {
      admit = f;
    },
  });
  const enter = () =>
    admit({ page, frame }, token, {
      origin: new URL(url).origin,
      pathname: new URL(url).pathname,
    });
  assert.equal(enter(), true);
  return {
    policy,
    accounting,
    auth,
    s,
    page,
    frame,
    enter,
    setUrl(v) {
      url = v;
      navigate(frame);
    },
    setToken(v) {
      token = v;
    },
    setProof(v) {
      proof = v;
    },
    setHook(v) {
      hook = v;
    },
  };
}
test("error consumes one armed same-document exact route phase, concurrent completions idempotent; no cap reset", async () => {
  const f = await doc();
  const cap = await f.policy.capture({ frame: () => f.frame });
  assert.ok(cap);
  f.policy.consume(cap);
  await f.policy.armSetupTransition();
  f.setUrl(base + f.s.finalPath);
  await Promise.all([
    f.policy.finishSetupTransition(),
    f.policy.finishSetupTransition(),
  ]);
  assert.equal(f.policy.summary().admitted, 1);
  assert.equal(f.policy.summary().touches, 1);
  assert.equal(f.policy.summary().routePhasesConsumed, 2);
  assert.equal(f.enter(), false);
});
test("route admission rejects reload, reencoded/duplicate/extra query, hash, foreign ID and reverse path", async () => {
  for (const change of [
    (s) => s.finalPath + "?x=1",
    (s) => s.finalPath + "?x=1&x=1",
    (s) => s.finalPath + "#x",
    (s) => s.finalPath.replace("/products/", "/%70roducts/"),
    (s) => s.finalPath + "foreign",
    (s) => s.path,
  ]) {
    const f = await doc();
    await f.policy.armSetupTransition();
    f.setUrl(base + change(f.s));
    await assert.rejects(() => f.policy.finishSetupTransition());
  }
  const f = await doc();
  assert.equal(f.enter(), false);
  assert.ok(f.accounting.state.refusals.length);
});
test("unarmed transition, stale immutable token, changed SDK/identity and sticky refusal never consume phase", async () => {
  const actions = [
    async (f) => {},
    async (f) => {
      await f.policy.armSetupTransition();
      f.setToken("22222222-2222-2222-2222-222222222222");
    },
    async (f) => {
      await f.policy.armSetupTransition();
      f.setProof(false);
    },
    async (f) => {
      await f.policy.armSetupTransition();
      f.auth.sessionId = "foreign";
    },
    async (f) => {
      await f.policy.armSetupTransition();
      f.accounting.refuse("fake");
    },
    async (f) => {
      await f.policy.armSetupTransition();
      f.accounting.uncertain("fake");
    },
    async (f) => {
      await f.policy.armSetupTransition();
      f.setHook(() => {
        f.auth.orgId = "changed";
      });
    },
  ];
  for (const action of actions) {
    const f = await doc();
    await action(f);
    f.setUrl(base + f.s.finalPath);
    await assert.rejects(() => f.policy.finishSetupTransition());
    assert.equal(f.policy.summary().routePhasesConsumed, 1);
  }
});
test("ordinary setup does not gain error route capability", async () => {
  const f = await doc(1);
  await assert.rejects(() => f.policy.armSetupTransition());
  f.setUrl(base + "/th/finished-goods/new");
  assert.ok(f.accounting.state.refusals.length);
});
function storage({
  before = null,
  intent = "draft",
  failWrite = false,
  continuation,
  initialName = "",
} = {}) {
  const scope = vm.createContext({ DOMException, name: initialName });
  vm.runInContext(
    `class Storage {constructor(){this.values=new Map()}getItem(k){return this.values.get(k)??null}setItem(k,v){this.values.set(k,String(v))}removeItem(k){this.values.delete(k)}clear(){this.values.clear()}}; globalThis.Storage=Storage;globalThis.localStorage=new Storage();globalThis.sessionStorage=new Storage();globalThis.location={origin:'http://localhost:3173'};globalThis.top=globalThis;`,
    scope,
  );
  scope.before = before;
  vm.runInContext(
    `if(before!==null)localStorage.setItem('fg-product:fake:fake:new',before);localStorage.setItem('unrelated','keep');`,
    scope,
  );
  scope.args = {
    origin: base,
    entries: [{ area: "local", key: "fg-product:fake:fake:new", intent }],
    failWrite,
    continuation,
  };
  vm.runInContext(`(${installLocalStateLease.toString()})(args)`, scope);
  return {
    run: (s) => vm.runInContext(s, scope),
    summary: () =>
      JSON.parse(
        vm.runInContext("JSON.stringify(__s3LocalStateLease.summary())", scope),
      ),
  };
}
test("local draft lease restores only own absent key and preserves unrelated state", () => {
  const s = storage();
  s.run(`localStorage.setItem('fg-product:fake:fake:new','draft')`);
  s.run("__s3LocalStateLease.restore()");
  assert.equal(s.run("localStorage.getItem('fg-product:fake:fake:new')"), null);
  assert.equal(s.run("localStorage.getItem('unrelated')"), "keep");
  assert.equal(s.summary().entries[0].restored, true);
});
test("preexisting draft is refused intact; preference prestate is restored exactly", () => {
  const s = storage({ before: "preexisting" });
  assert.throws(() =>
    s.run(`localStorage.setItem('fg-product:fake:fake:new','bad')`),
  );
  s.run("__s3LocalStateLease.restore()");
  assert.equal(
    s.run("localStorage.getItem('fg-product:fake:fake:new')"),
    "preexisting",
  );
  assert.deepEqual(s.summary().failures, ["preexisting-draft"]);
  const p = storage({ before: "preference", intent: "preference" });
  p.run(`localStorage.setItem('fg-product:fake:fake:new','new')`);
  p.run("__s3LocalStateLease.restore()");
  assert.equal(
    p.run("localStorage.getItem('fg-product:fake:fake:new')"),
    "preference",
  );
});
test("restore conflict, global clear and exact own-key failure remain bounded and visible", () => {
  const s = storage();
  s.run(
    `localStorage.setItem('fg-product:fake:fake:new','own');localStorage.values.set('fg-product:fake:fake:new','foreign');__s3LocalStateLease.restore()`,
  );
  assert.equal(
    s.run("localStorage.getItem('fg-product:fake:fake:new')"),
    "foreign",
  );
  assert.deepEqual(s.summary().failures, ["restore-conflict"]);
  const c = storage();
  assert.throws(() => c.run("localStorage.clear()"));
  assert.equal(c.run("localStorage.getItem('unrelated')"), "keep");
  const f = storage({ failWrite: true });
  assert.throws(() =>
    f.run(`localStorage.setItem('fg-product:fake:fake:new','unsaved')`),
  );
  f.run(`localStorage.setItem('unrelated','still-works')`);
  assert.equal(f.summary().entries[0].failedWrites, 1);
  assert.equal(f.summary().failures.length, 0);
  f.run("__s3LocalStateLease.restore()");
  assert.equal(f.summary().entries[0].restored, true);
});
test("fault capability requires exact plan; pending and error match exact query and argument keys/values only", () => {
  for (const batch of [9, 10]) {
    const shot = loadSetupBatch(batch).shots[0],
      spec = setupReadFault(shot),
      f = createCaptureReadFault(spec);
    assert.throws(() => createCaptureReadFault({ ...spec }));
    const sub = (id, path, args) => ({
      type: "ModifyQuerySet",
      modifications: [
        { type: "Add", queryId: id, udfPath: path, args: [args] },
      ],
    });
    f.client(sub(1, shot.fault.query, shot.fault.args), "read");
    f.client(
      sub(2, shot.fault.query, { ...shot.fault.args, foreign: true }),
      "read",
    );
    f.client(sub(3, "foreign:query", shot.fault.args), "read");
    const m = {
      type: "Transition",
      startVersion: { querySet: 1 },
      endVersion: { querySet: 2 },
      modifications: [1, 2, 3].map((queryId) => ({
        type: "QueryUpdated",
        queryId,
        value: "FAKE",
        journal: "fake",
      })),
    };
    const out = f.server(m);
    assert.deepEqual(out.startVersion, m.startVersion);
    assert.deepEqual(out.endVersion, m.endVersion);
    assert.deepEqual(out.modifications.slice(-2), m.modifications.slice(-2));
    assert.equal(out.modifications.length, batch === 9 ? 2 : 3);
    if (batch === 10) assert.equal(out.modifications[0].type, "QueryFailed");
    for (const type of [
      "ActionResponse",
      "MutationResponse",
      "AuthError",
      "Ping",
    ])
      assert.equal(f.server({ ...m, type }).type, type);
    for (const kind of ["mutation", "action", "deny", undefined])
      assert.throws(() =>
        f.client(sub(4, shot.fault.query, shot.fault.args), kind),
      );
    f.client(
      {
        type: "ModifyQuerySet",
        modifications: [{ type: "Remove", queryId: 1 }],
      },
      "read",
    );
    assert.deepEqual(f.server(m), m);
  }
});
test("step runner refuses fabricated shot before page access", async () => {
  await assert.rejects(() =>
    runSetupSteps({}, { ...loadSetupBatch(1).shots[0] }, {}, {}),
  );
});

test("current HTTP/auth permission body, mutation final-send accounting and worker blocker are byte-identical to accepted boundary", async () => {
  const { readFileSync } = await import("node:fs");
  const current = readFileSync("scripts/ui-loop/s3/runtime-guards.mjs", "utf8");
  const old = readFileSync(
    "output/ui-loop/s3/loop-5/accepted-initial-boundary/scripts/ui-loop/s3/runtime-guards.mjs",
    "utf8",
  );
  const span = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
  assert.equal(
    span(
      current,
      "export const REVIEWED",
      "export async function installContextFence",
    ),
    span(
      old,
      "export const REVIEWED",
      "export async function installContextFence",
    ),
  );
  assert.equal(
    span(current, "  await context.route(", "  await context.routeWebSocket"),
    span(old, "  await context.route(", "  await context.routeWebSocket"),
  );
  assert.equal(
    span(
      current,
      "  await context.addInitScript(() => {",
      "  await context.route(",
    ),
    span(
      old,
      "  await context.addInitScript(() => {",
      "  await context.route(",
    ),
  );
});

test("only the exact injected Convex read Error is expected; raw errors remain retained and all other causes fail", async () => {
  const {
    isExpectedSetupError,
    SETUP_READ_ERROR_MESSAGE,
    inspectSetupConsoleError,
  } = await import("./setup-error-evidence.mjs");
  const shot = loadSetupBatch(10).shots[0];
  assert.equal(
    isExpectedSetupError(shot, {
      name: "Error",
      message: SETUP_READ_ERROR_MESSAGE,
    }),
    true,
  );
  for (const delta of [
    { name: "TypeError" },
    { message: SETUP_READ_ERROR_MESSAGE + " SECRET" },
    { argumentsCount: 2 },
    { message: "capture: simulated temporary read failure" },
  ])
    assert.equal(
      isExpectedSetupError(shot, {
        name: "Error",
        message: SETUP_READ_ERROR_MESSAGE,
        ...delta,
      }),
      false,
    );
  assert.equal(
    isExpectedSetupError(loadSetupBatch(9).shots[0], {
      name: "Error",
      message: SETUP_READ_ERROR_MESSAGE,
    }),
    false,
  );
  const plain = await inspectSetupConsoleError({
    args: () => [{ evaluate: async (fn) => fn(SETUP_READ_ERROR_MESSAGE) }],
  });
  assert.equal(isExpectedSetupError(shot, plain), false);
  const error = await inspectSetupConsoleError({
    args: () => [
      { evaluate: async (fn) => fn(Error(SETUP_READ_ERROR_MESSAGE)) },
    ],
  });
  assert.equal(isExpectedSetupError(shot, error), true);
});

test("setup durable ledger blocks crash, duplicate/out-of-order, failed receipt and continuation; no reset path", async () => {
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { openSetupSeriesAttempt } = await import("./setup-series-ledger.mjs");
  const roots = [];
  const dir = () => {
    const d = mkdtempSync(join(tmpdir(), "s3-setup-ledger-"));
    roots.push(d);
    return d;
  };
  try {
    const crash = dir();
    const first = openSetupSeriesAttempt(1, crash);
    assert.equal(first.loadPlan().batch, 1);
    assert.throws(() => openSetupSeriesAttempt(1, crash));
    first.fail("operation");
    assert.throws(() => openSetupSeriesAttempt(2, crash));
    assert.equal(
      JSON.parse(readFileSync(join(crash, "series.json"))).status,
      "failed",
    );
    const order = dir();
    assert.throws(() => openSetupSeriesAttempt(2, order));
    assert.equal(
      JSON.parse(readFileSync(join(order, "series.json"))).status,
      "failed",
    );
    assert.throws(() => openSetupSeriesAttempt(1, order));
    const bad = dir(),
      attempt = openSetupSeriesAttempt(1, bad);
    attempt.loadPlan();
    const path = join(bad, "receipt.json");
    writeFileSync(path, JSON.stringify({ fullSuccess: true }));
    assert.throws(() => attempt.finish(path));
    assert.equal(
      JSON.parse(readFileSync(join(bad, "series.json"))).status,
      "failed",
    );
  } finally {
    for (const d of roots) rmSync(d, { recursive: true, force: true });
  }
});

test("guard remount recognizes exact fields independent of object property order, retains own draft and restores original absence", () => {
  const continuation = "11111111-1111-1111-1111-111111111111";
  const first = storage({ continuation });
  first.run(`localStorage.setItem('fg-product:fake:fake:new','owned')`);
  const initialName = first.run("name");
  const second = storage({ continuation, before: "owned", initialName });
  assert.deepEqual(second.summary().failures, []);
  assert.equal(second.summary().entries[0].writes, 1);
  second.run("__s3LocalStateLease.restore()");
  assert.equal(
    second.run("localStorage.getItem('fg-product:fake:fake:new')"),
    null,
  );
  assert.equal(second.run("name"), "");
  const foreign = storage({
    continuation: "22222222-2222-2222-2222-222222222222",
    before: "owned",
    initialName,
  });
  assert.ok(foreign.summary().failures.includes("foreign-window-name"));
  assert.throws(() =>
    foreign.run(`localStorage.setItem('fg-product:fake:fake:new','other')`),
  );
  const conflict = storage({ continuation, before: "different", initialName });
  assert.ok(conflict.summary().failures.includes("remount-ownership-conflict"));
  conflict.run("__s3LocalStateLease.restore()");
  assert.equal(
    conflict.run("localStorage.getItem('fg-product:fake:fake:new')"),
    "different",
  );
});

test("setup ledger advances exactly once from a complete synthetic receipt and rejects replay", async () => {
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { openSetupSeriesAttempt } = await import("./setup-series-ledger.mjs");
  const dir = mkdtempSync(join(tmpdir(), "s3-setup-ledger-positive-"));
  try {
    const attempt = openSetupSeriesAttempt(1, dir),
      plan = attempt.loadPlan();
    const r = {
      seriesAttemptId: attempt.attemptId,
      seriesBatch: 1,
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
        stateEvidence: { passed: true },
        localState: { closed: true, failures: [], entries: [] },
        setupSteps: s.screen.steps.map((_, index) => ({
          index,
          completed: true,
        })),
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
    const path = join(dir, "synthetic.json");
    writeFileSync(path, JSON.stringify(r));
    attempt.finish(path);
    const state = JSON.parse(readFileSync(join(dir, "series.json")));
    assert.equal(state.nextBatch, 2);
    assert.equal(state.status, "ready");
    assert.throws(() => attempt.finish(path));
    assert.throws(() => openSetupSeriesAttempt(1, dir));
    assert.equal(
      JSON.parse(readFileSync(join(dir, "series.json"))).status,
      "failed",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exact fault evidence reports only static query names and substitution counts, never IDs/args or unrelated frames", () => {
  const s = loadSetupBatch(10).shots[0],
    events = [],
    f = createCaptureReadFault(setupReadFault(s), (e) => events.push(e));
  f.client(
    {
      type: "ModifyQuerySet",
      modifications: [
        {
          type: "Add",
          queryId: 17,
          udfPath: s.fault.query,
          args: [s.fault.args],
        },
      ],
    },
    "read",
  );
  f.server({
    type: "Transition",
    modifications: [
      { type: "QueryUpdated", queryId: 17, value: "PRIVATE-FAKE-VALUE" },
    ],
  });
  assert.deepEqual(
    events.map((e) => e.phase),
    ["subscription", "substitution"],
  );
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes("queryId"));
  assert.ok(!serialized.includes("PRIVATE"));
  assert.ok(Object.values(s.fault.args).every((v) => !serialized.includes(v)));
  assert.equal(events[0].matched, 1);
  assert.equal(events[1].changed, 1);
});

test("only five fixed setup definitions own one foreground; exact opener index, static title and query-free initial path", () => {
  const entries = Array.from({ length: 10 }, (_, i) => loadSetupBatch(i + 1))
    .flatMap((p) => p.shots)
    .filter((s) => s.entry.foreground);
  assert.equal(entries.length, 20);
  assert.deepEqual(
    [...new Set(entries.map((s) => s.screen.id))],
    [
      "fg-filters",
      "fg-product-cancel",
      "fg-packing-review",
      "fg-batch-storage",
      "fg-batch-editor",
    ],
  );
  for (const s of entries) {
    assert.equal(new URL(s.path, base).search, "");
    assert.equal(new URL(s.path, base).hash, "");
    assert.ok(s.screen.steps[s.entry.foreground.openingStep].click);
    assert.equal(s.entry.foreground.entries, 1);
    assert.ok(s.entry.foreground.title[s.locale]);
  }
});

test("stopped released setup boundary retains its exact archived transitive helpers and immutable runner", async () => {
  const { readFileSync } = await import("node:fs");
  const { sha256 } = await import("./recorded-build.mjs");
  const boundary = JSON.parse(
    readFileSync(
      "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-fault-boundary.json",
    ),
  );
  assert.equal(boundary.liveRelease, "root-reviewed-finite-setup-series");
  const frozen =
    "output/ui-loop/s3/offline-first-failure/stopped-boundary/scripts/ui-loop/s3/";
  const visit = (file, seen = new Set()) => {
    if (seen.has(file)) return seen;
    seen.add(file);
    const text = readFileSync(frozen + file, "utf8");
    for (const match of text.matchAll(
      /(?:from\s*|import\s*\()['"]\.\/([^'"]+\.mjs)['"]/g,
    ))
      visit(match[1], seen);
    return seen;
  };
  const expected = visit("setup-series-runtime.mjs");
  expected.delete("setup-series-runtime.mjs");
  assert.deepEqual(
    Object.keys(boundary.helperHashes).sort(),
    [...expected].sort(),
  );
  for (const [file, hash] of Object.entries(boundary.helperHashes))
    assert.equal(sha256(readFileSync(frozen + file)), hash, file);
  assert.equal(
    sha256(readFileSync("scripts/ui-loop/s3/setup-series-runtime.mjs")),
    boundary.runnerSha256,
  );
  assert.equal(
    sha256(
      readFileSync(
        "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-fault-series-plan.json",
      ),
    ),
    boundary.planSha256,
  );
});

test("guard lease ownership loss refuses the next owned write before storage changes", () => {
  const lease = storage({
    continuation: "11111111-1111-1111-1111-111111111111",
  });
  lease.run("localStorage.setItem('fg-product:fake:fake:new','owned')");
  lease.run("name='foreign'");
  assert.throws(() =>
    lease.run("localStorage.setItem('fg-product:fake:fake:new','changed')"),
  );
  assert.equal(
    lease.run("localStorage.getItem('fg-product:fake:fake:new')"),
    "owned",
  );
  assert.ok(
    lease.summary().failures.includes("window-name-ownership-conflict"),
  );
});
