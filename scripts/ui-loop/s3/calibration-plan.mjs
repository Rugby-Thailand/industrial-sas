// Only the released catalogue/new eight-shot calibration; no generic route plan.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
const plans = new WeakSet();
export const CALIBRATION_MANIFEST =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json";
export const CALIBRATION_MANIFEST_SHA256 =
  "8e0cb79adf73dbdeaf7ef593eedf3dd78ac3be20cc53733b136de1a2c9e03853";
export function loadCalibrationPlan() {
  const bytes = readFileSync(CALIBRATION_MANIFEST);
  if (
    sha256(bytes) !== CALIBRATION_MANIFEST_SHA256 ||
    sha256(readFileSync("output/local-test-data.json")) !== FOCUS_FIXTURE_SHA256
  )
    throw Error("Calibration manifest or fixture changed");
  const screens = ["fg-catalogue", "fg-new"].map((id) => {
    const matches = JSON.parse(bytes).screens.filter((s) => s.id === id);
    if (matches.length !== 1) throw Error("Calibration definition missing");
    const s = matches[0];
    if (
      s.path !==
        (id === "fg-new" ? "/finished-goods/new" : "/finished-goods") ||
      [
        "steps",
        "after",
        "block",
        "failQuery",
        "camera",
        "viewports",
        "holdRequest",
        "retries",
      ].some((k) => k in s)
    )
      throw Error("Calibration state changed");
    return Object.freeze(s);
  });
  const shots = screens.flatMap((screen) =>
    ["th", "en"].flatMap((locale) =>
      ["mobile", "desktop"].map((viewport) =>
        Object.freeze({
          role: `${screen.id}:${locale}:${viewport}`,
          screen,
          locale,
          theme: locale === "th" ? "light" : "dark",
          viewport,
          path: `/${locale}${screen.path}`,
          width: viewport === "mobile" ? 390 : 1440,
          height: viewport === "mobile" ? 844 : 900,
          deviceScaleFactor: viewport === "mobile" ? 2 : 1,
        }),
      ),
    ),
  );
  const plan = Object.freeze({
    operation: "calibration",
    contexts: 9,
    documents: 10,
    phases: 10,
    shots: Object.freeze(shots),
  });
  plans.add(plan);
  return plan;
}
export function assertCalibrationPlan(plan) {
  if (!plans.has(plan)) throw Error("Unreviewed calibration plan");
}
export function calibrationShot(plan, role) {
  assertCalibrationPlan(plan);
  const shot = plan.shots.find((s) => s.role === role);
  if (!shot) throw Error("Unplanned calibration page");
  return shot;
}
export function createCalibrationAllocation(plan, accounting) {
  assertCalibrationPlan(plan);
  const roles = ["bootstrap", ...plan.shots.map((s) => s.role)],
    records = new Map(),
    pages = new WeakSet();
  let next = 0;
  const healthy = () =>
    !accounting.state.authFrozen &&
    !accounting.state.refusals.length &&
    !accounting.state.uncertainties.length &&
    !accounting.state.transportsClosed;
  return {
    allocate(role, options) {
      if (!healthy() || role !== roles[next] || records.has(role))
        throw Error("Calibration context allocation refused");
      if (role !== "bootstrap") {
        const s = calibrationShot(plan, role);
        if (
          options?.viewport?.width !== s.width ||
          options?.viewport?.height !== s.height ||
          options?.deviceScaleFactor !== s.deviceScaleFactor ||
          options?.colorScheme !== s.theme ||
          options?.locale !== (s.locale === "th" ? "th-TH" : "en-US") ||
          options?.timezoneId !== "Asia/Bangkok" ||
          options?.reducedMotion !== "reduce"
        )
          throw Error("Calibration context dimensions changed");
      }
      records.set(role, { page: undefined });
      next++;
    },
    own(role, page) {
      const record = records.get(role);
      if (!healthy() || !record || record.page || pages.has(page))
        throw Error("Calibration page allocation refused");
      record.page = page;
      pages.add(page);
    },
    summary: () => ({
      contexts: next,
      pages: [...records.values()].filter((v) => v.page).length,
    }),
  };
}
