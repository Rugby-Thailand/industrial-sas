#!/usr/bin/env node
// Fictional English demo data for README captures. Local worktree only.
// Signs in as the shared Clerk test user and calls the app's public tenant
// mutations, so every projection (totals, occupancy, search) stays correct.
// Safe to re-run: every write checks for existing rows or replays its request ID.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { createClerkClient } from "@clerk/backend";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

import { toThai } from "../how-to/thai-data.mjs";
import { assertWorktreeConvex } from "../lib/worktree-convex.mjs";
import { readWorktree, worktreeEnvironment } from "../lib/worktree.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const USER_ID = "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd";
const ORG_ID = "org_3JXrDUraQjTRO3hcIzMGC9CvIXV";
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/u;

// ---------------------------------------------------------------- data ----
// Tables stay one row per line (prettier-ignore) so the story reads at a glance.
let ambient = "Ambient";
let clockInToday = true;
const chilled = "Chilled";
const rack = (fixture, bays, levelHeightMm) => ({
  fixture,
  bays,
  levels: 3,
  slots: 2,
  bayWidthMm: 2700,
  rackDepthMm: 1100,
  levelHeightMm,
});
// Ambient pallet racking: 10 bays × 3 levels × 2 slots = 60 positions.
const rackRow = (key, label, yMm) => ({
  key,
  label,
  mode: "RACK",
  xMm: 4500,
  yMm,
  widthMm: 27000,
  depthMm: 1100,
  heightMm: 5400,
  condition: ambient,
  rack: rack(key, 10, 1800),
});
const area = (
  key,
  label,
  mode,
  xMm,
  yMm,
  widthMm,
  depthMm,
  heightMm,
  condition,
  extra = {},
) => ({
  key,
  label,
  mode,
  xMm,
  yMm,
  widthMm,
  depthMm,
  heightMm,
  condition,
  ...extra,
});

// Aisles are plain floor between areas: unavailable blocks paint the scenes
// orange. Blocks, if any: [label, areaKind, xMm, yMm, widthMm, depthMm]
// prettier-ignore
const BUILDINGS = [
  {
    code: "WH-A", name: "Main Warehouse A", widthMm: 36000, depthMm: 24000, floorHeightMm: 8000,
    floors: [
      {
        floorNumber: 1,
        blocks: [],
        zones: [
          area("RECV", "Receiving Dock", "SIMPLE", 0, 0, 9000, 5000, 3000, ambient),
          area("QA", "QA Hold", "SIMPLE", 9000, 0, 6000, 5000, 3000, ambient),
          area("DISP", "Dispatch Staging", "SIMPLE", 27000, 0, 9000, 5000, 3000, ambient),
          rackRow("R01", "Rack R01 · Rice & Grains", 8000),
          rackRow("R02", "Rack R02 · Sauces", 12100),
          rackRow("R03", "Rack R03 · Pastes & Condiments", 13200),
          rackRow("R04", "Rack R04 · Noodles", 17300),
          rackRow("R05", "Rack R05 · Beverages", 18400),
          rackRow("R06", "Rack R06 · Snacks & Canned", 22500),
        ],
      },
      {
        floorNumber: 2, widthMm: 20000, depthMm: 12500, // a mezzanine over the west half
        blocks: [],
        zones: [
          area("OVF", "Overflow Bay", "SIMPLE", 4000, 1000, 6000, 4000, 3000, ambient),
          area("PFN", "Pick Face North", "FLOOR_POSITIONS", 4000, 6900, 15600, 1100, 2000, ambient, { slots: 12 }),
          area("PFS", "Pick Face South", "FLOOR_POSITIONS", 4000, 11000, 15600, 1100, 2000, ambient, { slots: 12 }),
        ],
      },
    ],
  },
  {
    code: "CS-B", name: "Cold Store B", widthMm: 18000, depthMm: 12000, floorHeightMm: 6000,
    floors: [
      {
        floorNumber: 1,
        blocks: [],
        zones: [
          area("C01", "Chilled Rack C01", "RACK", 900, 3000, 16200, 1100, 4500, chilled, { rack: rack("C01", 6, 1500) }),
          area("C02", "Chilled Rack C02", "RACK", 900, 7100, 16200, 1100, 4500, chilled, { rack: rack("C02", 6, 1500) }),
          area("CSTG", "Chilled Staging", "SIMPLE", 0, 9500, 8000, 2500, 3000, chilled),
        ],
      },
    ],
  },
];
// The base seed's Thai-labelled annex (scripts/seed-local-test.mjs), renamed and
// shrunk to its areas.
// prettier-ignore
const ANNEX = {
  code: "DEMO-ANNEX", name: "Annex Building", widthMm: 10000, depthMm: 12000,
  floors: [
    { floorNumber: 1, widthMm: 10000, depthMm: 12000, blocks: [] },
    { floorNumber: 2, widthMm: 10000, depthMm: 8000, blocks: [] },
  ],
};
const ANNEX_ZONES = {
  "DEMO-ANNEX-F01-Z01": { key: "AX1", label: "Annex Bulk Store" },
  "DEMO-ANNEX-F01-Z03": { key: "AX2", label: "Annex Returns Lane" },
  "DEMO-ANNEX-F02-Z01": { key: "AX3", label: "Annex Upper Reserve" },
};

// [sku, name, unit, condition, quantity per pallet, pallet height mm, kg]
// prettier-ignore
const PRODUCTS = [
  ["RICE-JAS-5KG", "Jasmine Rice 5 kg", "bags", ambient, 200, 1250, 1010],
  ["RICE-JAS-25KG", "Jasmine Rice 25 kg", "sacks", ambient, 40, 1100, 1010],
  ["RICE-STK-2KG", "Sticky Rice 2 kg × 10", "cases", ambient, 50, 1300, 1010],
  ["CCM-400-24", "Coconut Milk 400 ml × 24", "cases", ambient, 80, 1200, 860],
  ["CCM-1L-12", "Coconut Milk 1 L × 12", "cases", ambient, 60, 1300, 790],
  ["FSS-700-12", "Fish Sauce 700 ml × 12", "cases", ambient, 70, 1350, 820],
  ["OYS-600-12", "Oyster Sauce 600 ml × 12", "cases", ambient, 70, 1350, 780],
  ["SOY-1L-12", "Light Soy Sauce 1 L × 12", "cases", ambient, 60, 1400, 800],
  ["SCS-300-12", "Sweet Chili Sauce 300 ml × 12", "cases", ambient, 120, 1300, 560],
  ["SRI-450-12", "Sriracha Sauce 450 ml × 12", "cases", ambient, 100, 1300, 640],
  ["CRP-GRN-400", "Green Curry Paste 400 g × 24", "cases", ambient, 90, 1150, 900],
  ["CRP-RED-400", "Red Curry Paste 400 g × 24", "cases", ambient, 90, 1150, 900],
  ["CRP-MAS-400", "Massaman Curry Paste 400 g × 24", "cases", ambient, 90, 1150, 900],
  ["TMR-454-24", "Tamarind Paste 454 g × 24", "cases", ambient, 80, 1150, 900],
  ["PLS-1KG-10", "Palm Sugar 1 kg × 10", "cases", ambient, 90, 1200, 930],
  ["NDL-TY-30", "Tom Yum Instant Noodles × 30", "cases", ambient, 120, 1450, 330],
  ["NDL-GC-30", "Green Curry Instant Noodles × 30", "cases", ambient, 120, 1450, 330],
  ["RVM-200-30", "Rice Vermicelli 200 g × 30", "cases", ambient, 80, 1400, 500],
  ["RST-375-20", "Rice Stick Noodles 375 g × 20", "cases", ambient, 80, 1400, 620],
  ["MJU-1L-12", "Mango Juice 1 L × 12", "cases", ambient, 70, 1300, 900],
  ["GJU-1L-12", "Guava Juice 1 L × 12", "cases", ambient, 70, 1300, 900],
  ["CWT-330-24", "Coconut Water 330 ml × 24", "cases", ambient, 75, 1250, 650],
  ["TTM-400-24", "Thai Tea Mix 400 g × 24", "cases", ambient, 60, 1350, 600],
  ["CFM-30-24", "Instant Coffee Mix 30 sachets × 24", "cases", ambient, 50, 1400, 520],
  ["SDW-325-24", "Soda Water 325 ml × 24", "cases", ambient, 84, 1250, 720],
  ["DWT-600-24", "Drinking Water 600 ml × 24", "cases", ambient, 84, 1300, 1050],
  ["RBO-1L-12", "Rice Bran Oil 1 L × 12", "cases", ambient, 60, 1250, 700],
  ["RCK-100-40", "Rice Crackers 100 g × 40", "cases", ambient, 60, 1450, 260],
  ["CSV-150-24", "Cassava Chips 150 g × 24", "cases", ambient, 64, 1450, 240],
  ["DMG-100-50", "Dried Mango 100 g × 50", "cases", ambient, 60, 1200, 330],
  ["BMB-540-24", "Bamboo Shoots 540 g × 24", "cases", ambient, 70, 1150, 950],
  ["SWC-425-24", "Sweet Corn 425 g × 24", "cases", ambient, 70, 1150, 760],
  ["TFU-300-24", "Silken Tofu 300 g × 24", "cases", chilled, 60, 1250, 470],
  ["YGD-180-48", "Yogurt Drink 180 ml × 48", "cases", chilled, 50, 1250, 470],
  ["FBL-1KG-10", "Fish Balls 1 kg × 10", "cases", chilled, 60, 1200, 640],
  ["CCJ-1L-12", "Chilled Coconut Juice 1 L × 12", "cases", chilled, 60, 1250, 780],
];

// Zone → pallets to place, cycling through the listed SKUs. `stack`: how many
// of them go on top of an earlier pallet in the same zone; `extra`: later
// top-up pallets from their own lots.
// prettier-ignore
const PLAN = [
  ["R01", 29, ["RICE-JAS-5KG", "RICE-JAS-25KG", "RICE-STK-2KG", "PLS-1KG-10"]],
  ["R02", 29, ["FSS-700-12", "OYS-600-12", "SOY-1L-12", "SCS-300-12", "SRI-450-12"]],
  ["R03", 28, ["CRP-GRN-400", "CRP-RED-400", "CRP-MAS-400", "TMR-454-24", "CCM-400-24", "CCM-1L-12", "RBO-1L-12"]],
  ["R04", 26, ["NDL-TY-30", "NDL-GC-30", "RVM-200-30", "RST-375-20"]],
  ["R05", 28, ["MJU-1L-12", "GJU-1L-12", "CWT-330-24", "TTM-400-24", "CFM-30-24", "SDW-325-24"]],
  ["R06", 25, ["RCK-100-40", "CSV-150-24", "DMG-100-50", "BMB-540-24", "SWC-425-24"]],
  ["RECV", 24, ["RICE-JAS-5KG", "CCM-400-24", "FSS-700-12", "NDL-TY-30", "DWT-600-24", "MJU-1L-12"], { stack: 3, extra: 6 }],
  ["QA", 10, ["DMG-100-50", "RCK-100-40", "CRP-RED-400"], { extra: 3 }],
  ["DISP", 24, ["SDW-325-24", "DWT-600-24", "NDL-GC-30", "PLS-1KG-10", "SCS-300-12", "CWT-330-24"], { stack: 3, extra: 5 }],
  ["OVF", 13, ["DWT-600-24", "RICE-JAS-25KG", "SOY-1L-12"]],
  ["PFN", 9, ["SCS-300-12", "SRI-450-12", "OYS-600-12", "FSS-700-12"]],
  ["PFS", 8, ["CFM-30-24", "TTM-400-24", "DMG-100-50", "CSV-150-24"]],
  ["C01", 16, ["TFU-300-24", "YGD-180-48"]],
  ["C02", 15, ["FBL-1KG-10", "CCJ-1L-12"]],
  ["CSTG", 9, ["YGD-180-48", "CCJ-1L-12", "TFU-300-24"], { extra: 3 }],
  ["AX1", 16, ["DWT-600-24", "SDW-325-24", "RICE-JAS-25KG"], { stack: 2 }],
  ["AX2", 5, ["MJU-1L-12", "GJU-1L-12"]],
  ["AX3", 20, ["RBO-1L-12", "CCM-1L-12", "BMB-540-24", "SWC-425-24"], { extra: 14 }],
];
// Put-away moves after receiving: [from zone, to zone].
// prettier-ignore
const MOVES = [["RECV", "R06"], ["RECV", "R04"], ["DISP", "OVF"]];

const CUSTOMERS = [
  ["CU-001", "Harbor Fresh Grocers", "Mia Turner"],
  ["CU-002", "Bluebay Supermarkets", "Arthit Wongsa"],
  ["CU-003", "Northfield Restaurant Supply", "Daniel Price"],
  ["CU-004", "Golden Spoon Catering", "Kanya Rattanakul"],
  ["CU-005", "Sunrise Mini Marts", "Leo Martins"],
  ["CU-006", "Riverside Hotel Group", "Nida Chaiyaporn"],
];
// Job tickets: [factory order, SKU, customer, quantity, zone or null (unmapped), days ago]
// The first SHIPPED_TICKETS are then shipped on one delivery note.
const SHIPPED_TICKETS = 2;
const JOB_TICKETS = [
  ["FO-26-4101", "RICE-JAS-5KG", "Harbor Fresh Grocers", 400, "R01", 6],
  ["FO-26-4102", "CCM-400-24", "Bluebay Supermarkets", 160, "R03", 5],
  ["FO-26-4107", "FSS-700-12", "Northfield Restaurant Supply", 140, "R02", 4],
  ["FO-26-4111", "NDL-TY-30", "Sunrise Mini Marts", 240, "R04", 3],
  ["FO-26-4115", "MJU-1L-12", "Golden Spoon Catering", 70, "DISP", 2],
  ["FO-26-4118", "YGD-180-48", "Riverside Hotel Group", 100, "C01", 1],
  ["FO-26-4120", "DWT-600-24", "Harbor Fresh Grocers", 168, null, 0],
  ["FO-26-4121", "RCK-100-40", "Bluebay Supermarkets", 120, null, 0],
];

// prettier-ignore
const DEPARTMENTS = ["Warehouse", "Dispatch", "Quality Assurance", "Cold Chain", "Office"];
// prettier-ignore
const POSITIONS = [
  "Warehouse Manager", "Shift Supervisor", "Forklift Operator", "Picker", "Inventory Controller",
  "Dispatch Coordinator", "Driver", "QA Inspector", "Cold Store Operator", "HR Officer", "Accountant",
];
// prettier-ignore
const DAY = { workDays: [1, 2, 3, 4, 5, 6], startTime: "08:00", endTime: "17:00", endsNextDay: false, breakMinutes: 60 };
// prettier-ignore
const NIGHT = { workDays: [1, 2, 3, 4, 5, 6], startTime: "20:00", endTime: "05:00", endsNextDay: true, breakMinutes: 60 };
// [code, name, department, position, schedule, years employed]
const EMPLOYEES = [
  ["YK-1001", "Anan Srisuk", "Warehouse", "Warehouse Manager", DAY, 9],
  ["YK-1002", "Pimchanok Boonmee", "Warehouse", "Shift Supervisor", DAY, 6],
  ["YK-1003", "Somchai Kaewmanee", "Warehouse", "Forklift Operator", DAY, 4],
  ["YK-1004", "Wichai Thongdee", "Warehouse", "Forklift Operator", NIGHT, 3],
  ["YK-1005", "Nattaya Chaiwong", "Warehouse", "Picker", DAY, 2],
  ["YK-1006", "Kittipong Saengthong", "Warehouse", "Picker", DAY, 1],
  ["YK-1007", "Siriporn Jaidee", "Warehouse", "Picker", NIGHT, 2],
  ["YK-1008", "Thanakorn Phromma", "Warehouse", "Inventory Controller", DAY, 5],
  ["YK-1009", "Ratchanee Inthasorn", "Warehouse", "Picker", DAY, 1],
  ["YK-1010", "Prasert Wongsakul", "Warehouse", "Shift Supervisor", NIGHT, 7],
  ["YK-1011", "Duangjai Somboon", "Dispatch", "Dispatch Coordinator", DAY, 4],
  ["YK-1012", "Chaiwat Rungruang", "Dispatch", "Driver", DAY, 3],
  ["YK-1013", "Supachai Meesuk", "Dispatch", "Driver", DAY, 2],
  ["YK-1014", "Orawan Klinhom", "Dispatch", "Dispatch Coordinator", NIGHT, 1],
  ["YK-1015", "Jirawat Nakprasit", "Quality Assurance", "QA Inspector", DAY, 3],
  ["YK-1016", "Kanokwan Sukjai", "Quality Assurance", "QA Inspector", DAY, 2],
  ["YK-1017", "Teerapat Chanthra", "Cold Chain", "Cold Store Operator", DAY, 2],
  ["YK-1018", "Malee Phongsri", "Cold Chain", "Cold Store Operator", NIGHT, 1],
  ["YK-1019", "Sutthida Rattana", "Office", "HR Officer", DAY, 5],
  ["YK-1020", "Narong Prasertsak", "Office", "Accountant", DAY, 6],
  ["YK-1021", "Areeya Thammasak", "Warehouse", "Picker", DAY, 1],
  ["YK-1022", "Boonsong Kaewkla", "Warehouse", "Forklift Operator", DAY, 8],
];
// The base seed's three employees, renamed: [code, name, department, position, schedule]
// prettier-ignore
const SEED_EMPLOYEES = {
  "EMP-DEMO-001": ["Natthapong Srisawat", "Warehouse", "Inventory Controller", DAY],
  "EMP-DEMO-002": ["Wipa Chantarasorn", "Office", "HR Officer", DAY],
  "EMP-DEMO-003": ["Thana Kaewdee", "Warehouse", "Forklift Operator", NIGHT],
};
// Site holidays (MM-DD, applied to the current year; lunar holidays are
// approximate, which is fine for demo data). A leave policy needs 13 including 1 May.
// prettier-ignore
const HOLIDAYS = [
  ["01-01", "New Year's Day"], ["03-03", "Makha Bucha Day"], ["04-06", "Chakri Day"],
  ["04-13", "Songkran"], ["04-14", "Songkran"], ["04-15", "Songkran"], ["05-01", "Labour Day"],
  ["05-04", "Coronation Day"], ["06-01", "Visakha Bucha (substitute)"], ["06-03", "Queen's Birthday"],
  ["07-28", "King's Birthday"], ["07-29", "Asanha Bucha Day"], ["08-12", "Mother's Day"],
  ["10-13", "Memorial Day"], ["10-23", "Chulalongkorn Day"], ["12-05", "Father's Day"],
  ["12-10", "Constitution Day"], ["12-31", "New Year's Eve"],
];
// The signed-in test user's own leave (only self-service submits exist).
// They stay pending: the only signed-in user may not review their own leave.
// [type, start offset (working days from today), days, reason]
const LEAVE = [
  ["ANNUAL", 9, 2, "Family trip to Chiang Mai"],
  ["SICK", 2, 1, "Doctor's appointment"],
  ["PERSONAL", 12, 1, "Bank and visa appointment"],
  ["ANNUAL", 28, 3, "Visiting family upcountry"],
];

// ------------------------------------------------------------ helpers ----
/** Same refusals as seed-local-test.mjs / dev-login.mjs: this worktree's local stack only. */
export async function localEnvironment() {
  const env = parseEnv(await readFile(`${ROOT}/.env.local`, "utf8"));
  const worktree = readWorktree(ROOT);
  if (!worktree)
    throw new Error("Run this from a worktree set up with pnpm worktree:setup");
  Object.assign(env, worktreeEnvironment(worktree));
  // A production build of this worktree on another port records without compile stalls.
  if (process.env.DEMO_APP_URL)
    env.NEXT_PUBLIC_APP_URL = process.env.DEMO_APP_URL;
  if (!/^anonymous:[^:]+$/u.test(env.CONVEX_DEPLOYMENT ?? ""))
    throw new Error(
      "Refusing: CONVEX_DEPLOYMENT is not an anonymous local deployment",
    );
  for (const name of ["NEXT_PUBLIC_CONVEX_URL", "NEXT_PUBLIC_APP_URL"])
    if (!LOOPBACK.test(env[name] ?? ""))
      throw new Error(`Refusing: ${name} is not loopback`);
  if (!/^sk_test_/u.test(env.CLERK_SECRET_KEY ?? ""))
    throw new Error("Refusing: CLERK_SECRET_KEY is not a Clerk test key");
  await assertWorktreeConvex(worktree);
  return env;
}

/**
 * Signs the shared test user into a new browser context with a one-time
 * Clerk ticket and selects the demo warehouse. `contextOptions` is spread
 * into `browser.newContext` (deviceScaleFactor, colorScheme, isMobile…). Returns the page plus a Convex
 * client that keeps its short-lived token fresh.
 */
export async function signedInContext(
  browser,
  { locale = "en", path = "/dashboard", viewport, contextOptions, env } = {},
) {
  env ??= await localEnvironment();
  const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
  const { token } = await clerk.signInTokens.createSignInToken({
    userId: USER_ID,
    orgId: ORG_ID,
    expiresInSeconds: 120,
  });
  const app = env.NEXT_PUBLIC_APP_URL.replace(/\/$/u, "");
  const context = await browser.newContext({
    locale,
    ...(viewport ? { viewport } : {}),
    ...contextOptions,
  });
  const page = await context.newPage();
  await page.goto(`${app}/${locale}/sign-in`);
  await page.waitForFunction(() => window.Clerk?.loaded, null, {
    timeout: 60_000,
  });
  // Redeem the ticket through the API: the sign-in form needs Clerk's UI bundle,
  // which does not always load in headless Chrome.
  await page.evaluate(
    async ([ticket, organization]) => {
      const { createdSessionId } = await window.Clerk.client.signIn.create({
        strategy: "ticket",
        ticket,
      });
      await window.Clerk.setActive({ session: createdSessionId, organization });
    },
    [token, ORG_ID],
  );
  await page.goto(`${app}/${locale}${path}`);
  await page.waitForFunction(() => window.Clerk?.session?.id, null, {
    timeout: 60_000,
  });

  const client = new ConvexHttpClient(env.NEXT_PUBLIC_CONVEX_URL, {
    logger: false,
  });
  let freshUntil = 0;
  const authed = async () => {
    if (Date.now() < freshUntil) return client;
    // skipCache: a cached token can be seconds from expiry.
    const jwt = await page.evaluate(() =>
      window.Clerk.session.getToken({ template: "convex", skipCache: true }),
    );
    if (!jwt) throw new Error("Clerk returned no Convex token");
    client.setAuth(jwt);
    freshUntil = Date.now() + 20_000;
    return client;
  };
  const withAuth = async (run) => {
    try {
      return await run(await authed());
    } catch (error) {
      if (!/Unauthenticated|OIDC token/u.test(String(error?.message)))
        throw error;
      freshUntil = 0;
      return await run(await authed());
    }
  };
  const convex = {
    query: (name, args = {}) =>
      withAuth((c) => c.query(makeFunctionReference(name), args)),
    mutation: (name, args = {}) =>
      withAuth((c) => c.mutation(makeFunctionReference(name), args)),
  };
  const display = await convex.query("hr/access:display");
  const warehouseId = display.value?.sites?.[0]?.id;
  if (warehouseId)
    await page.evaluate(
      (id) => localStorage.setItem("industrial-sas.warehouse", id),
      warehouseId,
    );
  const close = async () => {
    const sessionId = await page
      .evaluate(() => window.Clerk?.session?.id)
      .catch(() => null);
    await context.close();
    if (sessionId)
      await clerk.sessions.revokeSession(sessionId).catch(() => {});
  };
  return { context, page, convex, close, app, warehouseId };
}

/** Stable request IDs; HR accepts only ^[A-Za-z0-9_-]{8,64}$. */
function rid(...parts) {
  const raw = `readme-v1-${parts.join("-")}`;
  const id = raw.replace(/[^A-Za-z0-9_-]/gu, "_");
  // Long names, and Thai ones (which all turn into underscores), need a hash.
  if (id.length <= 64 && !/[^ -~]/u.test(raw)) return id;
  return `${id.slice(0, 40)}-${createHash("sha256")
    .update(/[^ -~]/u.test(raw) ? raw : id)
    .digest("hex")
    .slice(0, 23)}`;
}

/** Unwraps the tenant wrapper's `{ ok, value }` and throws on any refusal. */
function unwrap(name, result) {
  const inner = result?.value;
  if (
    [result?.ok, inner?.ok].includes(false) ||
    [result?.written, inner?.written].includes(false)
  )
    throw new Error(`${name} refused: ${JSON.stringify(result).slice(0, 600)}`);
  return result &&
    typeof result === "object" &&
    "ok" in result &&
    "value" in result
    ? inner
    : result;
}
const client = (convex) => ({
  read: async (name, args) => unwrap(name, await convex.query(name, args)),
  call: async (name, args) => unwrap(name, await convex.mutation(name, args)),
});

const isoDate = (date) => date.toISOString().slice(0, 10);
function bangkokToday() {
  return new Date(
    `${new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`,
  );
}
const addDays = (date, days) => new Date(date.getTime() + days * 86_400_000);
function addWorkingDays(date, days) {
  let result = date;
  for (let left = Math.abs(days); left > 0;) {
    result = addDays(result, Math.sign(days));
    if (result.getUTCDay() !== 0) left -= 1;
  }
  return result;
}

// --------------------------------------------------------------- seed ----
async function seedLayout({ convex, warehouseId }) {
  const { read, call } = client(convex);
  const list = async () =>
    read("storageLayouts/catalogue:listStorageBuildings", { warehouseId });
  const detail = async (buildingId) =>
    read("storageLayouts/catalogue:getStorageBuilding", {
      warehouseId,
      buildingId,
    });

  // Layout geometry is frozen once a building holds stock; keep going without it.
  const unlessStocked = (what) => (error) => {
    if (!/LOCATION_OCCUPIED/u.test(error.message)) throw error;
    console.warn(
      `  ${what} kept: the building already holds pallets (reseed from scratch to apply)`,
    );
  };
  // Saves a floor's reserved blocks unless the same labels are already there.
  async function saveBlocks(code, buildingId, floorSpec) {
    const current = await detail(buildingId);
    const floor = current.floors.find(
      (f) => f.floorNumber === floorSpec.floorNumber,
    );
    const labels = floorSpec.blocks.map(([label]) => label).join("|");
    const sized =
      !floorSpec.widthMm ||
      (floor.widthMm === floorSpec.widthMm &&
        floor.depthMm === floorSpec.depthMm);
    if (sized && floor.reservedBlocks.map((b) => b.label).join("|") === labels)
      return;
    await call("storageLayouts/writes:saveStorageFloor", {
      warehouseId,
      buildingId,
      expectedBuildingVersion: current.building.version,
      requestId: rid(
        "floor",
        code,
        floorSpec.floorNumber,
        createHash("sha256")
          .update(`${labels}:${floorSpec.widthMm}x${floorSpec.depthMm}`)
          .digest("hex")
          .slice(0, 8),
      ),
      expectedFloorVersion: floor.version,
      floor: {
        floorNumber: floorSpec.floorNumber,
        ...(floorSpec.widthMm
          ? {
              widthMm: floorSpec.widthMm,
              depthMm: floorSpec.depthMm,
              offsetXMm: 0,
              offsetYMm: 0,
            }
          : {}),
        reservedBlocks: floorSpec.blocks.map(
          ([label, areaKind, xMm, yMm, widthMm, depthMm], index) => ({
            id: `block-${index + 1}`,
            label,
            areaKind,
            xMm,
            yMm,
            widthMm,
            depthMm,
          }),
        ),
      },
    }).catch(unlessStocked(`${code} floor ${floorSpec.floorNumber} blocks`));
  }

  for (const spec of BUILDINGS) {
    let row = (await list()).find((building) => building.code === spec.code);
    const buildingId =
      row?.buildingId ??
      (
        await call("storageLayouts/writes:createStorageBuilding", {
          warehouseId,
          requestId: rid("building", spec.code),
          code: spec.code,
          name: spec.name,
          widthMm: spec.widthMm,
          depthMm: spec.depthMm,
          defaultFloorHeightMm: spec.floorHeightMm,
          floorCount: spec.floors.length,
        })
      ).documentId;
    for (const floorSpec of spec.floors) {
      await saveBlocks(spec.code, buildingId, floorSpec);
      let current;
      for (const zone of floorSpec.zones) {
        current = await detail(buildingId);
        const zones = current.floors.find(
          (f) => f.floorNumber === floorSpec.floorNumber,
        ).storageZones;
        let existing = zones.find((z) => z.label === zone.label);
        if (!existing) {
          await call("storageLayouts/zones:createStorageZone", {
            warehouseId,
            buildingId,
            floorNumber: floorSpec.floorNumber,
            requestId: rid("zone", spec.code, zone.key),
            label: zone.label,
            storageCondition: zone.condition,
            mode: zone.mode,
            xMm: zone.xMm,
            yMm: zone.yMm,
            widthMm: zone.widthMm,
            depthMm: zone.depthMm,
            maxStackHeightMm: zone.heightMm,
          });
          current = await detail(buildingId);
          existing = current.floors
            .find((f) => f.floorNumber === floorSpec.floorNumber)
            .storageZones.find((z) => z.label === zone.label);
        }
        const leaves = existing.positions.filter((p) => !p.isDefault);
        if (zone.rack && leaves.length === 0) {
          const r = zone.rack;
          await call("storageLayouts/zones:generateRackStoragePositions", {
            warehouseId,
            zoneId: existing.zoneId,
            requestId: rid("rack", spec.code, zone.key),
            fixtureCode: r.fixture,
            bayCount: r.bays,
            levelCount: r.levels,
            slotsPerBay: r.slots,
            bayWidthMm: r.bayWidthMm,
            rackDepthMm: r.rackDepthMm,
            levelHeightMm: r.levelHeightMm,
          });
        }
        for (let slot = 1; slot <= (zone.slots ?? 0); slot += 1) {
          const code = `${existing.code}-P${String(slot).padStart(2, "0")}`;
          if (leaves.some((p) => p.code === code)) continue;
          const widthMm = Math.floor(zone.widthMm / zone.slots);
          await call("storageLayouts/zones:createStoragePosition", {
            warehouseId,
            zoneId: existing.zoneId,
            requestId: rid("slot", code),
            code,
            label: `${zone.label} / P${String(slot).padStart(2, "0")}`,
            xMm: zone.xMm + (slot - 1) * widthMm,
            yMm: zone.yMm,
            widthMm,
            depthMm: zone.depthMm,
          });
        }
      }
    }
    row = (await list()).find((building) => building.code === spec.code);
    if (row.status === "DRAFT")
      await call("storageLayouts/writes:activateStorageBuilding", {
        warehouseId,
        buildingId,
        requestId: rid("activate", spec.code),
        expectedVersion: row.version,
      });
  }

  // English names for the base seed's annex; SIMPLE areas so pallets fit anywhere.
  const annex = (await list()).find((building) => building.code === ANNEX.code);
  // Floors shrink top-down before the building: each must fit inside the one below.
  const resize = annex && annex.widthMm !== ANNEX.widthMm;
  const stocked =
    annex && annex.storedFootprintAreaSqMm + annex.heldFootprintAreaSqMm > 0;
  if (resize && stocked)
    console.warn(
      "  Annex size kept: the building already holds pallets (reseed from scratch to apply)",
    );
  else if (resize)
    for (const floorSpec of [...ANNEX.floors].reverse())
      await saveBlocks(ANNEX.code, annex.buildingId, floorSpec);
  if (annex && (annex.name !== ANNEX.name || (resize && !stocked)))
    await call("storageLayouts/writes:updateStorageBuilding", {
      warehouseId,
      buildingId: annex.buildingId,
      requestId: rid("annex-building"),
      expectedVersion: (await list()).find((b) => b.code === ANNEX.code)
        .version,
      name: ANNEX.name,
      ...(stocked
        ? { widthMm: annex.widthMm, depthMm: annex.depthMm }
        : { widthMm: ANNEX.widthMm, depthMm: ANNEX.depthMm }),
      defaultFloorHeightMm: annex.defaultFloorHeightMm,
    });
  if (annex) {
    for (const floor of (await detail(annex.buildingId)).floors)
      for (const zone of floor.storageZones) {
        const rename = ANNEX_ZONES[zone.code];
        if (!rename || (zone.label === rename.label && zone.mode === "SIMPLE"))
          continue;
        await call("storageLayouts/zones:updateStorageZone", {
          warehouseId,
          zoneId: zone.zoneId,
          requestId: rid("annex-zone", zone.code),
          label: rename.label,
          storageCondition: ambient,
          mode: "SIMPLE",
          xMm: zone.xMm,
          yMm: zone.yMm,
          widthMm: zone.widthMm,
          depthMm: zone.depthMm,
          maxStackHeightMm: zone.maxStackHeightMm,
          expectedRevision: zone.revision,
        });
      }
  }

  // Zone key → { zoneId, qrValue, code, label } for the placement plan.
  const zoneKeys = new Map(
    BUILDINGS.flatMap((b) =>
      b.floors.flatMap((f) => f.zones.map((z) => [z.label, z.key])),
    ),
  );
  for (const [code, { key }] of Object.entries(ANNEX_ZONES))
    zoneKeys.set(code, key);
  const zones = new Map();
  for (const building of await list())
    for (const floor of (await detail(building.buildingId)).floors)
      for (const zone of floor.storageZones) {
        const key = zoneKeys.get(zone.label) ?? zoneKeys.get(zone.code);
        if (key)
          zones.set(key, {
            ...zone,
            buildingCode: building.code,
            floorNumber: floor.floorNumber,
          });
      }
  return zones;
}

async function seedInventory({ convex, warehouseId }, zones) {
  const { read, call } = client(convex);
  const today = bangkokToday();

  // Products: one per SKU, created active.
  const products = new Map();
  for (const [sku, name, unit, storageCondition, defaultQuantity] of PRODUCTS) {
    const found = await read("finishedGoods/catalogue:findSku", {
      warehouseId,
      sku,
    });
    products.set(
      sku,
      found?._id ??
        (
          await call("finishedGoods/workflow:saveProduct", {
            warehouseId,
            requestId: rid("product", sku),
            sku,
            name,
            unit,
            storageCondition,
            storageFormat: "PALLET",
            defaultQuantity,
            draft: false,
          })
        ).documentId,
    );
  }

  // One received lot per SKU for the plan's pallets, plus one per zone and SKU
  // for `extra` top-ups (appended, so earlier placements never shift).
  const spec = new Map(PRODUCTS.map((row, index) => [row[0], { row, index }]));
  async function receive(sku, count, suffix = "") {
    const {
      row: [, , , , perPallet, heightMm, weightKg],
      index,
    } = spec.get(sku);
    const productId = products.get(sku);
    const lotPattern = new RegExp(`^L\\d{6}-\\d{2}${suffix}$`, "u");
    const { page } = await read("finishedGoods/batches:pageProductBatches", {
      warehouseId,
      productId,
      pageSize: 20,
    });
    const batch = page.find((row) => lotPattern.test(row.batch?.lot ?? ""));
    if (batch)
      return (
        await read("finishedGoods/batches:getBatch", {
          warehouseId,
          batchId: batch._id,
        })
      ).units.map((u) => u._id);
    const received = addDays(today, -(3 + (index % 12)) + (suffix ? 2 : 0));
    const lot = `L${isoDate(received).slice(2).replaceAll("-", "")}-${String(index + 1).padStart(2, "0")}${suffix}`;
    const part = (i) => i === count - 1 && i > 0; // the last pallet of a lot is a part pallet
    const packages = Array.from({ length: count }, (_, i) => ({
      quantity: part(i) ? Math.round(perPallet * 0.6) : perPallet,
      lengthMm: 1200,
      widthMm: 1000,
      heightMm: part(i) ? heightMm - 400 : heightMm,
      weightKg: part(i) ? Math.round(weightKg * 0.6) : weightKg,
      dimensionsChecked: true,
    }));
    return (
      await call("finishedGoods/batches:commitBatch", {
        warehouseId,
        productId,
        requestId: rid("batch", sku, suffix),
        storageFormat: "PALLET",
        lot,
        totalQuantity: packages.reduce((sum, p) => sum + p.quantity, 0),
        packages,
      })
    ).palletIds;
  }
  const wanted = new Map();
  for (const [zone, count, skus] of PLAN)
    for (let i = 0; i < count; i += 1) {
      const sku = skus[i % skus.length];
      wanted.set(sku, [...(wanted.get(sku) ?? []), zone]);
    }
  const queue = new Map(); // zone key → pallet IDs in placement order
  const enqueue = (zone, palletId) =>
    queue.set(zone, [...(queue.get(zone) ?? []), palletId]);
  for (const [sku, destinations] of wanted) {
    const palletIds = await receive(sku, destinations.length);
    destinations.forEach((zone, i) => enqueue(zone, palletIds[i]));
  }
  for (const [zone, count, skus, options] of PLAN) {
    const extra = new Map();
    for (let i = count; i < count + (options?.extra ?? 0); i += 1) {
      const sku = skus[i % skus.length];
      extra.set(sku, (extra.get(sku) ?? 0) + 1);
    }
    for (const [sku, n] of extra)
      for (const id of await receive(sku, n, `-${zone}`)) enqueue(zone, id);
  }

  // Reserve → verify → confirm stored, at the server's own recommended spot.
  const stats = { stored: 0, stacked: 0, skipped: 0 };
  for (const [key, count, , options] of PLAN) {
    const zone = zones.get(key);
    if (!zone) throw new Error(`Zone ${key} is missing`);
    const pallets = queue.get(key) ?? [];
    const stackFrom = count - (options?.stack ?? 0);
    for (const [i, palletId] of pallets.entries()) {
      let detail = await read("finishedGoods/workflow:getPallet", {
        warehouseId,
        palletId,
        includeMoveHistory: false,
      });
      if (detail.pallet.status === "STORED" || detail.pallet.shippedAt)
        continue;
      const base =
        i >= stackFrom && i < count ? pallets[i - stackFrom] : undefined;
      if (detail.pallet.status !== "RESERVED") {
        if (base) {
          const support = await read("finishedGoods/workflow:getPallet", {
            warehouseId,
            palletId: base,
            includeMoveHistory: false,
          });
          if (!support.pallet.stackable)
            await call("finishedGoods/workflow:saveStackingLimits", {
              warehouseId,
              palletId: base,
              requestId: rid("stackable", base),
              stackable: true,
              maxStackLevels: 2,
              expectedStackable: false,
            });
        }
        const { candidates } = await read("finishedGoods/workflow:recommend", {
          warehouseId,
          palletId,
          view: "list",
        });
        const inZone = candidates.filter((c) => c.zoneId === zone.zoneId);
        const spot =
          (base && inZone.find((c) => c.supportPalletId === base)) ??
          inZone
            .filter((c) => !c.supportPalletId)
            .sort((a, b) => a.zMm - b.zMm)[0];
        if (!spot) {
          stats.skipped += 1;
          console.warn(`No free spot in ${key} for pallet ${i + 1}`);
          continue;
        }
        await call("finishedGoods/workflow:reserve", {
          warehouseId,
          palletId,
          requestId: rid("reserve", palletId),
          zoneId: zone.zoneId,
          ...(spot.supportPositionId
            ? { supportPositionId: spot.supportPositionId }
            : {}),
          ...(spot.supportPalletId
            ? { supportPalletId: spot.supportPalletId }
            : {}),
          xMm: spot.xMm,
          yMm: spot.yMm,
          rotation: spot.rotation,
        });
        detail = await read("finishedGoods/workflow:getPallet", {
          warehouseId,
          palletId,
          includeMoveHistory: false,
        });
      }
      const stacked = Boolean(detail.placement.supportPalletId);
      await call("finishedGoods/workflow:verifyDestination", {
        warehouseId,
        palletId,
        requestId: rid(stacked ? "verify-stack" : "verify", palletId),
        // A stacked pallet's destination is the pallet below it.
        code: stacked
          ? `ISAS:PALLET:1:${detail.placement.supportPalletId}`
          : detail.placement.qrValue,
        method: "SCAN",
      });
      await call("finishedGoods/workflow:confirmStored", {
        warehouseId,
        palletId,
        requestId: rid("store", palletId),
        ...(stacked
          ? { physicalConfirmed: true, palletCode: detail.pallet.code }
          : {}),
      });
      stats.stored += 1;
      if (stacked) stats.stacked += 1;
    }
    process.stdout.write(`  ${key}: ${pallets.length} pallets\n`);
  }

  // A few completed put-away moves for the history views.
  let moved = 0;
  for (const [index, [from, to]] of MOVES.entries()) {
    const palletId = queue.get(from)?.[10 + index]; // not a stack base
    const target = zones.get(to);
    const detail = await read("finishedGoods/workflow:getPallet", {
      warehouseId,
      palletId,
    });
    if (
      detail.moveHistory?.length ||
      detail.placement?.zoneId !== zones.get(from).zoneId
    )
      continue;
    const { candidates } = await read("finishedGoods/workflow:recommendMove", {
      warehouseId,
      palletId,
      view: "list",
    });
    const spot = candidates
      .filter((c) => c.zoneId === target.zoneId && !c.supportPalletId)
      .sort((a, b) => a.zMm - b.zMm)[0];
    if (!spot) continue;
    const move = await call("finishedGoods/workflow:reserveMove", {
      warehouseId,
      palletId,
      requestId: rid("move", palletId),
      zoneId: target.zoneId,
      ...(spot.supportPositionId
        ? { supportPositionId: spot.supportPositionId }
        : {}),
      xMm: spot.xMm,
      yMm: spot.yMm,
      rotation: spot.rotation,
      expectedSourcePlacementId: detail.placement._id,
      reason: "Put-away after receiving",
    });
    const moveId = move.moveId ?? move.documentId;
    const ack = {
      warehouseId,
      palletId,
      moveId,
      confirmationMethod: "ACKNOWLEDGEMENT",
      physicalConfirmed: true,
    };
    await call("finishedGoods/workflow:startMove", {
      ...ack,
      requestId: rid("move-start", palletId),
    });
    await call("finishedGoods/workflow:completeMove", {
      ...ack,
      requestId: rid("move-done", palletId),
    });
    moved += 1;
  }
  // Build the catalogue's warehouse totals (the "Prepare warehouse totals" button).
  for (let batch = 0; batch < 100; batch += 1)
    if (
      (await call("finishedGoods/summaryMaintenance:prepare", { warehouseId }))
        .ready
    )
      break;
  return { products: products.size, ...stats, moved };
}

async function seedCustomersAndTickets({ convex, warehouseId }, zones) {
  let customers = 0;
  for (const [code, name, contactName] of CUSTOMERS) {
    const result = await convex.mutation("customers/writes:createCustomer", {
      requestId: rid("customer", code),
      code,
      name,
      contact: { name: contactName },
      notes: "Fictional demo customer",
    });
    const value = result?.value ?? result;
    if (
      value?.ok === false &&
      value.code !== "DUPLICATE_KEY" /* created by an earlier run */
    )
      throw new Error(`createCustomer refused: ${JSON.stringify(result)}`);
    customers += 1;
  }
  const names = new Map(PRODUCTS.map(([sku, name]) => [sku, name]));
  const today = bangkokToday();
  const { read, call } = client(convex);
  const findTicket = async (order) => {
    for (const filter of ["ALL", "SHIPPED"]) {
      const { items } = await read("finishedGoods/jobScans:listJobScans", {
        warehouseId,
        filter,
        search: order,
        exactCode: true,
        searchField: "factoryOrder",
        pageSize: 20,
      });
      if (items.length) return { ...items[0], shipped: filter === "SHIPPED" };
    }
    return null;
  };
  const tickets = [];
  for (const [
    order,
    sku,
    customer,
    quantity,
    zoneKey,
    daysAgo,
  ] of JOB_TICKETS) {
    const zone = zoneKey ? zones.get(zoneKey) : null;
    const found = await findTicket(order);
    if (found) {
      tickets.push(found);
      continue;
    }
    await call("finishedGoods/jobScans:saveJobScans", {
      warehouseId,
      requestId: rid("ticket", order),
      locationText: zone ? zone.code : "Dock 2 · awaiting put-away",
      ...(zone ? { location: { zoneId: zone.zoneId } } : {}),
      items: [
        {
          factoryOrder: order,
          productBarcodeText: `20${sku.replaceAll("-", "")}`.slice(0, 40),
          partName: names.get(sku),
          customer,
          quantity,
          storageFormat: "PALLET",
          source: "MANUAL",
          manufacturingDate: isoDate(addDays(today, -daysAgo - 2)),
          deliveryDate: isoDate(addDays(today, 7 - daysAgo)),
        },
      ],
    });
    tickets.push(await findTicket(order));
  }
  const toShip = tickets.slice(0, SHIPPED_TICKETS).filter((t) => !t.shipped);
  if (toShip.length)
    await call("finishedGoods/jobShipments:shipJobScans", {
      warehouseId,
      requestId: rid("ship", ...toShip.map((t) => t.factoryOrder)),
      shipmentRef: "DN-26-0912",
      ids: toShip.map((t) => t.id),
      expectedVersions: toShip.map((t) => ({ id: t.id, version: t.version })),
    });
  return { customers, jobTickets: tickets.length, shipped: SHIPPED_TICKETS };
}

async function seedHr({ convex, warehouseId }) {
  const { read, call } = client(convex);
  const today = bangkokToday();

  const masters = {};
  for (const [kind, names] of [
    ["Department", DEPARTMENTS],
    ["Position", POSITIONS],
  ]) {
    const listed = (await read(`hr/org:list${kind}s`, {})).items;
    masters[kind] = new Map(
      listed.map((item) => [item.name, item.id ?? item._id]),
    );
    for (const name of names) {
      if (masters[kind].has(name)) continue;
      const saved = await call(`hr/org:save${kind}`, {
        requestId: rid(kind, name),
        name,
        nameEn: name,
        status: "ACTIVE",
      });
      masters[kind].set(name, saved.documentId);
    }
  }

  const existing = new Map();
  for (let cursor, done = false; !done;) {
    const page = await read("hr/setup:employeesPage", {
      status: "ALL",
      pageSize: 50,
      ...(cursor ? { cursor } : {}),
    });
    for (const row of page.page) existing.set(row.code, row);
    ({ continueCursor: cursor, isDone: done } = page);
  }
  const org = (department, position) => ({
    replaceOrgFields: true,
    departmentId: masters.Department.get(department),
    positionId: masters.Position.get(position),
    employmentType: "PERMANENT",
  });
  let created = 0;
  for (const [
    code,
    displayName,
    department,
    position,
    schedule,
    years,
  ] of EMPLOYEES) {
    if (existing.has(code)) continue;
    await call("hr/setup:saveEmployee", {
      requestId: rid("employee", code),
      warehouseId,
      code,
      displayName,
      status: "ACTIVE",
      employmentStartDate: isoDate(
        addDays(today, -Math.round(years * 365.25) - 17),
      ),
      schedule,
      ...org(department, position),
    });
    created += 1;
  }
  for (const [
    code,
    [displayName, department, position, schedule],
  ] of Object.entries(SEED_EMPLOYEES)) {
    const row = existing.get(code);
    if (
      !row ||
      (row.displayName === displayName &&
        row.schedule?.workDays.length === schedule.workDays.length)
    )
      continue;
    await call("hr/setup:saveEmployee", {
      requestId: rid("rename", code, row.version),
      employeeId: row.id,
      expectedVersion: row.version,
      warehouseId,
      code,
      displayName,
      status: row.status,
      employmentStartDate: row.employmentStartDate,
      ...(row.linkedUserId ? { userId: row.linkedUserId } : {}),
      ...(row.supervisorUserId
        ? { supervisorUserId: row.supervisorUserId }
        : {}),
      schedule,
      ...org(department, position),
    });
  }

  // Public holidays, and English names for the base seed's two site holidays
  // (saving over a date renames it).
  const listed = await read("hr/setup:listHolidays", { warehouseId });
  const named = new Map(
    (listed.items ?? listed.holidays ?? []).map((h) => [h.date, h.name]),
  );
  const year = isoDate(today).slice(0, 4);
  const wantedHolidays = new Map(
    HOLIDAYS.map(([day, name]) => [`${year}-${day}`, name]),
  );
  for (const [date, name] of named) {
    if (/Substitute/u.test(name))
      wantedHolidays.set(date, "Substitute Holiday");
    else if (/Site/u.test(name))
      wantedHolidays.set(date, "Site Maintenance Day");
  }
  for (const [date, name] of wantedHolidays)
    if (named.get(date) !== name)
      await call("hr/setup:saveHoliday", {
        requestId: rid("holiday", date, name.length),
        warehouseId,
        date,
        name,
      });

  // Leave policy: opening balances for everyone, then the statutory preset.
  const policy = await read("hr/policies:current", { capability: "LEAVE" });
  if (!policy.active) {
    if (policy.draft.version === 0)
      await call("hr/policies:saveDraft", {
        requestId: rid("policy-draft"),
        capability: "LEAVE",
        expectedVersion: 0,
        effectiveDate: isoDate(today),
        config: { ...policy.draft.config, annualDays: 10 },
      });
    const grants = { ANNUAL: 10, SICK: 30, PERSONAL: 3, MILITARY: 60 };
    for (const [n, employee] of policy.employees.entries())
      for (const [type, granted] of Object.entries(grants)) {
        if (employee.accounts.some((account) => account.type === type))
          continue;
        const used = {
          ANNUAL: n % 5,
          SICK: n % 3,
          PERSONAL: n % 2,
          MILITARY: 0,
        }[type];
        await call("hr/policies:reconcileOpening", {
          requestId: rid("opening", employee.code, type),
          employeeId: employee.id,
          type,
          asOf: isoDate(today),
          granted,
          used,
          reserved: 0,
          paidUsed: used,
          paidReserved: 0,
          sourceReference: "Opening balances register (demo)",
          expectedVersion: 0,
        });
      }
    await call("hr/policies:activate", {
      requestId: rid("policy-activate"),
      capability: "LEAVE",
      expectedVersion: 1,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    });
  }

  // The test user's own leave requests (submit is self-service only).
  let leave = 0;
  for (const [type, offset, days, reason] of LEAVE) {
    const from = addWorkingDays(today, offset);
    const draft = {
      type,
      from: isoDate(from),
      to: isoDate(addWorkingDays(from, days - 1)),
      reason,
    };
    const preview = (await convex.query("hr/leave:preview", draft)).value;
    if (preview?.code === "LEAVE_OVERLAP") {
      leave += 1; // submitted by an earlier run
      continue;
    }
    if (!preview?.ok) {
      console.warn(
        `  Leave ${type} skipped: ${JSON.stringify(preview).slice(0, 200)}`,
      );
      continue;
    }
    const previewHash = preview.previewHash;
    const result = await convex.mutation("hr/leave:submit", {
      ...draft,
      requestId: rid("leave", type, draft.from),
      expectedPreviewHash: previewHash,
    });
    const value = result?.value ?? result;
    if (value?.written === false || result?.ok === false) {
      console.warn(
        `Leave ${type} not submitted: ${JSON.stringify(result).slice(0, 200)}`,
      );
      continue;
    }
    leave += 1;
  }
  // The test user's own clock-in today, so the Today screen shows a live shift.
  if (clockInToday) {
    const clocked = await convex.mutation("hr/self:clockIn", {
      requestId: rid("clock-in", isoDate(today)),
      expectedBusinessDate: isoDate(today),
    });
    if (clocked?.value?.written === false)
      console.warn(`  Clock-in skipped: ${clocked.value.error?.code}`);
  }

  return {
    employees: existing.size + created,
    departments: DEPARTMENTS.length,
    positions: POSITIONS.length,
    leave,
  };
}

// `--thai`: box-factory names in Thai, on a third of the pallets, for the how-to videos.
function switchToThai() {
  toThai(
    ...[BUILDINGS, ANNEX, ANNEX_ZONES, PRODUCTS, PLAN, CUSTOMERS],
    ...[JOB_TICKETS, DEPARTMENTS, POSITIONS, EMPLOYEES, SEED_EMPLOYEES],
    ...[HOLIDAYS, LEAVE],
  );
  for (const row of PLAN) {
    row[1] = Math.ceil(row[1] / 3);
    delete row[3];
  }
  MOVES.length = 0;
  ambient = PRODUCTS[0][3];
  clockInToday = false; // the how-to video records the clock-in itself
}

async function main() {
  if (process.argv.includes("--thai")) switchToThai();
  const env = await localEnvironment();
  const browser = await chromium.launch();
  let session;
  try {
    session = await signedInContext(browser, { env });
    if (!session.warehouseId)
      throw new Error("No warehouse: run `pnpm dev:seed --hr` first");
    const only = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
    const run = (name) => only.length === 0 || only.includes(name);
    console.log("Storage layout…");
    const zones = await seedLayout(session);
    console.log(
      `  ${zones.size} zones, ${[...zones.values()].reduce((n, z) => n + z.positions.filter((p) => !p.isDefault).length, 0)} positions`,
    );
    if (run("inventory"))
      console.log("Inventory…", await seedInventory(session, zones));
    if (run("tickets"))
      console.log(
        "Customers and job tickets…",
        await seedCustomersAndTickets(session, zones),
      );
    if (run("hr")) console.log("HR…", await seedHr(session));
  } finally {
    await session?.close();
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
