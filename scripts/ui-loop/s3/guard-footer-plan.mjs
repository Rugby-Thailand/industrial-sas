import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
export const GUARD_PLAN_PATH =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/guard-footer-operation-plan.json";
export const GUARD_PLAN_SHA256 =
  "49c4683c7992f8eb7ba23e1030ee8941318a60cd9923abd9a3b801018b4f8ceb";
const approved = new WeakSet();
const ids = Object.freeze([
  "product-own-cancel-keep-discard",
  "product-own-cancel-close-next-back",
  "product-global-guard-keep-discard",
  "product-global-pending-guard",
  "packing-review-back-close",
  "product-forward-remount-retained",
]);
const freeze = (v) => {
  if (v && typeof v === "object") {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
};
export function loadGuardCase(number, variant) {
  if (
    !Number.isInteger(number) ||
    number < 1 ||
    number > 6 ||
    !Number.isInteger(variant) ||
    variant < 0 ||
    variant > 3
  )
    throw Error("Unplanned guard case");
  const bytes = readFileSync(GUARD_PLAN_PATH),
    fixtureBytes = readFileSync("output/local-test-data.json");
  if (
    sha256(bytes) !== GUARD_PLAN_SHA256 ||
    sha256(fixtureBytes) !== FOCUS_FIXTURE_SHA256
  )
    throw Error("Guard immutable inputs changed");
  const table = JSON.parse(bytes),
    fixture = JSON.parse(fixtureBytes);
  if (JSON.stringify(table.cases.map((c) => c.id)) !== JSON.stringify(ids))
    throw Error("Guard case table changed");
  const v = table.variants[variant],
    c = table.cases[number - 1];
  const resolve = (text) =>
    text.replace(/\{([\w.]+)\}/g, (_, key) => {
      const value =
        key === "locale"
          ? v.locale
          : key.split(".").reduce((o, k) => o?.[k], fixture);
      if (typeof value !== "string" || !/^[a-zA-Z0-9_]+$/.test(value))
        throw Error("Guard identity missing");
      return value;
    });
  const labels = JSON.parse(readFileSync(`messages/${v.locale}.json`))
    .FinishedGoods.copy;
  const p = freeze({
    ...c,
    ...v,
    operation: "guard-footer",
    number,
    variant,
    role: `${c.id}:${v.locale}:${v.viewport}`,
    paths: Object.fromEntries(
      Object.entries(table.paths).map(([k, path]) => [k, resolve(path)]),
    ),
    routes: c.routeSequence.map((k) => resolve(table.paths[k])),
    localState: c.localState.map((e) => ({
      area: e.area,
      intent: e.intent,
      key: resolve(e.keyTemplate),
    })),
    warehouseId: fixture.warehouseId,
    localeUnit: v.locale === "th" ? "ชิ้น" : "pieces",
    labels: {
      sku: labels.sku,
      cancel: labels.cancel,
      continue: labels["continue-editing"],
      discard: labels["discard-changes-d093b0"],
      close: labels.close,
      saveDraft: labels["save-draft"],
      review: labels["review-and-create"],
      guardKeep: v.locale === "th" ? "แก้ไขต่อ" : "Keep editing",
      guardDiscard:
        v.locale === "th" ? "ละทิ้งการเปลี่ยนแปลง" : "Discard changes",
      guardClose: v.locale === "th" ? "ปิดหน้าต่าง" : "Close dialog",
    },
  });
  approved.add(p);
  return p;
}
export function assertGuardCase(plan) {
  if (!approved.has(plan)) throw Error("Unreviewed guard case");
}
// Offline route witness. Deliberately NOT an auth permission bypass. Integration
// into document-budget is a separately reviewed requirement before live guard use.
export function createGuardRouteWitness(plan, base) {
  assertGuardCase(plan);
  const expected = plan.routes.map((p) => base + p);
  let index = 0,
    armed = false,
    stopped = false,
    documents = 0;
  const tokens = new Set();
  return {
    arm() {
      if (stopped || armed || index >= expected.length)
        throw Error("Guard route exhausted");
      armed = true;
      return expected[index];
    },
    observe({
      url,
      mainFrame,
      documentToken,
      sdkMatches,
      ready,
      unsafe = false,
    }) {
      if (
        !armed ||
        stopped ||
        url !== expected[index] ||
        !mainFrame ||
        !ready ||
        !sdkMatches ||
        unsafe ||
        typeof documentToken !== "string" ||
        !documentToken
      ) {
        stopped = true;
        throw Error("Guard exact route refused");
      }
      tokens.add(documentToken);
      documents = tokens.size;
      if (documents > plan.maximumActualDocuments) {
        stopped = true;
        throw Error("Guard document ceiling");
      }
      index++;
      armed = false;
    },
    stop() {
      stopped = true;
    },
    summary: () => ({
      phases: index,
      documents,
      complete: index === expected.length && !stopped && !armed,
      stopped,
    }),
  };
}
