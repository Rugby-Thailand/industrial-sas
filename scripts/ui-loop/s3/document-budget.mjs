import { recordSetupDiagnostic } from "./setup-diagnostics.mjs";
import {
  installSetupForegroundObserver,
  observeSetupForeground,
} from "./setup-foreground-proof.mjs";
import { setupTarget } from "./setup-execution.mjs";
import { unitsCardsShot } from "./units-cards-plan.mjs";
import {
  installSetupRouteObserver,
  observeSetupRoute,
} from "./setup-route-proof.mjs";
import { calibrationShot } from "./calibration-plan.mjs";
import { assertFocusPlan } from "./focus-plan.mjs";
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
  classifyDocumentPath,
  observeDocumentIdentity,
} from "./document-diagnostics.mjs";
import {
  installCompatibilityRouteObserver,
  observeCompatibilityRoute,
} from "./route-transition.mjs";
// Compatibility operation only. No generic capture budget or navigation reset.
// HTTP redirects do not execute init scripts and cannot admit another document.
export function createCompatibilityDocuments(base, accounting, auth = {}) {
  return createDocuments(base, accounting, auth);
}
export function createFocusDocuments(
  base,
  accounting,
  auth,
  focusPlan,
  locale,
) {
  assertFocusPlan(focusPlan);
  if (!["th", "en"].includes(locale)) throw Error("Unplanned focus locale");
  return createDocuments(base, accounting, auth, focusPlan.paths[locale]);
}
export function createCalibrationDocuments(base, accounting, auth, plan, role) {
  const shot = calibrationShot(plan, role);
  const documents = createDocuments(base, accounting, auth, shot.path);
  return {
    ...documents,
    summary: () => ({
      ...documents.summary(),
      operation: "calibration-page",
      plannedPaths: [shot.path],
    }),
  };
}
export function createUnitsCardsDocuments(base, accounting, auth, plan, role) {
  const shot = unitsCardsShot(plan, role);
  // Only authenticated units/cards or fixed-series plans supply an exact entry.
  const pathname = new URL(shot.path, base).pathname;
  const documents = createDocuments(
    base,
    accounting,
    auth,
    pathname,
    shot.path,
    plan.operation === "setup-series" && shot.screen.id === "fg-error"
      ? shot
      : undefined,
    plan.operation === "setup-series" && shot.entry.foreground
      ? shot
      : undefined,
  );
  return {
    ...documents,
    summary: () => ({
      ...documents.summary(),
      operation: `${plan.operation}-page`,
      plannedPaths: [shot.path],
      ...(plan.operation === "setup-series" && shot.screen.id === "fg-error"
        ? { plannedPaths: [shot.path, shot.finalPath], routePhaseBudget: 2 }
        : {}),
      ...(plan.operation === "setup-series"
        ? {
            foregroundEntries: documents.foregroundEntries(),
            foregroundBudget: shot.entry.foregroundEntriesMaximum,
          }
        : {}),
      coverage: shot.coverage,
      label: shot.label,
    }),
  };
}
function createDocuments(
  base,
  accounting,
  auth,
  focusPath,
  exactInitialPath = focusPath,
  setupTransition,
  setupForeground,
) {
  const origin = new URL(base).origin;
  const plan = Object.freeze(
    focusPath ? [focusPath] : ["/th/sign-in", "/th/finished-goods"],
  );
  let ownedPage;
  const records = [];
  let current;
  let phasesConsumed = 0;
  let transitionKind = null;
  let transitionPromise;
  let transitionAttempted = false;
  let destination = origin + (exactInitialPath ?? plan[1]);
  let setupArmed = false,
    setupProof,
    setupAdvance;
  const setupFinal = setupTransition
    ? origin + setupTransition.finalPath
    : undefined;
  let foregroundArmed = false,
    foregroundProof,
    foregroundAdvance,
    foregroundConsumed = 0;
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
      ((!focusPath && record.path !== plan[1]) ||
        record.frame.url() === destination) &&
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
      phasesConsumed >= plan.length ||
      url.origin !== origin ||
      url.pathname !== plan[phasesConsumed] ||
      ((focusPath || phasesConsumed === 1) && frame.url() !== destination) ||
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
      path: plan[phasesConsumed],
      used: false,
      sessionTouches: new Set(),
      initialUrl: frame.url(),
    };
    records.push(current);
    phasesConsumed++;
    if (!focusPath && phasesConsumed === 2) transitionKind = "new-document";
    return true;
  };
  const identity = (frame) =>
    frame.evaluate(async () => {
      const admitted = await globalThis.__s3DocumentReady;
      return admitted === true ? globalThis.__s3DocumentToken : undefined;
    });
  const advanceForeground = async (record, token, sessionId) => {
    const available = () =>
      Boolean(
        setupForeground &&
        foregroundProof &&
        record === current &&
        record?.token === token &&
        ownedPage &&
        !ownedPage.isClosed() &&
        record.frame === ownedPage.mainFrame() &&
        auth.durableSessionId === sessionId &&
        auth.sessionId === sessionId &&
        sessionId === foregroundProof.sessionId &&
        auth.orgId === foregroundProof.orgId &&
        !auth.closing &&
        !accounting.state.refusals.length &&
        !accounting.state.uncertainties.length &&
        !accounting.state.transportsClosed,
      );
    if (!available()) return false;
    if (foregroundConsumed) return live(record) && verifyRoute(record);
    if (!foregroundArmed || phasesConsumed !== 1) return false;
    foregroundAdvance ??= (async () => {
      const url = await record.frame.evaluate(
        observeSetupForeground,
        foregroundProof,
      );
      if (typeof url !== "string" || !available() || record.frame.url() !== url)
        return false;
      if (
        (await record.frame.evaluate(
          observeSetupForeground,
          foregroundProof,
        )) !== url ||
        !available()
      )
        return false;
      destination = url;
      record.foregroundProof = foregroundProof;
      foregroundConsumed = 1;
      foregroundArmed = false;
      // The same route/document retains all touch/cache/token caps and initial URL.
      return true;
    })();
    return (await foregroundAdvance) && live(record) && verifyRoute(record);
  };
  const advanceSameDocument = async (record, token, sessionId) => {
    if (setupForeground) return advanceForeground(record, token, sessionId);
    if (setupTransition) {
      const available = () =>
        Boolean(
          setupArmed &&
          setupProof &&
          record === current &&
          token === record?.token &&
          ownedPage &&
          !ownedPage.isClosed() &&
          record.frame === ownedPage.mainFrame() &&
          record.frame.url() === setupFinal &&
          sessionId === auth.durableSessionId &&
          sessionId === setupProof.sessionId &&
          auth.sessionId === sessionId &&
          auth.orgId === setupProof.orgId &&
          !auth.closing &&
          !accounting.state.refusals.length &&
          !accounting.state.uncertainties.length &&
          !accounting.state.transportsClosed,
        );
      if (phasesConsumed === 2)
        return token === record?.token && live(record) && verifyRoute(record);
      if (!available() || phasesConsumed !== 1) return false;
      setupAdvance ??= (async () => {
        if (
          !(await record.frame.evaluate(observeSetupRoute, setupProof)) ||
          !available()
        )
          return false;
        if (
          !(await record.frame.evaluate(observeSetupRoute, setupProof)) ||
          !available()
        )
          return false;
        record.path = new URL(setupFinal).pathname;
        record.setupRouteProof = setupProof;
        destination = setupFinal;
        phasesConsumed = 2;
        setupArmed = false;
        transitionKind = "same-document";
        return true;
      })();
      return (await setupAdvance) && live(record) && verifyRoute(record);
    }
    if (focusPath) return false;
    const ownedSession = auth.durableSessionId;
    const orgId = auth.orgId;
    const available = () =>
      Boolean(
        record &&
        record === current &&
        ownedPage &&
        !ownedPage.isClosed() &&
        record.frame === ownedPage.mainFrame() &&
        record.token === token &&
        record.frame.url() === destination &&
        typeof ownedSession === "string" &&
        ownedSession.length > 0 &&
        sessionId === ownedSession &&
        auth.sessionId === ownedSession &&
        auth.durableSessionId === ownedSession &&
        auth.orgId === orgId &&
        !auth.closing &&
        !accounting.state.refusals.length &&
        !accounting.state.uncertainties.length &&
        !accounting.state.transportsClosed,
      );
    if (!available()) return false;
    if (phasesConsumed === 2) return record.path === plan[1] && live(record);
    if (phasesConsumed !== 1 || record.path !== plan[0]) return false;
    if (transitionPromise)
      return (await transitionPromise) && available() && live(record);
    if (transitionAttempted) return false;
    transitionAttempted = true;
    transitionPromise = (async () => {
      const args = {
        sessionId: ownedSession,
        orgId,
        documentToken: token,
        expectedUrl: destination,
      };
      try {
        if (
          !(await record.frame.evaluate(observeCompatibilityRoute, {
            ...args,
            bind: true,
          })) ||
          !available()
        )
          return false;
        if (
          !(await record.frame.evaluate(observeCompatibilityRoute, {
            ...args,
            bind: false,
          })) ||
          !available()
        )
          return false;
        if (phasesConsumed !== 1 || record.path !== plan[0]) return false;
        // Advance the route, never replace the document or reset its owned caps.
        record.path = plan[1];
        record.routeProof = args;
        phasesConsumed = 2;
        transitionKind = "same-document";
        return true;
      } catch {
        return false;
      }
    })();
    return (await transitionPromise) && available() && live(record);
  };
  const verifyRoute = async (record) => {
    if (record?.foregroundProof) {
      const proof = record.foregroundProof;
      const available = () =>
        live(record) &&
        !auth.closing &&
        auth.durableSessionId === proof.sessionId &&
        auth.sessionId === proof.sessionId &&
        auth.orgId === proof.orgId;
      return Boolean(
        available() &&
        (await record.frame.evaluate(observeSetupForeground, proof)) ===
          destination &&
        available(),
      );
    }
    if (record?.setupRouteProof) {
      const args = record.setupRouteProof;
      const currentProof = () =>
        live(record) &&
        !auth.closing &&
        auth.sessionId === args.sessionId &&
        auth.durableSessionId === args.sessionId &&
        auth.orgId === args.orgId;
      return Boolean(
        currentProof() &&
        (await record.frame.evaluate(observeSetupRoute, args)) &&
        currentProof(),
      );
    }
    if (!record?.routeProof) return true;
    const args = record.routeProof;
    return Boolean(
      live(record) &&
      !auth.closing &&
      auth.sessionId === args.sessionId &&
      auth.durableSessionId === args.sessionId &&
      auth.orgId === args.orgId &&
      (await record.frame.evaluate(observeCompatibilityRoute, args)) &&
      live(record) &&
      !auth.closing &&
      auth.sessionId === args.sessionId &&
      auth.durableSessionId === args.sessionId &&
      auth.orgId === args.orgId,
    );
  };
  // Read-only bounded history evidence. It does not call admit or change caps.
  const navigationTrace = [];
  const pendingNavigation = new Set();
  let navigationSequence = 0;
  let firstSameDocumentTransition;
  let transitionPending = false;
  const pathSnapshot = (url, record) => ({
    originMatches: new URL(url).origin === origin,
    pathClass: classifyDocumentPath(url),
    recordPathClass: record
      ? classifyDocumentPath(origin + record.path)
      : "[absent]",
    expectedDestinationMatches: url === origin + "/th/finished-goods",
  });
  const traceNavigation = (frame) => {
    if (!ownedPage || frame !== ownedPage.mainFrame()) return;
    const sequence = ++navigationSequence;
    const record = current;
    const url = frame.url();
    const path = pathSnapshot(url, record);
    const candidate =
      record && path.originMatches && new URL(url).pathname !== record.path;
    const inCap = sequence <= 12;
    if (
      !inCap &&
      (!candidate || firstSameDocumentTransition || transitionPending)
    )
      return;
    if (candidate) transitionPending = true;
    const task = (async () => {
      let identity;
      try {
        identity = await frame.evaluate(observeDocumentIdentity, record?.token);
      } catch {
        identity = { immutableDocumentTokenMatch: false, documentReady: null };
      }
      const entry = {
        sequence,
        ...path,
        recordPresent: Boolean(record),
        immutableDocumentTokenMatch:
          identity?.immutableDocumentTokenMatch === true,
        documentReady:
          typeof identity?.documentReady === "boolean"
            ? identity.documentReady
            : null,
        sameDocument: Boolean(
          record && identity?.immutableDocumentTokenMatch === true,
        ),
      };
      if (inCap) navigationTrace.push(entry);
      if (
        candidate &&
        entry.sameDocument &&
        (!firstSameDocumentTransition ||
          sequence < firstSameDocumentTransition.sequence)
      )
        firstSameDocumentTransition = entry;
    })().finally(() => {
      pendingNavigation.delete(task);
      if (candidate) transitionPending = false;
    });
    pendingNavigation.add(task);
  };
  const captures = new WeakMap();
  let captureSequence = 0;
  return {
    foregroundEntries: () => foregroundConsumed,
    async setupCaptureUrl() {
      if (
        !live(current) ||
        !(await verifyRoute(current)) ||
        (setupForeground && foregroundConsumed !== 1)
      )
        throw Error("Setup capture document/foreground unconfirmed");
      return destination;
    },
    async armSetupForeground(index) {
      const record = current,
        spec = setupForeground?.entry.foreground;
      recordSetupDiagnostic(accounting, "foreground-arm-start");
      if (
        !spec ||
        index !== spec.openingStep ||
        foregroundProof ||
        foregroundArmed ||
        foregroundConsumed ||
        phasesConsumed !== 1 ||
        !live(record) ||
        auth.closing ||
        !auth.durableSessionId ||
        auth.sessionId !== auth.durableSessionId
      ) {
        recordSetupDiagnostic(accounting, "foreground-arm-rejected", {
          spec,
          index,
          foregroundProof,
          foregroundArmed,
          foregroundConsumed,
          phasesConsumed,
          record,
          current,
          ownedPage,
          origin,
          destination,
          auth,
          accounting,
        });
        throw Error("Unplanned setup foreground");
      }
      const token = await identity(record.frame);
      if (!live(record) || token !== record.token)
        throw Error("Foreground document changed");
      const opener = setupTarget(
        ownedPage,
        setupForeground.screen.steps[index].click,
        setupForeground.locale,
      );
      if ((await opener.count()) !== 1)
        throw Error("Foreground opener is not unique");
      const proof = {
        token,
        sessionId: auth.durableSessionId,
        orgId: auth.orgId,
        initialUrl: destination,
        title: spec.title[setupForeground.locale],
        slot: spec.slot,
        scopeKind: spec.scopeKind,
        bodyText: spec.bodyText,
        bind: false,
      };
      if (
        !(await opener.evaluate(
          (el, p) =>
            globalThis.__s3SetupForegroundProof?.({ ...p, bind: true }, el),
          proof,
        )) ||
        !live(record) ||
        auth.closing ||
        auth.sessionId !== proof.sessionId ||
        auth.durableSessionId !== proof.sessionId ||
        auth.orgId !== proof.orgId
      )
        throw Error("Foreground opener/SDK binding failed");
      foregroundProof = proof;
      foregroundArmed = true;
    },
    async finishSetupForeground() {
      const record = current;
      if (
        !setupForeground ||
        !(await advanceForeground(
          record,
          await identity(record.frame),
          auth.durableSessionId,
        ))
      )
        throw Error("Setup foreground proof failed");
    },
    async armSetupTransition() {
      const record = current;
      if (
        !setupTransition ||
        setupProof ||
        setupArmed ||
        phasesConsumed !== 1 ||
        !live(record) ||
        auth.closing ||
        !auth.durableSessionId ||
        auth.durableSessionId !== auth.sessionId
      )
        throw Error("Setup transition refused");
      const token = await identity(record.frame);
      if (!live(record) || token !== record.token)
        throw Error("Setup transition identity changed");
      const proof = {
        sessionId: auth.durableSessionId,
        orgId: auth.orgId,
        token,
        initialUrl: destination,
        finalUrl: setupFinal,
        bind: false,
      };
      if (
        !(await record.frame.evaluate(observeSetupRoute, {
          ...proof,
          bind: true,
        })) ||
        !live(record) ||
        auth.closing ||
        auth.durableSessionId !== proof.sessionId ||
        auth.sessionId !== proof.sessionId ||
        auth.orgId !== proof.orgId
      )
        throw Error("Setup transition SDK changed");
      setupProof = proof;
      setupArmed = true;
    },
    async finishSetupTransition() {
      const record = current;
      if (
        !setupTransition ||
        !(await advanceSameDocument(
          record,
          await identity(record.frame),
          auth.durableSessionId,
        ))
      )
        throw Error("Setup transition failed");
    },
    own(page) {
      if (ownedPage) throw Error("Compatibility page already owned");
      ownedPage = page;
      ownedPage.on?.("framenavigated", (frame) => {
        traceNavigation(frame);
        if (frame !== ownedPage.mainFrame()) return;
        if (foregroundArmed && frame.url() !== destination) {
          const record = current;
          const task = (async () => {
            try {
              if (
                !(await advanceForeground(
                  record,
                  await identity(frame),
                  auth.durableSessionId,
                ))
              )
                accounting.refuse("Unplanned setup foreground transition");
            } catch {
              accounting.refuse("Unconfirmed setup foreground transition");
            }
          })().finally(() => pendingNavigation.delete(task));
          pendingNavigation.add(task);
          return;
        }
        if (
          (focusPath || phasesConsumed === 2 || transitionPromise) &&
          frame.url() !== destination &&
          !(setupArmed && phasesConsumed === 1 && frame.url() === setupFinal)
        )
          accounting.refuse(
            "Unplanned compatibility route after catalogue transition",
          );
      });
    },
    async install(context) {
      await context.addInitScript(installSdkBindingObserver);
      await context.addInitScript(installCompatibilityRouteObserver);
      if (setupTransition)
        await context.addInitScript(installSetupRouteObserver);
      if (setupForeground)
        await context.addInitScript(installSetupForegroundObserver);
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
      const historyLimit = navigationSequence;
      const currentPath = mainFrameMatches
        ? pathSnapshot(frame.url(), record)
        : undefined;
      const snapshot = {
        immutableDocumentTokenMatch: false,
        documentReady: null,
        documentAdmitted: false,
        currentOriginMatches: currentPath?.originMatches === true,
        currentPathClass: currentPath?.pathClass ?? "[unavailable]",
        recordPathClass: currentPath?.recordPathClass ?? "[unavailable]",
        expectedDestinationMatches:
          currentPath?.expectedDestinationMatches === true,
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
      if (mainFrameMatches && !snapshot.ownedPageClosed) {
        try {
          const identity = await frame.evaluate(
            observeDocumentIdentity,
            record?.token,
          );
          snapshot.immutableDocumentTokenMatch =
            identity?.immutableDocumentTokenMatch === true;
          snapshot.documentReady =
            typeof identity?.documentReady === "boolean"
              ? identity.documentReady
              : null;
          snapshot.documentAdmitted =
            currentRecordMatches &&
            current === record &&
            snapshot.immutableDocumentTokenMatch &&
            snapshot.documentReady === true;
          const url = new URL(frame.url());
          if (url.origin === origin && snapshot.immutableDocumentTokenMatch) {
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
            // diagnose intentionally supplies no per-request capability key.
            // Never turn an unbound diagnostic false into a stale-proof claim.
            snapshot.sdk.sdkBindingReason =
              observed?.sdkBindingReason === "binding-key-absent"
                ? "binding-key-absent"
                : "unavailable";
          }
        } catch {
          snapshot.sdkUnavailable = true;
        }
      }
      await Promise.allSettled([...pendingNavigation]);
      snapshot.navigationHistory = {
        observed: historyLimit,
        cap: 12,
        events: navigationTrace
          .filter((entry) => entry.sequence <= historyLimit)
          .sort((a, b) => a.sequence - b.sequence),
        dropped: Math.max(0, historyLimit - 12),
        firstSameDocumentTransition:
          firstSameDocumentTransition?.sequence <= historyLimit
            ? firstSameDocumentTransition
            : null,
      };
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
        if (record && token === record.token && !live(record)) {
          if (!(await advanceSameDocument(record, token, sessionId)))
            return undefined;
        }
        if (!live(record) || token !== record.token) return undefined;
        if (!(await verifyRoute(record))) return undefined;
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
                routeProof: record.routeProof,
                setupRouteProof: record.setupRouteProof,
                setupForegroundProof: record.foregroundProof,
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
        if (!(await verifyRoute(record))) return undefined;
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
              !focusPath &&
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
          signIn: () =>
            !focusPath && new URL(frame.url()).pathname === "/th/sign-in",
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
        if (!(await verifyRoute(record))) return false;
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
      operation: focusPath ? "focus-page" : "compatibility",
      documentBudget: plan.length,
      plannedPaths: focusPath ? ["[exact-recorded-packing-path]"] : [...plan],
      admitted: records.length,
      touches: records.filter((r) => r.used).length,
      routePhaseBudget: plan.length,
      routePhasesConsumed: phasesConsumed,
      transitionKind,
    }),
  };
}
