import { assertInitialBatchPlan } from "./initial-state-plan.mjs";
import { assertSetupBatch } from "./setup-series-plan.mjs";
// Exact units/cards query batch only. OFFLINE preparation; live not released.
// Cards phone shots are supplemental mobile-list fallback, never mobile cards.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
const plans = new WeakSet();
export const UNITS_CARDS_MANIFEST =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json";
export const UNITS_CARDS_MANIFEST_SHA256 =
  "8e0cb79adf73dbdeaf7ef593eedf3dd78ac3be20cc53733b136de1a2c9e03853";
export const UNITS_CARDS_SUPPLEMENT =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/units-cards-operation-plan.json";
export const UNITS_CARDS_SUPPLEMENT_SHA256 =
  "063ae4fe1e8e256c00e2e14da5a0b5636a4020d22af08707ce9e8e4f84b1b3bb";
export function loadUnitsCardsPlan() {
  if (
    sha256(readFileSync(UNITS_CARDS_SUPPLEMENT)) !==
    UNITS_CARDS_SUPPLEMENT_SHA256
  )
    throw Error("Units/cards supplement changed");
  const bytes = readFileSync(UNITS_CARDS_MANIFEST);
  if (
    sha256(bytes) !== UNITS_CARDS_MANIFEST_SHA256 ||
    sha256(readFileSync("output/local-test-data.json")) !== FOCUS_FIXTURE_SHA256
  )
    throw Error("Units/cards manifest or fixture changed");
  const screens = ["fg-units", "fg-cards"].map((id) => {
    const matches = JSON.parse(bytes).screens.filter((s) => s.id === id);
    if (matches.length !== 1) throw Error("Units/cards definition missing");
    const s = matches[0];
    const exact =
      id === "fg-units"
        ? "/finished-goods?fg=%7B%22tab%22%3A%22pallets%22%7D"
        : "/finished-goods?fg=%7B%22layout%22%3A%22cards%22%7D";
    if (
      s.path !== exact ||
      (id === "fg-cards"
        ? JSON.stringify(s.viewports) !== '["desktop"]'
        : "viewports" in s) ||
      [
        "steps",
        "after",
        "block",
        "failQuery",
        "camera",
        "holdRequest",
        "retries",
      ].some((k) => k in s)
    )
      throw Error("Units/cards definition changed");
    return Object.freeze(s);
  });
  const shots = screens.flatMap((screen) =>
    ["th", "en"].flatMap((locale) =>
      ["mobile", "desktop"].map((viewport) =>
        Object.freeze({
          role: `${screen.id}:${locale}:${viewport}`,
          coverage:
            screen.id === "fg-cards" && viewport === "mobile"
              ? "supplemental-phone-list-fallback"
              : "original-manifest",
          label:
            screen.id === "fg-cards" && viewport === "mobile"
              ? "Supplemental phone mobile-list fallback (not mobile cards)"
              : screen.title,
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
    operation: "units-cards",
    contexts: 9,
    documents: 10,
    phases: 10,
    shots: Object.freeze(shots),
  });
  plans.add(plan);
  return plan;
}
export function assertUnitsCardsPlan(plan) {
  if (!plans.has(plan)) throw Error("Unreviewed units-cards plan");
}
export function assertExactEntryPlan(plan) {
  if (plan?.operation === "setup-series") assertSetupBatch(plan);
  else if (plan?.operation === "initial-series") assertInitialBatchPlan(plan);
  else assertUnitsCardsPlan(plan);
}
export function unitsCardsShot(plan, role) {
  assertExactEntryPlan(plan);
  const shot = plan.shots.find((s) => s.role === role);
  if (!shot) throw Error("Unplanned units-cards page");
  return shot;
}
export function createUnitsCardsAllocation(plan, accounting) {
  assertExactEntryPlan(plan);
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
        throw Error("Units/cards context allocation refused");
      if (role !== "bootstrap") {
        const s = unitsCardsShot(plan, role);
        if (
          options?.viewport?.width !== s.width ||
          options?.viewport?.height !== s.height ||
          options?.deviceScaleFactor !== s.deviceScaleFactor ||
          options?.colorScheme !== s.theme ||
          options?.locale !== (s.locale === "th" ? "th-TH" : "en-US") ||
          options?.timezoneId !== "Asia/Bangkok" ||
          options?.reducedMotion !== "reduce"
        )
          throw Error("Units/cards context dimensions changed");
      }
      records.set(role, { page: undefined });
      next++;
    },
    own(role, page) {
      const record = records.get(role);
      if (!healthy() || !record || record.page || pages.has(page))
        throw Error("Units/cards page allocation refused");
      record.page = page;
      pages.add(page);
    },
    summary: () => ({
      contexts: next,
      pages: [...records.values()].filter((v) => v.page).length,
    }),
  };
}
