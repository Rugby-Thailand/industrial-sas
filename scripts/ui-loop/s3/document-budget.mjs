import {
  installSdkBindingObserver,
  matchesOwnedTicketRemoval,
  ownedSdkTokenProof,
  ownedSdkTouchProof,
  SESSION_TOUCH_INTENTS,
} from "./auth-capabilities.mjs";
import {
  compareDiagnosticUrls,
  observeOwnedSdk,
} from "./document-diagnostics.mjs";
// Compatibility operation only. No generic capture budget or navigation reset.
// HTTP redirects do not execute init scripts and cannot admit another document.
export function createCompatibilityDocuments(base, accounting) {
  const origin = new URL(base).origin;
  const plan = Object.freeze(["/th/sign-in", "/th/finished-goods"]);
  let ownedPage;
  const records = [];
  let current;
  const live = (record) => {
    if (
      !record ||
      record !== current ||
      !ownedPage ||
      ownedPage.isClosed() ||
      record.frame !== ownedPage.mainFrame() ||
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length ||
      accounting.state.transportsClosed
    )
      return false;
    const url = new URL(record.frame.url());
    return (
      url.origin === origin &&
      url.pathname === record.path &&
      !url.username &&
      !url.password
    );
  };
  const admit = ({ page, frame }, token, initial) => {
    // Blank documents, popups and subframes do not consume this main-page plan.
    if (
      page !== ownedPage ||
      frame !== page.mainFrame() ||
      frame.url() === "about:blank"
    )
      return false;
    const url = new URL(frame.url());
    current = undefined; // A new document cannot inherit the previous allowance.
    if (
      initial?.origin !== url.origin ||
      initial?.pathname !== url.pathname ||
      typeof token !== "string" ||
      !/^[0-9a-f-]{36}$/.test(token) ||
      records.some((r) => r.token === token) ||
      records.length >= plan.length ||
      url.origin !== origin ||
      url.pathname !== plan[records.length] ||
      url.username ||
      url.password ||
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length ||
      accounting.state.transportsClosed
    ) {
      accounting.refuse("Unplanned compatibility document");
      return false;
    }
    current = {
      frame,
      token,
      path: plan[records.length],
      used: false,
      sessionTouches: new Set(),
      initialUrl: frame.url(),
    };
    records.push(current);
    return true;
  };
  const identity = (frame) =>
    frame.evaluate(async () => {
      const admitted = await globalThis.__s3DocumentReady;
      return admitted === true ? globalThis.__s3DocumentToken : undefined;
    });
  const captures = new WeakMap();
  let captureSequence = 0;
  return {
    own(page) {
      if (ownedPage) throw Error("Compatibility page already owned");
      ownedPage = page;
    },
    async install(context) {
      await context.addInitScript(installSdkBindingObserver);
      await context.exposeBinding("__s3AdmitDocument", admit);
      await context.addInitScript(() => {
        // getRandomValues also exists in initial blank/non-secure frames.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const hex = Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        const token = [
          hex.slice(0, 8),
          hex.slice(8, 12),
          hex.slice(12, 16),
          hex.slice(16, 20),
          hex.slice(20),
        ].join("-");
        Object.defineProperty(globalThis, "__s3DocumentToken", {
          value: token,
        });
        Object.defineProperty(globalThis, "__s3DocumentReady", {
          value: globalThis
            .__s3AdmitDocument(token, {
              origin: location.origin,
              pathname: location.pathname,
            })
            .catch(() => false),
        });
      });
    },
    async diagnose(request, { sessionId, suppliedToken } = {}) {
      // Snapshot before the caller adds this request's refusal. No live()/capture()
      // dependency: prior refusal must not erase URL or identity diagnostics.
      const record = current;
      let frame;
      try {
        frame = request.frame();
      } catch {
        /* no document */
      }
      const ownedPageMatches = Boolean(
        frame &&
        ownedPage &&
        (frame === ownedPage.mainFrame() || frame.page?.() === ownedPage),
      );
      const mainFrameMatches = Boolean(
        frame && ownedPage && frame === ownedPage.mainFrame(),
      );
      const currentRecordMatches = Boolean(record && frame === record.frame);
      const snapshot = {
        ownedPageMatches,
        mainFrameMatches,
        currentRecordMatches,
        ownedPageClosed: Boolean(ownedPage?.isClosed()),
        stickyRefusal: accounting.state.refusals.length > 0,
        preexistingUncertainty: accounting.state.uncertainties.length > 0,
        transportsClosed: accounting.state.transportsClosed,
        againstAdmittedInitial: compareDiagnosticUrls(
          request.url(),
          currentRecordMatches ? record.initialUrl : undefined,
        ),
        againstCurrent: compareDiagnosticUrls(
          request.url(),
          mainFrameMatches ? frame.url() : undefined,
        ),
      };
      if (
        mainFrameMatches &&
        currentRecordMatches &&
        !snapshot.ownedPageClosed
      ) {
        try {
          const url = new URL(frame.url());
          if (url.origin === origin && url.pathname === record.path) {
            const observed = await frame.evaluate(observeOwnedSdk, {
              sessionId,
              documentToken: record.token,
              suppliedToken,
            });
            // Whitelist again at the Node boundary; no arbitrary evaluated data
            // (including a test double or unexpected SDK object) reaches logs.
            snapshot.sdk = Object.fromEntries(
              [
                "documentTokenMatches",
                "ownedSessionMatches",
                "activeSessionMatches",
                "ownedClientSessionMatches",
                "duplicateOwnedClientSession",
                "suppliedTokenPresent",
                "suppliedTokenMatches",
                "sessionMinter",
                "sdkBindingMatches",
              ].map((key) => [
                key,
                typeof observed?.[key] === "boolean" ? observed[key] : null,
              ]),
            );
          }
        } catch {
          snapshot.sdkUnavailable = true;
        }
      }
      return snapshot;
    },
    async capture(
      request,
      {
        purpose = "environment-touch",
        sessionId,
        orgId,
        suppliedToken,
        intent,
      } = {},
    ) {
      try {
        const frame = request.frame();
        if (!ownedPage || frame !== ownedPage.mainFrame()) return undefined;
        const token = await identity(frame);
        const record = current;
        if (!live(record) || token !== record.token) return undefined;
        if (purpose === "environment-touch" && record.used) return undefined;
        if (
          !["environment-touch", "cache", "tokens", "session-touch"].includes(
            purpose,
          )
        )
          return undefined;
        if (
          purpose === "session-touch" &&
          intent !== undefined &&
          !SESSION_TOUCH_INTENTS.includes(intent)
        )
          return undefined;
        const touchKey = intent ?? "[absent]";
        if (purpose === "session-touch" && record.sessionTouches.has(touchKey))
          return undefined;
        const view =
          purpose === "environment-touch"
            ? undefined
            : await frame.evaluate(() => ({
                token: globalThis.__s3DocumentToken,
                url: location.href,
                tabState:
                  typeof document.hasFocus === "function"
                    ? document.hasFocus()
                      ? "focused"
                      : document.visibilityState === "visible"
                        ? "visible"
                        : document.visibilityState === "hidden"
                          ? "hidden"
                          : undefined
                    : undefined,
              }));
        if (
          !live(record) ||
          (view && (view.url !== frame.url() || view.token !== record.token))
        )
          return undefined;
        const sdkArgs =
          (purpose === "tokens" && typeof suppliedToken === "string") ||
          purpose === "session-touch"
            ? {
                sessionId,
                orgId,
                suppliedToken,
                documentToken: record.token,
                expectedUrl: view.url,
                expectedTabState: view.tabState,
                bindingKey: `${record.token}:${++captureSequence}`,
                bindingPurpose: purpose === "session-touch" ? "touch" : "token",
              }
            : undefined;
        const sdkState = {
          verified: sdkArgs
            ? (purpose === "session-touch"
                ? ownedSdkTouchProof
                : ownedSdkTokenProof)(
                await frame.evaluate(observeOwnedSdk, {
                  ...sdkArgs,
                  bindSdk: true,
                }),
              )
            : false,
        };
        if (!live(record) || (view && frame.url() !== view.url))
          return undefined;
        const capability = Object.freeze({
          available: () =>
            live(record) &&
            (purpose !== "environment-touch" || !record.used) &&
            (purpose !== "session-touch" ||
              !record.sessionTouches.has(touchKey)),
          matchesUrl: (url) =>
            Boolean(view && view.url === url && frame.url() === url),
          matchesInitialTicketRemoval: (url, ticket) =>
            Boolean(
              view &&
              frame.url() === view.url &&
              matchesOwnedTicketRemoval(
                url,
                record.initialUrl,
                view.url,
                ticket,
              ),
            ),
          matchesOwnedToken: (value, expectedSession, expectedOrg) =>
            Boolean(
              sdkState.verified &&
              sdkArgs &&
              value === sdkArgs.suppliedToken &&
              expectedSession === sdkArgs.sessionId &&
              expectedOrg === sdkArgs.orgId,
            ),
          matchesOwnedTouch: (expectedSession, expectedOrg, expectedIntent) =>
            Boolean(
              purpose === "session-touch" &&
              sdkState.verified &&
              sdkArgs &&
              expectedSession === sdkArgs.sessionId &&
              expectedOrg === sdkArgs.orgId &&
              (expectedIntent ?? "[absent]") === touchKey &&
              !record.sessionTouches.has(touchKey),
            ),
          signIn: () => new URL(frame.url()).pathname === "/th/sign-in",
          tabState: view?.tabState,
        });
        captures.set(capability, {
          record,
          purpose,
          view,
          sdkArgs,
          sdkState,
          touchKey,
        });
        return capability;
      } catch {
        return undefined;
      }
    },
    async verify(capability) {
      const capture = capability && captures.get(capability);
      const record = capture?.record;
      if (!live(record) || !capability.available()) return false;
      try {
        if (
          (await identity(record.frame)) !== record.token ||
          !capability.available()
        )
          return false;
        if (capture.view) {
          const now = await record.frame.evaluate(() => ({
            token: globalThis.__s3DocumentToken,
            url: location.href,
            tabState:
              typeof document.hasFocus === "function"
                ? document.hasFocus()
                  ? "focused"
                  : document.visibilityState === "visible"
                    ? "visible"
                    : document.visibilityState === "hidden"
                      ? "hidden"
                      : undefined
                : undefined,
          }));
          if (
            now.token !== record.token ||
            now.url !== capture.view.url ||
            (capture.purpose === "tokens" &&
              now.tabState !== capture.view.tabState)
          )
            return false;
        }
        if (capture.sdkArgs) {
          capture.sdkState.verified = false;
          capture.sdkState.verified = (
            capture.purpose === "session-touch"
              ? ownedSdkTouchProof
              : ownedSdkTokenProof
          )(await record.frame.evaluate(observeOwnedSdk, capture.sdkArgs));
          if (
            !capture.sdkState.verified ||
            record.frame.url() !== capture.view.url
          )
            return false;
        }
        return capability.available();
      } catch {
        return false;
      }
    },
    consume(capability) {
      const capture = capability && captures.get(capability);
      const record = capture?.record;
      if (
        capture?.purpose !== "environment-touch" ||
        !live(record) ||
        record.used
      )
        throw Error("Touch document no longer available");
      record.used = true;
    },
    consumeSessionTouch(capability) {
      const capture = capability && captures.get(capability);
      if (
        capture?.purpose !== "session-touch" ||
        !capability.available() ||
        !capture.sdkState.verified
      )
        throw Error("Session touch document no longer available");
      capture.record.sessionTouches.add(capture.touchKey);
    },
    sessionTouchSummary: () =>
      records.map((record, index) => ({
        document: index + 1,
        intents: [...record.sessionTouches],
      })),
    summary: () => ({
      operation: "compatibility",
      documentBudget: plan.length,
      plannedPaths: [...plan],
      admitted: records.length,
      touches: records.filter((r) => r.used).length,
    }),
  };
}
