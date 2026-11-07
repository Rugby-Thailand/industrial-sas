import { redactSetupError } from "./setup-diagnostics.mjs";
import { unitsCardsShot } from "./units-cards-plan.mjs";
import { runSetupSteps, restoreSetupLocalState } from "./setup-execution.mjs";
import {
  inspectSetupConsoleError,
  isExpectedSetupError,
} from "./setup-error-evidence.mjs";
import { calibrationShot } from "./calibration-plan.mjs";
// Stage3-only adaptation of capture.mjs selectors/pixels/ARIA/axe contracts.
// Receives only the reviewed session's fenced context and bounded close APIs.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
export const CAPTURE_VIEWPORTS = Object.freeze({
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
});
const variants = [
  ["th", "light"],
  ["en", "dark"],
];
const hash = (v) => createHash("sha256").update(v).digest("hex");
export function validateCaptureDefinitions(screens) {
  if (
    !screens.length ||
    screens.length > 8 ||
    new Set(screens.map((s) => s.id)).size !== screens.length
  )
    throw Error("Expected one to eight distinct Stage3 definitions");
  for (const s of screens) {
    if (
      !/^fg-[a-z-]+$/.test(s.id) ||
      !/^\/finished-goods(?:\/|\?|$)/.test(s.path) ||
      (s.persona && s.persona !== "admin") ||
      (s.block && s.block !== "convex") ||
      (s.failQuery && s.failQuery !== "finishedGoods/workflow:getProduct") ||
      (s.camera && s.camera !== "deny") ||
      (s.block && s.failQuery) ||
      (s.viewports &&
        (!s.viewports.length ||
          new Set(s.viewports).size !== s.viewports.length)) ||
      s.holdRequest ||
      s.retries ||
      (s.viewports ?? ["mobile", "desktop"]).some(
        (v) => !Object.hasOwn(CAPTURE_VIEWPORTS, v),
      )
    )
      throw Error("Unsupported Stage3 capture definition");
    for (const step of [...(s.steps ?? []), ...(s.after ?? [])])
      if (
        Object.keys(step).length !== 1 ||
        !["click", "fill", "scroll", "wait", "waitFor"].includes(
          Object.keys(step)[0],
        )
      )
        throw Error("Unsupported Stage3 setup step");
  }
}
export const captureVariants = (screen) =>
  variants.flatMap(([locale, theme]) =>
    (screen.viewports ?? ["mobile", "desktop"]).map((viewport) => ({
      locale,
      theme,
      viewport,
    })),
  );
export const readFaultFor = (screen) =>
  screen.block === "convex"
    ? "unreachable"
    : screen.failQuery
      ? "product-query-error"
      : undefined;
export function fillFixture(text, fixture) {
  return text.replace(/\{([\w.]+)\}/g, (_, key) => {
    const value = key.split(".").reduce((o, k) => o?.[k], fixture);
    if (value === undefined) throw Error("Unknown fixture placeholder");
    return String(value);
  });
}
const localized = (value, locale) =>
  typeof value === "object" && value !== null ? value[locale] : value;
export async function runCaptureStep(page, step, locale, fixture) {
  const [kind, value] = Object.entries(step)[0];
  const target = (v) =>
    typeof v === "string"
      ? page.locator(fillFixture(v, fixture)).first()
      : v.text
        ? page.getByText(localized(v.text, locale)).first()
        : page
            .getByRole(v.role, {
              name: localized(v.name, locale),
              exact: false,
            })
            .first();
  switch (kind) {
    case "click":
      return target(value).click({ timeout: 30_000 });
    case "fill":
      return target(value[0]).fill(localized(value[1], locale));
    case "scroll":
      return target(value).scrollIntoViewIfNeeded();
    case "wait":
      return page.waitForTimeout(value);
    case "waitFor":
      return target(value).waitFor({ state: "visible", timeout: 60_000 });
    default:
      throw Error("Unsupported capture step");
  }
}
const settle = async (page) => {
  await page.evaluate(() => document.fonts.ready);
  await page
    .waitForLoadState("networkidle", { timeout: 8_000 })
    .catch(() => {});
  await page.waitForTimeout(600);
};
export async function captureOwnedState(
  session,
  screen,
  variant,
  { out, privateOut, axeSource, changes = [], calibrationRole, unitsCardsRole },
) {
  const { locale, theme, viewport } = variant;
  if (calibrationRole !== undefined && unitsCardsRole !== undefined)
    throw Error("Ambiguous finite capture role");
  const planned =
    unitsCardsRole !== undefined
      ? unitsCardsShot(session.unitsCardsPlan, unitsCardsRole)
      : calibrationRole === undefined
        ? undefined
        : calibrationShot(session.calibrationPlan, calibrationRole);
  if (
    planned &&
    (screen !== planned.screen ||
      locale !== planned.locale ||
      theme !== planned.theme ||
      viewport !== planned.viewport)
  )
    throw Error("Calibration capture differs from exact plan");
  const { base, fixture, createContext, closeContext, storageState } = session;
  const setup =
    session.unitsCardsPlan?.operation === "setup-series" ? planned : undefined;
  const name = `${screen.id}__${locale}-${viewport}-${theme}`;
  const result = {
    name,
    screen: screen.id,
    locale,
    theme,
    viewport,
    ...(unitsCardsRole !== undefined
      ? { coverage: planned.coverage, label: planned.label }
      : {}),
  };
  const raw = { consoleErrors: [] };
  const errorInspections = [],
    expectedErrorIndices = new Set();
  const context = await createContext(
    {
      ...CAPTURE_VIEWPORTS[viewport],
      storageState,
      colorScheme: theme,
      locale: locale === "th" ? "th-TH" : "en-US",
      timezoneId: "Asia/Bangkok",
      reducedMotion: "reduce",
    },
    {
      readOnly: true,
      readFault: setup ? undefined : readFaultFor(screen),
      ...(planned
        ? unitsCardsRole !== undefined
          ? { unitsCardsRole }
          : { calibrationRole }
        : {}),
    },
  );
  let page;
  try {
    if (screen.camera === "deny")
      await context.addInitScript(() => {
        Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
          value: () =>
            Promise.reject(new DOMException("Denied", "NotAllowedError")),
        });
      });
    page = await context.newPage();
    if (planned) session.ownPage(context, page);
    page.on("console", (m) => {
      if (m.type() === "error") {
        const index = raw.consoleErrors.push(m.text()) - 1;
        if (setup?.fault?.kind === "query-error")
          errorInspections.push(
            inspectSetupConsoleError(m).then((value) => {
              if (isExpectedSetupError(setup, value))
                expectedErrorIndices.add(index);
            }),
          );
      }
    });
    page.on("pageerror", (e) => {
      const index = raw.consoleErrors.push(`pageerror: ${e.message}`) - 1;
      if (isExpectedSetupError(setup, e)) expectedErrorIndices.add(index);
    });
    const requested = new URL(
      `/${locale}${fillFixture(screen.path, fixture)}`,
      base,
    );
    await page.goto(requested.href, { timeout: 180_000 });
    if (screen.ready)
      await page
        .locator(fillFixture(screen.ready, fixture))
        .first()
        .waitFor({ state: "visible", timeout: 90_000 });
    await settle(page);
    if (setup)
      result.setupSteps = await runSetupSteps(page, setup, session, context);
    else
      for (const step of screen.steps ?? [])
        await runCaptureStep(page, step, locale, fixture);
    await settle(page);
    if (screen.captureReady)
      await page
        .locator(screen.captureReady)
        .first()
        .waitFor({ state: "visible", timeout: 10_000 });
    if (setup?.fault) {
      result.readFaultEvidence = session.readFaultEvidence(context);
      if (
        result.readFaultEvidence.matched < 1 ||
        result.readFaultEvidence.changed < 1
      )
        throw Error("Planned read fault was not observed in the exact context");
    }
    const actual = new URL(page.url());
    if (
      actual.origin !== new URL(base).origin ||
      !actual.pathname.startsWith(`/${locale}/finished-goods`)
    )
      throw Error("Capture left the authorized application surface");
    if (
      planned &&
      actual.href !==
        (setup ? await session.setupCaptureUrl(context) : base + planned.path)
    )
      throw Error("Calibration left its exact planned initial URL");
    result.url = actual.pathname;
    result.queryKeys = [...actual.searchParams.keys()].sort();
    result.overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    const marks = changes.filter((c) => c.screen === screen.id);
    if (marks.length)
      result.boxes = await Promise.all(
        marks.map(async (c) => ({
          locator: c.locator,
          box: await page
            .locator(c.locator)
            .first()
            .boundingBox({ timeout: 2_000 })
            .catch(() => null),
        })),
      );
    await page.mouse.move(0, 0);
    const beforeAria = planned
      ? await page.locator("body").ariaSnapshot()
      : undefined;
    if (planned)
      result.presentation = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        deviceScaleFactor: devicePixelRatio,
        dark: document.documentElement.classList.contains("dark"),
        lang: document.documentElement.lang,
      }));
    await page.screenshot({
      path: `${out}/${name}.png`,
      fullPage: screen.fullPage ?? false,
      animations: "disabled",
    });
    if (planned) {
      const png = readFileSync(`${out}/${name}.png`);
      if (
        png.length < 24 ||
        png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
      )
        throw Error("Capture did not produce a PNG");
      result.png = {
        sha256: hash(png),
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
      };
    }
    const afterAria = await page.locator("body").ariaSnapshot();
    writeFileSync(`${out}/${name}.aria.yml`, afterAria);
    if (planned)
      result.semanticStability = {
        beforeSha256: hash(beforeAria),
        afterSha256: hash(afterAria),
        matches: beforeAria === afterAria,
        exactUrl:
          page.url() ===
          (setup
            ? await session.setupCaptureUrl(context)
            : base + planned.path),
      };
    await page.addScriptTag({ content: axeSource });
    const axe = await page.evaluate(() =>
      window.axe.run(document, {
        resultTypes: ["violations"],
        runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"],
      }),
    );
    result.axe = axe.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
      count: v.nodes.length,
    }));
    for (const step of screen.after ?? [])
      await runCaptureStep(page, step, locale, fixture);
  } catch (error) {
    raw.error = String(error.stack ?? error);
    result.failureEvidence = { primary: redactSetupError(error) };
    result.error =
      "Capture failed; exact raw error retained in private0600 receipt";
    await page
      ?.screenshot({ path: `${out}/${name}.failed.png` })
      .catch(() => {});
  } finally {
    await Promise.allSettled(errorInspections);
    if (setup) {
      try {
        result.localState = await restoreSetupLocalState(page);
      } catch (error) {
        raw.localStateError = String(error.stack ?? error);
        (result.failureEvidence ??= {}).localState = redactSetupError(error);
        result.error = "Owned local state cleanup unconfirmed";
        session.localStateFailure();
      }
    }
    try {
      await closeContext(context);
    } catch (error) {
      raw.closeError = String(error.stack ?? error);
      (result.failureEvidence ??= {}).close = redactSetupError(error);
      result.error =
        "Owned context closure failed; accounting remains uncertain";
    }
    if (setup) result.setupDiagnostics = session.setupDiagnostics?.();
    // Raw diagnostics can contain SDK URLs. Keep them private, never print them.
    const privateReceipt = `${privateOut}/${name}.json`;
    writeFileSync(privateReceipt, JSON.stringify(raw, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    result.rawDiagnostics = privateReceipt;
    result.consoleErrors = raw.consoleErrors.map(
      (message, index) =>
        `Private console error ${index + 1}, sha256 ${hash(message)}`,
    );
    if (setup) {
      result.expectedReadErrors = result.consoleErrors.filter((_, index) =>
        expectedErrorIndices.has(index),
      );
      result.unexpectedConsoleErrors = result.consoleErrors.filter(
        (_, index) => !expectedErrorIndices.has(index),
      );
    }
  }
  return result;
}
