// One immutable 17-definition series. No caller-supplied definition list.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
export const INITIAL_SERIES_PLAN =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/initial-state-series-plan.json";
export const INITIAL_SERIES_PLAN_SHA256 =
  "f0fdb7f00150e56d7a4e36cfea4cbc291842005c04a3ccf4d5b79d405fe93bdd";
export const INITIAL_SERIES_MANIFEST_SHA256 =
  "8e0cb79adf73dbdeaf7ef593eedf3dd78ac3be20cc53733b136de1a2c9e03853";
const ids = Object.freeze([
  "fg-catalogue",
  "fg-new",
  "fg-empty",
  "fg-product",
  "fg-packing",
  "fg-batch-draft",
  "fg-batch-created",
  "fg-pallet-unmeasured",
  "fg-pallet-ready",
  "fg-pallet-stored",
  "fg-pallet-reserved",
  "fg-measurement",
  "fg-storage",
  "fg-move",
  "fg-stack",
  "fg-pallet-stored-resolved",
  "fg-move-editor",
]);
const seriesPlans = new WeakSet(),
  batchPlans = new WeakSet(),
  claimed = new WeakSet();
const freeze = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
export function loadInitialSeriesPlan() {
  const raw = readFileSync(INITIAL_SERIES_PLAN);
  const manifest = readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
  );
  const fixture = readFileSync("output/local-test-data.json");
  if (
    sha256(raw) !== INITIAL_SERIES_PLAN_SHA256 ||
    sha256(manifest) !== INITIAL_SERIES_MANIFEST_SHA256 ||
    sha256(fixture) !== FOCUS_FIXTURE_SHA256
  )
    throw Error("Initial series immutable input changed");
  const table = JSON.parse(raw),
    screens = JSON.parse(manifest).screens,
    data = JSON.parse(fixture);
  if (
    JSON.stringify(
      table.batches.flatMap((b) => b.definitions.map((d) => d.id)),
    ) !== JSON.stringify(ids) ||
    table.batches.length !== 9
  )
    throw Error("Initial series table changed");
  const batches = table.batches.map((batch, index) => {
    if (
      batch.batch !== index + 1 ||
      batch.definitions.length !== (index === 8 ? 1 : 2)
    )
      throw Error("Initial series batch changed");
    const shots = batch.definitions.flatMap((entry) => {
      const matches = screens.filter((s) => s.id === entry.id);
      if (matches.length !== 1)
        throw Error("Initial series definition missing");
      const screen = matches[0];
      if (
        screen.path !== entry.pathTemplate ||
        screen.state !== entry.state ||
        [
          "steps",
          "after",
          "block",
          "failQuery",
          "camera",
          "holdRequest",
          "retries",
          "viewports",
          "fullPage",
        ].some((k) => k in screen)
      )
        throw Error("Initial series is not an exact initial-state definition");
      const used = new Set();
      const path = screen.path.replace(/\{([\w.]+)\}/g, (_, key) => {
        const value = key.split(".").reduce((v, k) => v?.[k], data);
        if (
          typeof value !== "string" ||
          !/^[a-z0-9]+$/.test(value) ||
          sha256(value) !== entry.fixtureIdHashes[key]
        )
          throw Error("Initial series fixture identity changed");
        used.add(key);
        return value;
      });
      if (
        used.size !== Object.keys(entry.fixtureIdHashes).length ||
        /[{}]/.test(path)
      )
        throw Error("Initial series fixture substitution incomplete");
      return table.variants.map((variant) => {
        const localePath = `/${variant.locale}${path}`;
        if (sha256(localePath) !== entry.exactLocalePathHashes[variant.locale])
          throw Error("Initial series exact path changed");
        return freeze({
          ...variant,
          role: `${entry.id}:${variant.locale}:${variant.viewport}`,
          screen,
          path: localePath,
          coverage: entry.coverage,
          label: screen.title,
        });
      });
    });
    if (
      shots.length !== batch.shots ||
      batch.contexts !== shots.length + 1 ||
      batch.documentsMaximum !== shots.length + 2 ||
      batch.routePhases !== shots.length + 2 ||
      shots.length > 8
    )
      throw Error("Initial series ceiling changed");
    const plan = freeze({
      operation: "initial-series",
      batch: batch.batch,
      contexts: batch.contexts,
      documents: batch.documentsMaximum,
      phases: batch.routePhases,
      shots,
    });
    batchPlans.add(plan);
    return plan;
  });
  const series = freeze({ operation: "initial-series", batches });
  seriesPlans.add(series);
  return series;
}
export function initialBatch(series, number) {
  if (
    !seriesPlans.has(series) ||
    !Number.isInteger(number) ||
    number < 1 ||
    number > 9
  )
    throw Error("Unreviewed initial series batch");
  return series.batches[number - 1];
}
export function assertInitialBatchPlan(plan) {
  if (!batchPlans.has(plan)) throw Error("Unreviewed initial batch plan");
}
export function claimInitialBatchPlan(plan) {
  assertInitialBatchPlan(plan);
  if (claimed.has(plan))
    throw Error("Initial batch already owns a session attempt");
  claimed.add(plan);
}
// Read-only evidence check after the existing capture closes its context.
// These fixture definitions must not silently become ready/resolved evidence.
export function initialStateEvidence(plan, role, aria) {
  assertInitialBatchPlan(plan);
  const shot = plan.shots.find((s) => s.role === role);
  if (!shot || typeof aria !== "string")
    throw Error("Unplanned state evidence");
  if (shot.coverage !== "blocked-unavailable-destination")
    return {
      expected: shot.screen.state,
      blockedCheckRequired: false,
      passed: true,
    };
  const warning =
    shot.screen.id === "fg-move"
      ? shot.locale === "th"
        ? "ไม่พบข้อมูลจุดจัดเก็บต้นทางที่บันทึกไว้"
        : "The saved source location is unavailable."
      : shot.locale === "th"
        ? "ไม่พบข้อมูลปลายทาง"
        : "Destination unavailable";
  const lines = aria.split("\n").map((line) => line.trim());
  const warningPresentInAria = lines.includes(`- paragraph: ${warning}`);
  const confirm =
    shot.locale === "th" ? "ยืนยันว่าจัดเก็บแล้ว" : "Confirm stored";
  const confirmStoredDisabled =
    shot.screen.id === "fg-pallet-reserved"
      ? lines.includes(`- button "${confirm}" [disabled]`)
      : null;
  return {
    expected: "blocked-unavailable-destination",
    blockedCheckRequired: true,
    warningPresentInAria,
    confirmStoredDisabled,
    passed: warningPresentInAria && confirmStoredDisabled !== false,
  };
}
