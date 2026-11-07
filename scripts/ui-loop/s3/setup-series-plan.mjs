// Fixed 18-definition OFFLINE boundary. No arbitrary IDs, paths, steps or retries.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
import { INITIAL_SERIES_MANIFEST_SHA256 } from "./initial-state-plan.mjs";
export const SETUP_MANIFEST_SHA256 = INITIAL_SERIES_MANIFEST_SHA256;
export const SETUP_PLAN_PATH =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-fault-series-plan.json";
export const SETUP_PLAN_SHA256 =
  "6b0a3f84680f5357bff6d5e937589b6fd4956487a7e19e4d50e03e563b008cbc";
const batches = new WeakSet(),
  shots = new WeakSet(),
  claimed = new WeakSet();
const freeze = (v) => {
  if (v && typeof v === "object") {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
};
export const SETUP_IDS = Object.freeze([
  "fg-filters",
  "fg-product-batches",
  "fg-product-cancel",
  "fg-packing-filled",
  "fg-packing-measured",
  "fg-packing-review",
  "fg-batch-storage",
  "fg-batch-editor",
  "fg-destination-empty",
  "fg-product-actions",
  "fg-measurement-fields",
  "fg-storage-editor",
  "fg-stack-controls",
  "fg-product-batch-card",
  "fg-packing-dimensions",
  "fg-storage-coordinates",
  "fg-loading",
  "fg-error",
]);
export function loadSetupBatch(number) {
  if (!Number.isInteger(number) || number < 1 || number > 10)
    throw Error("Unplanned setup batch");
  const raw = readFileSync(SETUP_PLAN_PATH);
  const manifest = readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
  );
  const fixtureBytes = readFileSync("output/local-test-data.json");
  if (
    sha256(raw) !== SETUP_PLAN_SHA256 ||
    sha256(manifest) !== INITIAL_SERIES_MANIFEST_SHA256 ||
    sha256(fixtureBytes) !== FOCUS_FIXTURE_SHA256
  )
    throw Error("Setup immutable input changed");
  const table = JSON.parse(raw),
    fixture = JSON.parse(fixtureBytes),
    screens = JSON.parse(manifest).screens;
  if (
    JSON.stringify(
      table.operations.flatMap((b) => b.definitions.map((d) => d.id)),
    ) !== JSON.stringify(SETUP_IDS)
  )
    throw Error("Setup table changed");
  const resolve = (text) =>
    text.replace(/\{([\w.]+)\}/g, (_, key) => {
      const value = key.split(".").reduce((v, k) => v?.[k], fixture);
      if (typeof value !== "string" || !/^[a-zA-Z0-9_]+$/.test(value))
        throw Error("Setup fixture identity missing");
      return value;
    });
  const batch = table.operations[number - 1];
  const plannedShots = batch.definitions.flatMap((entry) => {
    const matching = screens.filter((s) => s.id === entry.id);
    if (
      matching.length !== 1 ||
      sha256(JSON.stringify(matching[0])) !== entry.manifestDefinitionSha256
    )
      throw Error("Setup definition changed");
    const screen = matching[0];
    return table.variants.map((variant) => {
      const path = `/${variant.locale}${resolve(entry.initialPathTemplate)}`;
      const finalPath = `/${variant.locale}${resolve(entry.finalPathTemplate)}`;
      if (
        sha256(path) !== entry.initialRawPathHashes[variant.locale] ||
        sha256(finalPath) !== entry.finalRawPathHashes[variant.locale]
      )
        throw Error("Setup exact path changed");
      const shot = freeze({
        ...variant,
        role: `${entry.id}:${variant.locale}:${variant.viewport}`,
        screen,
        entry,
        path,
        finalPath,
        localState: entry.localState.map((e) => ({
          area: e.area,
          intent: e.intent,
          key: resolve(e.keyTemplate),
        })),
        ...(entry.fault
          ? {
              fault: {
                kind: entry.fault.kind,
                query: entry.fault.query,
                args: Object.fromEntries(
                  Object.entries(entry.fault.argsTemplate).map(([k, v]) => [
                    k,
                    resolve(v),
                  ]),
                ),
              },
            }
          : {}),
        coverage: "original-manifest-setup",
        label: screen.title,
      });
      shots.add(shot);
      return shot;
    });
  });
  if (plannedShots.length !== batch.shots || batch.shots > 8)
    throw Error("Setup shot ceiling changed");
  const plan = freeze({
    operation: "setup-series",
    batch: number,
    kind: batch.kind,
    contexts: batch.contextsMaximum,
    documents: batch.actualDocumentsMaximum,
    phases: batch.routePhasesMaximum,
    shots: plannedShots,
  });
  batches.add(plan);
  return plan;
}
export function assertSetupBatch(plan) {
  if (!batches.has(plan)) throw Error("Unreviewed setup batch");
}
export function claimSetupBatch(plan) {
  assertSetupBatch(plan);
  if (claimed.has(plan)) throw Error("Setup attempt already claimed");
  claimed.add(plan);
}
export function setupShot(plan, role) {
  assertSetupBatch(plan);
  const shot = plan.shots.find((s) => s.role === role);
  if (!shot) throw Error("Unplanned setup role");
  return shot;
}
export function assertSetupShot(shot) {
  if (!shots.has(shot)) throw Error("Unreviewed setup shot");
}

export function setupStateEvidence(plan, role, aria) {
  const shot = setupShot(plan, role);
  const dialogRequired = shot.entry.foregroundEntriesMaximum === 1;
  const foregroundPresent = /(?:^|\n)\s*- dialog(?: |:|$)/.test(aria);
  const expectedTitle =
    shot.screen.id === "fg-error"
      ? shot.locale === "th"
        ? "เปิดหน้านี้ไม่ได้"
        : "This page could not be opened"
      : shot.screen.id === "fg-loading"
        ? shot.locale === "th"
          ? "กำลังโหลดสินค้าสำเร็จรูป"
          : "Loading finished goods"
        : undefined;
  return {
    expected: shot.screen.state,
    dialogRequired,
    foregroundPresent,
    passed:
      typeof aria === "string" &&
      aria.length > 20 &&
      (!dialogRequired || foregroundPresent) &&
      (!shot.entry.foreground ||
        aria.includes(shot.entry.foreground.title[shot.locale])) &&
      (!shot.entry.foreground?.bodyText ||
        aria.includes(shot.entry.foreground.bodyText)) &&
      (!expectedTitle || aria.includes(expectedTitle)),
  };
}
