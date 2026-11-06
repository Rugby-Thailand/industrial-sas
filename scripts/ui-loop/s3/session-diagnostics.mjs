import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { classifyDocumentPath } from "./document-diagnostics.mjs";
export const SESSION_PHASES = Object.freeze([
  "setup",
  "goto",
  "catalogue-url",
  "clerk-session",
  "session-binding",
  "product-link",
  "convex-token",
  "callback-setup",
  "callback",
  "post-callback",
]);
export function safeErrorType(error) {
  return [
    "TimeoutError",
    "Error",
    "TypeError",
    "ReferenceError",
    "SyntaxError",
    "RangeError",
    "AbortError",
  ].includes(error?.name)
    ? error.name
    : "OtherError";
}
export function createSessionProgress(emit) {
  let phase = "setup",
    failure;
  const completed = [];
  const event = (value) => emit(value);
  const fail = (error) => {
    failure ??= { phase, errorType: safeErrorType(error) };
    return { ...failure };
  };
  return {
    begin(next) {
      if (!SESSION_PHASES.includes(next)) throw Error("Unknown session phase");
      phase = next;
    },
    async step(next, operation, flags) {
      this.begin(next);
      try {
        const result = await operation();
        const safeFlags = {};
        for (const key of [
          "exactCatalogueMatches",
          "durableOwnedMatches",
          "tokenPresent",
        ]) {
          const value = flags?.(result)?.[key];
          if (typeof value === "boolean") safeFlags[key] = value;
        }
        completed.push(next);
        event({ kind: "session-checkpoint", phase: next, ...safeFlags });
        return result;
      } catch (error) {
        fail(error);
        throw error;
      }
    },
    callbackEntered() {
      this.begin("callback");
      completed.push("callback-entered");
      event({ kind: "session-checkpoint", phase: "callback-entered" });
    },
    callbackCompleted() {
      completed.push("callback-completed");
      event({ kind: "session-checkpoint", phase: "callback-completed" });
    },
    fail,
    summary: () => ({
      completed: [...completed],
      failure: failure ? { ...failure } : null,
    }),
  };
}
const classes = [
  "clerk-test-warning",
  "convex-query-error",
  "convex-auth-error",
  "websocket-error",
  "react-error",
  "other-error",
  "other-warning",
];
export function classifyConsole(text, type = "error") {
  if (/Clerk.*development keys|development keys.*Clerk/i.test(text))
    return "clerk-test-warning";
  if (/\[CONVEX Q\(|\[CONVEX Q\]/.test(text)) return "convex-query-error";
  if (/convex.*(authentication|auth error|token.*failed)/i.test(text))
    return "convex-auth-error";
  if (/websocket.*(failed|error|closed)/i.test(text)) return "websocket-error";
  if (/Minified React error|React error|Hydration failed/i.test(text))
    return "react-error";
  return type === "warning" ? "other-warning" : "other-error";
}
export function countBackendFrame(payload, counts) {
  if (
    (typeof payload === "string"
      ? Buffer.byteLength(payload)
      : (payload?.length ?? 0)) > 1048576
  ) {
    counts.oversizeFrames++;
    return;
  }
  try {
    const message = JSON.parse(String(payload));
    if (message.type === "Transition" && Array.isArray(message.modifications))
      counts.queryErrors += message.modifications
        .slice(0, 10000)
        .filter((x) => x?.type === "QueryFailed").length;
    if (message.type === "TransitionChunk")
      counts.uninspectedTransitionChunks++;
    if (message.type === "AuthError") counts.authErrors++;
    if (message.type === "FatalError") counts.fatalErrors++;
  } catch {
    counts.unparsedFrames++;
  }
}
export function observePageReadiness(page) {
  const cleanup = [];
  const consoleCounts = Object.fromEntries(classes.map((key) => [key, 0]));
  const pageErrors = Object.fromEntries(
    [
      "TimeoutError",
      "Error",
      "TypeError",
      "ReferenceError",
      "SyntaxError",
      "RangeError",
      "AbortError",
      "OtherError",
    ].map((key) => [key, 0]),
  );
  const backend = {
    nativeSocketEvents: 0,
    socketsWithFrames: 0,
    closedEvents: 0,
    socketErrors: 0,
    framesReceived: 0,
    queryErrors: 0,
    authErrors: 0,
    fatalErrors: 0,
    unparsedFrames: 0,
    oversizeFrames: 0,
    uninspectedTransitionChunks: 0,
  };
  const listen = (emitter, event, fn) => {
    emitter.on(event, fn);
    cleanup.push(() => emitter.off(event, fn));
  };
  listen(page, "console", (msg) => {
    if (["error", "warning"].includes(msg.type()))
      consoleCounts[classifyConsole(msg.text(), msg.type())]++;
  });
  listen(page, "pageerror", (error) => {
    pageErrors[safeErrorType(error)]++;
  });
  listen(page, "websocket", (socket) => {
    let url;
    try {
      url = new URL(socket.url());
    } catch {
      return;
    }
    if (
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "3370" ||
      !/^\/api\/[^/]+\/sync$/.test(url.pathname)
    )
      return;
    backend.nativeSocketEvents++;
    let received = false;
    listen(socket, "framereceived", ({ payload }) => {
      if (!received) {
        received = true;
        backend.socketsWithFrames++;
      }
      backend.framesReceived++;
      countBackendFrame(payload, backend);
    });
    listen(socket, "close", () => {
      backend.closedEvents++;
    });
    listen(socket, "socketerror", () => {
      backend.socketErrors++;
    });
  });
  return {
    snapshot: () => ({
      console: { ...consoleCounts },
      pageErrors: { ...pageErrors },
      backend: { ...backend },
    }),
    stop: () => {
      for (const remove of cleanup.splice(0)) remove();
    },
  };
}
export const READINESS_TEST_IDS = Object.freeze([
  "panel-LOADING",
  "route-loading",
  "panel-DENIED",
  "panel-ERROR",
  "panel-LEDGER_ERROR",
  "panel-BACKEND_MISSING",
  "panel-SIGN_IN_REQUIRED",
  "panel-WAREHOUSE_MISSING",
  "panel-WAREHOUSE_UNAVAILABLE",
  "warehouse-gate-select",
  "not-found",
  "workspace-query-error",
  "route-error",
]);
export function observeReadinessDom(testIds) {
  const links = [
    ...document.querySelectorAll("main a[href*='/finished-goods/products/']"),
  ].slice(0, 10000);
  const visible = (element) =>
    Boolean(element.getClientRects().length) &&
    getComputedStyle(element).visibility !== "hidden";
  return {
    readyState: document.readyState,
    mainPresent: Boolean(document.querySelector("main")),
    headerPresent: Boolean(document.querySelector('header,[role="banner"]')),
    headingPresent: Boolean(document.querySelector('h1,[role="heading"]')),
    productLinkCount: links.length,
    visibleProductLinkCount: links.filter(visible).length,
    firstProductLinkVisible: links.length ? visible(links[0]) : false,
    mainAlertCount: document.querySelectorAll('main [role="alert"]').length,
    knownTestIds: Object.fromEntries(
      testIds.map((id) => [
        id,
        Boolean(document.querySelector(`[data-testid="${id}"]`)),
      ]),
    ),
  };
}
const bounded = async (operation, ms) => {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = Error();
          e.name = "TimeoutError";
          reject(e);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
export async function collectFailureReadiness(
  page,
  { base, observation, guardConnectionAttempts = 0, screenshotPath } = {},
) {
  const route = () => {
    try {
      return {
        originMatches: new URL(page.url()).origin === base,
        pathClass: classifyDocumentPath(page.url()),
        exactCatalogueMatches: page.url() === base + "/th/finished-goods",
      };
    } catch {
      return {
        originMatches: false,
        pathClass: "[unavailable]",
        exactCatalogueMatches: false,
      };
    }
  };
  const result = {
    kind: "session-failure-readiness",
    pageClosed: !page || page.isClosed(),
    ...route(),
    dom: { available: false },
    screenshot: { attempted: false, saved: false },
  };
  if (!result.pageClosed) {
    try {
      const raw = await bounded(
        () => page.evaluate(observeReadinessDom, READINESS_TEST_IDS),
        1500,
      );
      const count = (value) =>
        Number.isInteger(value) && value >= 0 ? Math.min(value, 10000) : null;
      result.dom = {
        available: true,
        readyState: ["loading", "interactive", "complete"].includes(
          raw?.readyState,
        )
          ? raw.readyState
          : "unknown",
        mainPresent: raw?.mainPresent === true,
        headerPresent: raw?.headerPresent === true,
        headingPresent: raw?.headingPresent === true,
        productLinkCount: count(raw?.productLinkCount),
        visibleProductLinkCount: count(raw?.visibleProductLinkCount),
        firstProductLinkVisible: raw?.firstProductLinkVisible === true,
        mainAlertCount: count(raw?.mainAlertCount),
        knownTestIds: Object.fromEntries(
          READINESS_TEST_IDS.map((id) => [
            id,
            raw?.knownTestIds?.[id] === true,
          ]),
        ),
      };
    } catch (error) {
      result.dom = { available: false, errorType: safeErrorType(error) };
    }
    if (
      screenshotPath &&
      /^output\/ui-loop\/s3\/loop-1\/readiness-failure-\d+\.png$/.test(
        screenshotPath,
      ) &&
      result.exactCatalogueMatches &&
      route().exactCatalogueMatches
    ) {
      result.screenshot.attempted = true;
      try {
        const bytes = await bounded(
          () =>
            page.screenshot({ type: "png", fullPage: false, timeout: 2000 }),
          2500,
        );
        if (route().exactCatalogueMatches) {
          mkdirSync(dirname(screenshotPath), { recursive: true });
          writeFileSync(screenshotPath, bytes, { mode: 0o600, flag: "wx" });
          result.screenshot = {
            attempted: true,
            saved: true,
            path: screenshotPath,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            viewportOnly: true,
          };
        } else result.screenshot.reason = "route-changed";
      } catch (error) {
        result.screenshot.errorType = safeErrorType(error);
      }
    }
  }
  const stats = observation?.snapshot();
  if (stats) {
    result.observed = stats;
    result.observed.backend.guardConnectionAttempts = guardConnectionAttempts;
    result.observed.backend.socketEventCoverageMatchesGuard =
      stats.backend.nativeSocketEvents === guardConnectionAttempts;
  }
  return result;
}
