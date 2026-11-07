import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createAccounting } from "./runtime-guards.mjs";
import { createAuthDrain } from "./auth-drain.mjs";
import {
  createSessionProgress,
  observePageReadiness,
  collectFailureReadiness,
  safeErrorType,
  countBackendFrame,
  READINESS_TEST_IDS,
} from "./session-diagnostics.mjs";
const secret = "SECRET_TOKEN_https://private.invalid/?ticket=SECRET_ID";
const expected = [
  "goto",
  "catalogue-url",
  "clerk-session",
  "session-binding",
  "product-link",
  "convex-token",
  "callback-entered",
  "callback-completed",
];
async function runSession(
  failing,
  {
    errorName = "TimeoutError",
    durableMatches = true,
    stopFails = false,
    absentSession = false,
    grantFails = false,
    cleanupRefusal = false,
    disconnectDuringCleanup = false,
  } = {},
) {
  const events = [],
    calls = [],
    logs = [];
  const accounting = createAccounting();
  let disconnected;
  let current = "about:blank";
  const page = new EventEmitter();
  if (stopFails)
    page.off = () => {
      throw Error(secret);
    };
  const fail = (phase) => {
    calls.push(phase);
    if (failing === phase) {
      const e = Error(secret);
      e.name = errorName;
      throw e;
    }
  };
  Object.assign(page, {
    url: () => current,
    isClosed: () => false,
    goto: async (_, options) => {
      assert.equal(options.timeout, 180000);
      fail("goto");
      current = "http://localhost:3173/th/sign-in";
    },
    waitForURL: async (pattern, options) => {
      assert.equal(pattern, "**/th/finished-goods");
      assert.equal(options.timeout, 180000);
      fail("catalogue-url");
      current = "http://localhost:3173/th/finished-goods";
    },
    waitForFunction: async (...args) => {
      assert.equal(args.length, 1);
      fail("clerk-session");
    },
    evaluate: async (fn) => {
      if (fn.name === "observeReadinessDom")
        return {
          readyState: "complete",
          mainPresent: true,
          headingPresent: true,
          productLinkCount: 0,
          knownTestIds: { "panel-WAREHOUSE_MISSING": true },
          unapproved: secret,
        };
      if (fn.toString().includes("navigator.language"))
        return { locale: "en-US", timezone: "UTC" };
      if (fn.toString().includes("session.id")) {
        fail("session-binding");
        return absentSession ? undefined : "sess_fake_owned";
      }
      if (fn.toString().includes("getToken")) {
        fail("convex-token");
        return secret;
      }
      throw Error("Unexpected fake evaluation");
    },
    locator: (selector) => {
      assert.equal(selector, "main a[href*='/finished-goods/products/']");
      return {
        first: () => ({
          waitFor: async (options) => {
            assert.equal(options.timeout, 60000);
            fail("product-link");
          },
        }),
      };
    },
  });
  let localPermissionReady = false;
  const context = {
    newPage: async () => {
      assert.equal(localPermissionReady, true);
      return page;
    },
  };
  const source = readFileSync(new URL("./session.mjs", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replaceAll("export ", "");
  const globals = {
    Buffer,
    URL,
    console: { error: (line) => logs.push(line) },
    process: {
      loadEnvFile: () => {},
      env: {
        NEXT_PUBLIC_CONVEX_URL: "http://localhost:3370",
        CONVEX_DEPLOYMENT: "local:fake",
        CLERK_SECRET_KEY: "sk_test_fake",
        ALLOW_LOCAL_TEST_SEED: "true",
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
          "pk_test_" +
          Buffer.from("fake.clerk.accounts.dev$").toString("base64"),
        LOCAL_TEST_CLERK_ORG_ID: "org_fake",
        LOCAL_TEST_CLERK_USER_ID: "user_fake",
      },
    },
    readFileSync: () => JSON.stringify({ warehouseId: "fake" }),
    createClerkClient: () => ({}),
    getCookieSuffix: async () => "fake",
    stage3AppBase: () => "http://localhost:3173",
    grantAppLocalNetwork: async (ownedContext, base) => {
      assert.equal(ownedContext, context);
      assert.equal(base, "http://localhost:3173");
      if (grantFails) throw Error(secret);
      localPermissionReady = true;
    },
    ownedAuthLifecycle: () => ({
      path: "fake-private-receipt",
      createTicket: async () => ({ token: secret }),
      beginSignIn: () => {},
      recordSignInResponse: () => {},
    }),
    loadReviewedCacheAction: () => ({}),
    chromium: {
      launch: async () => ({
        on: (_, listener) => {
          disconnected = listener;
        },
      }),
    },
    createCompatibilityDocuments: (_, __, auth) => {
      auth.sessionId = absentSession ? undefined : "sess_fake_owned";
      auth.durableSessionId = absentSession
        ? undefined
        : durableMatches
          ? "sess_fake_owned"
          : "foreign";
      return {
        own: () => {},
        summary: () => ({ admitted: 1 }),
        sessionTouchSummary: () => [],
      };
    },
    createFencedContext: async (_, __, contexts) => {
      contexts.push(context);
      return context;
    },
    createAccounting,
    createAuthDrain,
    closeOwnedContext: () => {},
    closeOwnedRuntime: async ({ beforeBrowserClose }) => {
      calls.push("cleanup");
      if (disconnectDuringCleanup) disconnected();
      beforeBrowserClose?.();
      disconnected();
      if (cleanupRefusal) accounting.refuse("late shutdown refusal");
      return [];
    },
    ConvexHttpClient: class {
      setAuth(value) {
        assert.equal(value, secret);
      }
    },
    makeFunctionReference: () => {},
    createSessionProgress,
    observePageReadiness,
    collectFailureReadiness,
    safeErrorType,
  };
  const sandbox = vm.createContext(globals);
  vm.runInContext(source + "\nglobalThis.runSession=withSession;", sandbox);
  let thrown;
  try {
    await sandbox.runSession(
      async () => {
        fail("callback");
      },
      {
        accounting,
        onDiagnostic: (event) => {
          events.push(event);
          if (event.kind === "session-checkpoint")
            calls.push("checkpoint:" + event.phase);
        },
      },
    );
  } catch (error) {
    thrown = error;
  }
  return { events, calls, logs, thrown, accounting };
}
test("installed withSession emits every successful existing step immediately and retains original waits", async () => {
  const f = await runSession();
  assert.equal(f.thrown, undefined);
  assert.deepEqual(
    f.events.filter((x) => x.kind === "session-checkpoint").map((x) => x.phase),
    expected,
  );
  assert.equal(
    f.events.find((x) => x.phase === "session-binding").durableOwnedMatches,
    true,
  );
  assert.equal(
    f.events.find((x) => x.phase === "convex-token").tokenPresent,
    true,
  );
  assert.equal(f.calls.at(-1), "cleanup");
  assert.equal(f.accounting.state.sessionsClosed, true);
  assert.ok(!JSON.stringify(f.events).includes(secret));
});
test("local network grant failure prevents first navigation and still reaches owned cleanup", async () => {
  const f = await runSession(undefined, { grantFails: true });
  assert.ok(f.thrown);
  assert.deepEqual(f.calls, ["cleanup"]);
  assert.equal(
    f.events.some((event) => event.kind === "session-checkpoint"),
    false,
  );
  assert.doesNotMatch(JSON.stringify(f.events), /SECRET_TOKEN/);
  assert.equal(f.accounting.state.sessionsClosed, true);
});
test("installed withSession records exact failing wait before teardown without later checkpoints or raw errors", async () => {
  for (const phase of expected
    .filter((x) => !x.startsWith("callback-"))
    .concat("callback")) {
    const f = await runSession(phase);
    assert.ok(f.thrown);
    const failure = f.events.find((x) => x.kind === "session-failure");
    assert.equal(failure.phase, phase);
    assert.equal(failure.errorType, "TimeoutError");
    const checkpoints = f.events
      .filter((x) => x.kind === "session-checkpoint")
      .map((x) => x.phase);
    assert.deepEqual(
      checkpoints,
      phase === "callback"
        ? expected.slice(0, -1)
        : expected.slice(0, expected.indexOf(phase)),
    );
    assert.ok(f.events.find((x) => x.kind === "session-failure-readiness"));
    assert.equal(f.calls.at(-1), "cleanup");
    assert.equal(f.accounting.state.sessionsClosed, true);
    assert.doesNotMatch(
      JSON.stringify({ events: f.events, logs: f.logs }),
      /SECRET_TOKEN|private\.invalid|SECRET_ID/,
    );
  }
});
test("unknown error names are redacted and durable-match flag does not weaken existing assertion", async () => {
  const f = await runSession("product-link", { errorName: secret });
  assert.equal(
    f.events.find((x) => x.kind === "session-failure").errorType,
    "OtherError",
  );
  const mismatch = await runSession(undefined, { durableMatches: false });
  assert.equal(
    mismatch.events.find((x) => x.phase === "session-binding")
      .durableOwnedMatches,
    false,
  );
  const absent = await runSession(undefined, { absentSession: true });
  assert.equal(
    absent.events.find((x) => x.phase === "session-binding")
      .durableOwnedMatches,
    false,
  );
  assert.equal(mismatch.thrown, undefined); // Diagnostics add no assertion or policy allowance.
});
test("bounded console and backend observations retain only fixed counters and error classes", () => {
  const page = new EventEmitter(),
    obs = observePageReadiness(page);
  page.emit("console", {
    type: () => "error",
    text: () => "[CONVEX Q(fake)] " + secret,
  });
  page.emit("console", {
    type: () => "warning",
    text: () => "Clerk development keys " + secret,
  });
  const e = Error(secret);
  e.name = "TypeError";
  page.emit("pageerror", e);
  const socket = new EventEmitter();
  socket.url = () => "ws://127.0.0.1:3370/api/fake/sync?token=" + secret;
  page.emit("websocket", socket);
  socket.emit("framereceived", {
    payload: JSON.stringify({
      type: "Transition",
      modifications: [
        { type: "QueryFailed", queryId: secret, errorMessage: secret },
      ],
    }),
  });
  socket.emit("framereceived", {
    payload: JSON.stringify({ type: "AuthError", error: secret }),
  });
  socket.emit("framereceived", {
    payload: JSON.stringify({ type: "TransitionChunk", chunk: secret }),
  });
  socket.emit("socketerror", secret);
  socket.emit("close");
  const result = obs.snapshot();
  assert.equal(result.backend.queryErrors, 1);
  assert.equal(result.backend.authErrors, 1);
  assert.equal(result.backend.uninspectedTransitionChunks, 1);
  assert.equal(result.backend.socketsWithFrames, 1);
  assert.equal(result.console["convex-query-error"], 1);
  assert.equal(result.pageErrors.TypeError, 1);
  assert.doesNotMatch(
    JSON.stringify(result),
    /SECRET_TOKEN|queryId|errorMessage|private\.invalid/,
  );
  obs.stop();
  assert.equal(page.listenerCount("console"), 0);
  assert.equal(socket.listenerCount("framereceived"), 0);
});
test("UI snapshot excludes arbitrary DOM values and screenshot refuses anything except exact catalogue", async () => {
  for (const url of [
    "http://localhost:3173/th/sign-in?ticket=" + secret,
    "http://localhost:3173/th/finished-goods?secret=" + secret,
    "http://foreign.invalid/th/finished-goods",
    "http://localhost:3173/th/finished-goods#x",
  ]) {
    let shots = 0;
    const page = {
      isClosed: () => false,
      url: () => url,
      evaluate: async () => ({
        readyState: secret,
        mainPresent: secret,
        productLinkCount: secret,
        knownTestIds: { "workspace-query-error": true, [secret]: true },
      }),
      screenshot: async () => {
        shots++;
        throw Error(secret);
      },
    };
    const r = await collectFailureReadiness(page, {
      base: "http://localhost:3173",
      screenshotPath: "output/ui-loop/s3/loop-1/readiness-failure-123.png",
    });
    assert.equal(shots, 0);
    assert.equal(r.dom.readyState, "unknown");
    assert.equal(r.dom.productLinkCount, null);
    assert.equal(r.dom.knownTestIds["workspace-query-error"], true);
    assert.deepEqual(Object.keys(r.dom.knownTestIds), [...READINESS_TEST_IDS]);
    assert.doesNotMatch(
      JSON.stringify(r),
      /SECRET_TOKEN|private\.invalid|foreign\.invalid/,
    );
  }
});
test("hung read-only DOM observation is bounded and cannot prevent caller teardown", async () => {
  let cleaned = false;
  const page = {
    url: () => "http://localhost:3173/th/sign-in",
    isClosed: () => false,
    evaluate: () => new Promise(() => {}),
  };
  let r;
  try {
    r = await collectFailureReadiness(page, { base: "http://localhost:3173" });
  } finally {
    cleaned = true;
  }
  assert.equal(r.dom.available, false);
  assert.equal(r.dom.errorType, "TimeoutError");
  assert.equal(cleaned, true);
});
test("historical reviewed helper hashes remain archived; proposed setup route changes are separately hash-bound", () => {
  const receipt = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/route-transition-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const changes = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/token-refresh-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(
    Object.keys(changes).sort(),
    [
      "auth-http.mjs",
      "auth-capabilities.mjs",
      "document-diagnostics.mjs",
      "document-budget.mjs",
    ].sort(),
  );
  const drain = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/auth-drain-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(Object.keys(drain).sort(), [
    "runtime-guards.mjs",
    "session-teardown.mjs",
  ]);
  const focus = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/focus-runtime-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(Object.keys(focus), ["document-budget.mjs"]);
  const calibration = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/calibration-implementation-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(Object.keys(calibration), ["document-budget.mjs"]);
  const unitsCards = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/units-cards-implementation-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(Object.keys(unitsCards), ["document-budget.mjs"]);
  const initialSeries = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/initial-series-loop5-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).authorizedHelperChanges;
  assert.deepEqual(Object.keys(initialSeries), ["document-budget.mjs"]);
  const build = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/plans/ui-improvement-loop-2026-11-04/stages/s3/units-cards-loop5-boundary.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(Object.keys(build.authorizedBuildMetadataChanges), [
    "clerk-cache-action.mjs",
  ]);
  const cacheSource = readFileSync(
    new URL("./clerk-cache-action.mjs", import.meta.url),
    "utf8",
  );
  assert.equal(
    createHash("sha256")
      .update(cacheSource.slice(cacheSource.indexOf("const header =")))
      .digest("hex"),
    "10f16a84c4521a4497862c947050a3af8e9fb2a67cbddcc59efc50ead5da2906",
  );
  for (const [name, hash] of Object.entries(receipt.helpers)) {
    if (name === "session.mjs") continue;
    const actual = createHash("sha256")
      .update(
        readFileSync(
          [
            "document-budget.mjs",
            "auth-drain.mjs",
            "document-diagnostics.mjs",
            "runtime-guards.mjs",
            "capture-read-faults.mjs",
          ].includes(name)
            ? "output/ui-loop/s3/loop-5/accepted-initial-boundary/scripts/ui-loop/s3/" +
                name
            : new URL("./" + name, import.meta.url),
        ),
      )
      .digest("hex");
    assert.equal(
      actual,
      build.authorizedBuildMetadataChanges[name] ??
        initialSeries[name] ??
        unitsCards[name] ??
        calibration[name] ??
        focus[name] ??
        drain[name] ??
        changes[name] ??
        hash,
      name,
    );
  }
});
test("frame parser limits unparseable or oversized data without retaining payloads", () => {
  const counts = {
    queryErrors: 0,
    authErrors: 0,
    fatalErrors: 0,
    unparsedFrames: 0,
    oversizeFrames: 0,
    uninspectedTransitionChunks: 0,
  };
  countBackendFrame(secret, counts);
  countBackendFrame("X".repeat(1048577), counts);
  assert.equal(counts.unparsedFrames, 1);
  assert.equal(counts.oversizeFrames, 1);
  assert.doesNotMatch(JSON.stringify(counts), /SECRET_TOKEN/);
});

test("screenshot is attempted once and discarded if route changes, without logging the changed URL", async () => {
  let url = "http://localhost:3173/th/finished-goods",
    shots = 0;
  const page = {
    isClosed: () => false,
    url: () => url,
    evaluate: async () => ({ readyState: "complete" }),
    screenshot: async (options) => {
      shots++;
      assert.equal(options.fullPage, false);
      assert.equal(options.timeout, 2000);
      url = "http://localhost:3173/th/sign-in?ticket=" + secret;
      return Buffer.from("fake test bytes, never written");
    },
  };
  const result = await collectFailureReadiness(page, {
    base: "http://localhost:3173",
    screenshotPath: "output/ui-loop/s3/loop-1/readiness-failure-123.png",
  });
  assert.equal(shots, 1);
  assert.equal(result.screenshot.saved, false);
  assert.equal(result.screenshot.reason, "route-changed");
  assert.doesNotMatch(JSON.stringify(result), /SECRET_TOKEN|private\.invalid/);
});

test("checkpoint precedes the next wait and observer-detach failure still reaches exact cleanup", async () => {
  const success = await runSession();
  assert.ok(
    success.calls.indexOf("checkpoint:catalogue-url") <
      success.calls.indexOf("clerk-session"),
  );
  assert.ok(
    success.calls.indexOf("checkpoint:product-link") <
      success.calls.indexOf("convex-token"),
  );
  const failure = await runSession("product-link", { stopFails: true });
  assert.equal(failure.calls.at(-1), "cleanup");
  assert.equal(failure.accounting.state.sessionsClosed, true);
  assert.ok(
    failure.events.some((x) => x.kind === "session-observer-stop-failed"),
  );
  assert.doesNotMatch(
    JSON.stringify(failure.events),
    /SECRET_TOKEN|private\.invalid/,
  );
});

test("late shutdown accounting failure is thrown with retained diagnostics after successful callback checkpoints", async () => {
  const f = await runSession(undefined, { cleanupRefusal: true });
  assert.ok(f.thrown);
  assert.equal(
    f.events.some(
      (e) =>
        e.kind === "session-checkpoint" && e.phase === "callback-completed",
    ),
    true,
  );
  assert.equal(f.calls.at(-1), "cleanup");
  assert.equal(f.accounting.state.refusals.length, 1);
  assert.equal(f.accounting.safe(), false);
  assert.ok(f.logs.some((line) => line.includes("sessionFailure")));
});

test("browser disconnect during drain remains uncertain while explicit browser close does not", async () => {
  const unexpected = await runSession(undefined, {
    disconnectDuringCleanup: true,
  });
  assert.ok(unexpected.thrown);
  assert.ok(unexpected.accounting.state.uncertainties.length);
  assert.equal(unexpected.accounting.safe(), false);
  const normal = await runSession();
  assert.equal(normal.thrown, undefined);
  assert.equal(normal.accounting.state.uncertainties.length, 0);
});
