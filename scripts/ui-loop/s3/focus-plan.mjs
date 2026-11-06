// Exact six-shot operation only. Validate ignored fixture before creating auth.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
const plans = new WeakSet();
export const FOCUS_FIXTURE_SHA256 =
  "436feb6a47ef1dd0ccc73a38f79c4dce11cd9954d3278a9d43074437626ac3eb";
const routeHashes = {
  th: "764e3048f6065b0176d2ed8bcff5c2a1a495a11406eaf193a7f60f5b43e6674d",
  en: "4881b1757bcb47ed6b9cebd28e40d9be60d9e88c818d79a3911bdabfd491cc97",
};
export function loadFocusPlan() {
  const bytes = readFileSync("output/local-test-data.json");
  if (sha256(bytes) !== FOCUS_FIXTURE_SHA256)
    throw Error("Focus fixture changed");
  const product = JSON.parse(bytes).s3?.product;
  if (typeof product !== "string" || !/^[a-z0-9]+$/.test(product))
    throw Error("Invalid recorded focus product");
  const paths = Object.fromEntries(
    ["th", "en"].map((locale) => {
      const path = `/${locale}/finished-goods/products/${product}/packing`;
      if (sha256(path) !== routeHashes[locale])
        throw Error("Focus route changed");
      return [locale, path];
    }),
  );
  const plan = Object.freeze({
    operation: "focus",
    contexts: 3,
    documents: 4,
    phases: 4,
    paths: Object.freeze(paths),
    widths: Object.freeze([390, 1440, 320]),
    scenarios: Object.freeze(["390 normal", "1440 normal", "320 text200"]),
    routeHashes: Object.freeze({ ...routeHashes }),
  });
  plans.add(plan);
  return plan;
}
export function assertFocusPlan(plan) {
  if (!plans.has(plan)) throw Error("Unreviewed focus plan");
}
export function createFocusAllocation(plan, accounting) {
  assertFocusPlan(plan);
  let next = 0;
  const roles = ["bootstrap", "th", "en"];
  const pages = new WeakSet();
  const allocated = new Map();
  const healthy = () =>
    !accounting.state.authFrozen &&
    !accounting.state.refusals.length &&
    !accounting.state.uncertainties.length &&
    !accounting.state.transportsClosed;
  return {
    allocate(role) {
      if (!healthy() || role !== roles[next] || allocated.has(role))
        throw Error("Focus context allocation refused");
      allocated.set(role, { page: undefined });
      next++;
      return role;
    },
    own(role, page) {
      const record = allocated.get(role);
      if (!healthy() || !record || record.page || pages.has(page))
        throw Error("Focus page allocation refused");
      record.page = page;
      pages.add(page);
    },
    summary: () => ({
      contexts: next,
      pages: [...allocated.values()].filter((v) => v.page).length,
    }),
  };
}

export function assertFocusBootstrap({ base, url, token, auth, documents }) {
  const summary = documents.summary();
  if (
    url !== base + "/th/finished-goods" ||
    typeof token !== "string" ||
    !token ||
    typeof auth.durableSessionId !== "string" ||
    !auth.durableSessionId ||
    auth.durableSessionId !== auth.sessionId ||
    summary.routePhasesConsumed !== 2 ||
    ![1, 2].includes(summary.admitted)
  )
    throw Error("Focus bootstrap readiness incomplete");
}
