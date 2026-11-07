import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as currentDocuments from "./document-budget.mjs";
import * as currentPlan from "./setup-series-plan.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
import { createAuthDrain } from "./auth-drain.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { captureOwnedState } from "./capture-owned-core.mjs";
import { runSetupSteps } from "./setup-execution.mjs";
import {
  snapshotForegroundPrecondition,
  recordSetupDiagnostic,
  setupDiagnosticSummary,
  redactSetupError,
} from "./setup-diagnostics.mjs";
const archived =
  "output/ui-loop/s3/offline-first-failure/stopped-boundary/scripts/ui-loop/s3/";
const priorDocuments = await import(
  pathToFileURL(resolve(archived + "document-budget.mjs"))
);
const priorPlan = await import(
  pathToFileURL(resolve(archived + "setup-series-plan.mjs"))
);
const base = "http://localhost:3173";

async function fixture(
  documents = currentDocuments,
  plans = currentPlan,
  { spec = true, admitted = true } = {},
) {
  const plan = plans.loadSetupBatch(1),
    shot = plan.shots[spec ? 0 : 4];
  const accounting = createAccounting(),
    auth = {
      sessionId: "fake-owned",
      durableSessionId: "fake-owned",
      orgId: "fake-org",
    };
  let url = base + shot.path,
    closed = false,
    main,
    admit,
    evaluates = 0;
  const token = "11111111-1111-1111-1111-111111111111";
  const frame = {
    url: () => url,
    evaluate: async (fn) => {
      evaluates++;
      return fn.name === "observeSetupForeground" ? url : token;
    },
  };
  main = frame;
  const locator = {
    count: async () => 1,
    evaluate: async () => {
      evaluates++;
      return true;
    },
  };
  const page = {
    mainFrame: () => main,
    isClosed: () => closed,
    on: () => {},
    getByRole: () => locator,
  };
  const policy = documents.createUnitsCardsDocuments(
    base,
    accounting,
    auth,
    plan,
    shot.role,
  );
  policy.own(page);
  await policy.install({
    addInitScript: async () => {},
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
  });
  const enter = () =>
    admit({ page, frame }, token, {
      origin: base,
      pathname: new URL(url).pathname,
    });
  if (admitted) assert.equal(enter(), true);
  return {
    policy,
    accounting,
    auth,
    shot,
    page,
    frame,
    enter,
    evaluates: () => evaluates,
    setUrl: (v) => {
      url = v;
    },
    close: () => {
      closed = true;
    },
    foreignFrame: () => {
      main = {};
    },
  };
}
const scenarios = [
  ["opening index", () => {}, 99, "openingIndexMatches", false],
  [
    "no admitted record",
    () => {},
    0,
    "recordPresent",
    false,
    { admitted: false },
  ],
  ["unplanned spec", () => {}, 0, "plannedSpecPresent", false, { spec: false }],
  [
    "earlier refusal",
    (f) => f.accounting.refuse("fake prior refusal"),
    0,
    "preexistingRefusalCount",
    1,
  ],
  [
    "earlier uncertainty",
    (f) => f.accounting.uncertain("fake prior uncertainty"),
    0,
    "preexistingUncertaintyCount",
    1,
  ],
  [
    "closed transport",
    (f) => {
      f.accounting.state.transportsClosed = true;
    },
    0,
    "transportsClosed",
    true,
  ],
  ["closed own page", (f) => f.close(), 0, "pageClosed", true],
  ["foreign main frame", (f) => f.foreignFrame(), 0, "mainFrameMatches", false],
  [
    "different raw URL",
    (f) => f.setUrl(base + f.shot.path + "?fake=SECRET"),
    0,
    "exactUrlMatches",
    false,
  ],
  [
    "different origin",
    (f) => f.setUrl("http://foreign.invalid" + f.shot.path),
    0,
    "originMatches",
    false,
  ],
  [
    "different path",
    (f) => f.setUrl(base + "/secret-dynamic-path"),
    0,
    "recordPathMatches",
    false,
  ],
  [
    "URL credentials",
    (f) => f.setUrl("http://SECRET:SECRET@localhost:3173" + f.shot.path),
    0,
    "credentialsAbsent",
    false,
  ],
  [
    "missing durable identity",
    (f) => {
      f.auth.durableSessionId = undefined;
    },
    0,
    "durableIdentityPresent",
    false,
  ],
  [
    "different identity",
    (f) => {
      f.auth.sessionId = "SECRET_FOREIGN";
    },
    0,
    "sessionEqualsDurable",
    false,
  ],
  [
    "closing",
    (f) => {
      f.auth.closing = true;
    },
    0,
    "authClosing",
    true,
  ],
  [
    "already armed",
    async (f) => {
      await f.policy.armSetupForeground(0);
    },
    0,
    "armed",
    true,
  ],
  [
    "proof present",
    async (f) => {
      await f.policy.armSetupForeground(0);
    },
    0,
    "proofPresent",
    true,
  ],
  [
    "already consumed",
    async (f) => {
      await f.policy.armSetupForeground(0);
      f.setUrl(base + f.shot.path + "?overlay_R_fixture_=1");
      await f.policy.finishSetupForeground();
    },
    0,
    "consumed",
    true,
  ],
  [
    "reload clears current",
    (f) => {
      assert.equal(f.enter(), false);
    },
    0,
    "currentRecordMatches",
    false,
  ],
];
for (const [name, change, index, field, expected, opts] of scenarios) {
  test(`foreground precondition ${name}: synchronous redacted snapshot, unchanged actual rejection and accounting`, async () => {
    const outcomes = [];
    for (const [docs, plans] of [
      [priorDocuments, priorPlan],
      [currentDocuments, currentPlan],
    ]) {
      const f = await fixture(docs, plans, opts);
      await change(f);
      const before = JSON.stringify(f.accounting.state),
        evaluations = f.evaluates();
      await assert.rejects(f.policy.armSetupForeground(index), {
        message: "Unplanned setup foreground",
      });
      assert.equal(
        f.evaluates(),
        evaluations,
        "no new browser evaluation/async work at initial rejection",
      );
      assert.equal(
        JSON.stringify(f.accounting.state),
        before,
        "snapshot does not add refusal/uncertainty or mutate accounting",
      );
      if (docs === currentDocuments) {
        const trace = setupDiagnosticSummary(f.accounting).events;
        const last = trace.at(-1);
        assert.equal(last.kind, "foreground-arm-rejected");
        assert.equal(last[field], expected);
        assert.equal(trace.at(-2).kind, "foreground-arm-start");
        assert.ok(!JSON.stringify(trace).includes("SECRET"));
        assert.ok(!JSON.stringify(trace).includes("fake-owned"));
      }
      const cap = await f.policy.capture({ frame: () => f.frame });
      outcomes.push({
        summary: f.policy.summary(),
        capture: Boolean(cap),
        verify: cap ? await f.policy.verify(cap) : false,
        state: f.accounting.state,
      });
    }
    assert.deepEqual(
      outcomes[1],
      outcomes[0],
      "actual admission/capture/verify behavior matches stopped policy",
    );
  });
}
test("valid actual arm remains valid and does not emit failure or change counters", async () => {
  for (const [docs, plans] of [
    [priorDocuments, priorPlan],
    [currentDocuments, currentPlan],
  ]) {
    const f = await fixture(docs, plans),
      before = f.policy.summary();
    const cap = await f.policy.capture({ frame: () => f.frame });
    assert.ok(cap);
    assert.equal(await f.policy.verify(cap), true);
    await f.policy.armSetupForeground(0);
    assert.deepEqual(f.policy.summary(), before);
    assert.equal(await f.policy.verify(cap), true);
    assert.equal(
      setupDiagnosticSummary(f.accounting).events.filter(
        (e) => e.kind === "foreground-arm-rejected",
      ).length,
      0,
    );
  }
});
test("pure snapshot covers phase/proof/ownership flags without identity, URLs or arbitrary fields", () => {
  const accounting = createAccounting(),
    frame = { url: () => base + "/th/finished-goods" },
    record = { frame, path: "/th/finished-goods" };
  const args = {
    spec: { openingStep: 0 },
    index: 0,
    foregroundProof: undefined,
    foregroundArmed: false,
    foregroundConsumed: 0,
    phasesConsumed: 1,
    record,
    current: record,
    ownedPage: { isClosed: () => false, mainFrame: () => frame },
    origin: base,
    destination: frame.url(),
    auth: { sessionId: "SECRET", durableSessionId: "SECRET", closing: false },
    accounting,
  };
  for (const [patch, field, value] of [
    [{ phasesConsumed: 2 }, "phaseCountMatches", false],
    [{ phasesConsumed: 0 }, "phaseCount", 0],
    [{ current: {} }, "currentRecordMatches", false],
    [{ ownedPage: undefined }, "ownedPagePresent", false],
    [{ foregroundConsumed: 1 }, "consumedCount", 1],
    [{ foregroundProof: {} }, "proofPresent", true],
    [{ record: undefined }, "recordPresent", false],
  ])
    assert.equal(
      snapshotForegroundPrecondition({ ...args, ...patch })[field],
      value,
    );
  const snapshot = snapshotForegroundPrecondition(args);
  assert.ok(!JSON.stringify(snapshot).includes("SECRET"));
  assert.ok(
    Object.values(snapshot).every(
      (v) => v === null || typeof v === "boolean" || typeof v === "number",
    ),
  );
  const broken = snapshotForegroundPrecondition({
    ...args,
    ownedPage: {
      isClosed: () => {
        throw Error("SECRET");
      },
    },
  });
  assert.equal(broken.pageClosed, null);
});
test("setup and actual HTTP lifecycle share monotonic order across scoped accounting; no accounting changes from diagnostics", () => {
  const accounting = createAccounting(),
    events = [];
  const scopes = createScopedAuthDrains(accounting, (e) => events.push(e));
  const a = scopes.createScope(),
    b = scopes.createScope();
  const before = JSON.stringify(accounting.state);
  recordSetupDiagnostic(accounting, "setup-start");
  const delivery = a.drain.delivered("auth", 1);
  delivery.fail(Object.assign(Error("SECRET"), { name: "TimeoutError" }));
  recordSetupDiagnostic(b.accounting, "foreground-arm-start");
  const trace = setupDiagnosticSummary(accounting).events;
  assert.deepEqual(
    trace.map((e) => e.kind),
    ["setup-start", "http-lifecycle", "http-lifecycle", "foreground-arm-start"],
  );
  assert.deepEqual(
    trace.map((e) => e.sequence),
    [1, 2, 3, 4],
  );
  assert.ok(
    trace.every(
      (e, i) => !i || e.monotonicElapsedMs >= trace[i - 1].monotonicElapsedMs,
    ),
  );
  assert.equal(trace[2].errorType, "TimeoutError");
  assert.equal(events[1].diagnosticTiming.sequence, 3);
  assert.equal(JSON.stringify(accounting.state), before);
  assert.ok(!JSON.stringify(trace).includes("SECRET"));
  const isolated = createAccounting();
  assert.equal(setupDiagnosticSummary(isolated).events.length, 0);
});
test("diagnostic bounds, redaction and read failure cannot throw or add accounting uncertainty", () => {
  const a = createAccounting();
  assert.equal(
    recordSetupDiagnostic(a, "SECRET_KIND", { token: "SECRET" }),
    undefined,
  );
  for (let n = 0; n < 2050; n++)
    recordSetupDiagnostic(a, "setup-start", { token: "SECRET" });
  const trace = setupDiagnosticSummary(a);
  assert.equal(trace.events.length, 2048);
  assert.equal(trace.dropped, 2);
  trace.events[0].kind = "tampered";
  assert.equal(setupDiagnosticSummary(a).events[0].kind, "setup-start");
  assert.equal(recordSetupDiagnostic({}, "setup-start"), undefined);
  assert.deepEqual(redactSetupError(Error("Unplanned setup foreground")), {
    code: "foreground-precondition",
    type: "Error",
  });
  assert.deepEqual(
    redactSetupError(
      Object.assign(Error("https://SECRET?ticket=SECRET"), { name: "SECRET" }),
    ),
    { code: "other-error", type: "OtherError" },
  );
  assert.equal(a.state.refusals.length + a.state.uncertainties.length, 0);
});
test("setup-start is recorded before existing checkpoint fails, without adding page work", async () => {
  const a = createAccounting(),
    shot = currentPlan.loadSetupBatch(1).shots[0];
  let evaluations = 0;
  await assert.rejects(
    runSetupSteps(
      {
        evaluate: async () => {
          evaluations++;
          throw Error("fake checkpoint");
        },
      },
      shot,
      { setupDiagnosticStart: () => recordSetupDiagnostic(a, "setup-start") },
      {},
    ),
    /fake checkpoint/,
  );
  assert.equal(evaluations, 1);
  assert.equal(setupDiagnosticSummary(a).events[0].kind, "setup-start");
});
test("capture retains original setup failure beside local-state and close failures; public fields omit raw values", async () => {
  const out = mkdtempSync(join(tmpdir(), "s3-first-failure-")),
    plan = currentPlan.loadSetupBatch(1),
    shot = plan.shots[0];
  let closed = 0,
    localFailure = 0;
  const page = {
    on() {},
    goto: async () => {
      throw Error("Unplanned setup foreground");
    },
    screenshot: async () => {},
    evaluate: async () => {
      throw Error("Local-state restore deadline");
    },
  };
  const context = { newPage: async () => page };
  try {
    const result = await captureOwnedState(
      {
        base,
        fixture: {},
        unitsCardsPlan: plan,
        createContext: async () => context,
        ownPage() {},
        localStateFailure: () => {
          localFailure++;
        },
        closeContext: async () => {
          closed++;
          throw Error("Scoped auth teardown unsafe");
        },
        setupDiagnostics: () => ({ events: [] }),
      },
      shot.screen,
      shot,
      { out, privateOut: out, axeSource: "", unitsCardsRole: shot.role },
    );
    assert.deepEqual(result.failureEvidence, {
      primary: { code: "foreground-precondition", type: "Error" },
      localState: { code: "local-restore-deadline", type: "Error" },
      close: { code: "scoped-teardown-unsafe", type: "Error" },
    });
    assert.equal(closed, 1);
    assert.equal(localFailure, 1);
    assert.ok(result.error);
    const raw = JSON.parse(readFileSync(result.rawDiagnostics));
    assert.match(raw.error, /Unplanned setup foreground/);
    assert.match(raw.localStateError, /Local-state restore deadline/);
    assert.match(raw.closeError, /Scoped auth teardown unsafe/);
    assert.equal(statSync(result.rawDiagnostics).mode & 0o777, 0o600);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("only diagnostic statements/properties differ: actual policy, transport, awaits and error/cleanup control flow remain identical", async () => {
  const { default: ts } = await import("typescript");
  const semanticTree = (node) => {
    const children = [];
    ts.forEachChild(node, (child) => {
      children.push(semanticTree(child));
    });
    return [
      node.kind,
      !ts.isSourceFile(node) && typeof node.text === "string"
        ? node.text
        : null,
      children,
    ];
  };
  async function normalized(file, text) {
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const transformed = ts.transform(source, [
      (context) => {
        const isDiagnosticStatement = (node) => {
          if (!ts.isExpressionStatement(node)) return false;
          const expr = node.expression;
          if (ts.isCallExpression(expr)) {
            if (
              ts.isIdentifier(expr.expression) &&
              expr.expression.text === "recordSetupDiagnostic"
            )
              return true;
            if (
              ts.isPropertyAccessExpression(expr.expression) &&
              expr.expression.name.text === "setupDiagnosticStart"
            )
              return true;
          }
          if (ts.isBinaryExpression(expr)) {
            const target = expr.left.getText(source);
            return [
              "result.failureEvidence",
              "(result.failureEvidence ??= {}).localState",
              "(result.failureEvidence ??= {}).close",
              "result.setupDiagnostics",
            ].includes(target);
          }
          return false;
        };
        const visit = (node) => {
          if (
            ts.isImportDeclaration(node) &&
            node.moduleSpecifier.text === "./setup-diagnostics.mjs"
          )
            return undefined;
          if (isDiagnosticStatement(node)) return undefined;
          if (
            ts.isIfStatement(node) &&
            isDiagnosticStatement(node.thenStatement)
          )
            return undefined;
          if (
            ts.isPropertyAssignment(node) &&
            [
              "diagnosticTiming",
              "setupDiagnosticStart",
              "setupDiagnostics",
            ].includes(node.name.getText(source))
          )
            return undefined;
          node = ts.visitEachChild(node, visit, context);
          if (
            ts.isIfStatement(node) &&
            ts.isBlock(node.thenStatement) &&
            node.thenStatement.statements.length === 1 &&
            ts.isThrowStatement(node.thenStatement.statements[0])
          )
            return ts.factory.updateIfStatement(
              node,
              node.expression,
              node.thenStatement.statements[0],
              node.elseStatement,
            );
          return node;
        };
        return (root) => ts.visitNode(root, visit);
      },
    ]);
    try {
      return semanticTree(transformed.transformed[0]);
    } finally {
      transformed.dispose();
    }
  }
  for (const file of [
    "document-budget.mjs",
    "auth-drain.mjs",
    "session.mjs",
    "setup-execution.mjs",
    "capture-owned-core.mjs",
  ]) {
    assert.deepEqual(
      await normalized(
        file,
        readFileSync("scripts/ui-loop/s3/" + file, "utf8"),
      ),
      await normalized(file, readFileSync(archived + file, "utf8")),
      file,
    );
  }
  for (const file of [
    "runtime-guards.mjs",
    "document-diagnostics.mjs",
    "setup-route-proof.mjs",
    "setup-foreground-proof.mjs",
    "auth-http.mjs",
    "auth-capabilities.mjs",
    "auth-lifecycle.mjs",
    "context-drain.mjs",
    "session-teardown.mjs",
    "setup-series-runtime.mjs",
  ]) {
    assert.equal(
      readFileSync("scripts/ui-loop/s3/" + file, "utf8"),
      readFileSync(archived + file, "utf8"),
      file,
    );
  }
});

for (const armFirst of [false, true]) {
  test(`installed HTTP timeout ${armFirst ? "after" : "before"} arm rejection records actual order without changing sends`, async () => {
    const f = await fixture();
    f.auth.origin = "https://fake.clerk.accounts.dev";
    let handler,
      fetches = 0,
      aborts = 0;
    const drain = createAuthDrain(f.accounting);
    await installContextFence(
      {
        addInitScript: async () => {},
        exposeBinding: async () => {},
        route: async (_, fn) => {
          handler = fn;
        },
        routeWebSocket: async () => {},
      },
      {
        base,
        auth: f.auth,
        accounting: f.accounting,
        documents: f.policy,
        authDrain: drain,
        nextSocketId: () => assert.fail("No sockets"),
      },
    );
    recordSetupDiagnostic(f.accounting, "setup-start");
    if (armFirst)
      await assert.rejects(
        f.policy.armSetupForeground(99),
        /Unplanned setup foreground/,
      );
    await handler({
      request: () => ({
        url: () =>
          f.auth.origin +
          "/v1/environment?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0&_method=PATCH",
        method: () => "POST",
        postData: () => "",
        headers: () => ({
          "content-type": "application/x-www-form-urlencoded",
        }),
        frame: () => f.frame,
      }),
      fetch: async () => {
        fetches++;
        throw Object.assign(Error("FAKE_PRIVATE_ERROR"), {
          name: "TimeoutError",
        });
      },
      abort: async () => {
        aborts++;
      },
      fulfill: async () => assert.fail("Timeout cannot fulfill"),
    });
    if (!armFirst)
      await assert.rejects(
        f.policy.armSetupForeground(0),
        /Unplanned setup foreground/,
      );
    assert.equal(fetches, 1);
    assert.equal(aborts, 1);
    assert.equal(f.accounting.state.authDeliveries.length, 1);
    assert.equal(f.accounting.state.authDeliveries[0].status, "forwarded");
    assert.equal(f.accounting.state.deliveries.length, 0);
    const events = setupDiagnosticSummary(f.accounting).events;
    const rejected = events.find((e) => e.kind === "foreground-arm-rejected");
    const timeout = events.find(
      (e) => e.kind === "http-lifecycle" && e.errorType === "TimeoutError",
    );
    assert.ok(rejected && timeout);
    assert.equal(rejected.sequence < timeout.sequence, armFirst);
    assert.equal(rejected.preexistingRefusalCount > 0, !armFirst);
    assert.equal(rejected.preexistingUncertaintyCount > 0, !armFirst);
    assert.ok(!JSON.stringify(events).includes("FAKE_PRIVATE_ERROR"));
    assert.equal(await drain.drain(20), "AuthHandlerIncomplete");
  });
}
