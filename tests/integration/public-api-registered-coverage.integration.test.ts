import { ConvexError, type Value } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import {
  PUBLIC_API_ACTOR,
  PUBLIC_API_EXAMPLES,
  PUBLIC_API_FOREIGN_ACTOR,
  allowedValue,
  createPublicApiWorld,
  invokePublicExample,
} from "../fixtures/public-api-examples";
import { snapshotOf } from "../fixtures/public-contract";

// Vite requires literal glob expressions; use the same shipping module scope
// for registered invocation and the independent public-export inventory.
const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/model/**",
      "!../../convex/**/*.test.ts",
      "!../../convex/schema.ts",
      "!../../convex/auth.config.ts",
      "!../../convex/convex.config.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);
const loaded = import.meta.glob(
  [
    "../../convex/**/*.ts",
    "!../../convex/_generated/**",
    "!../../convex/model/**",
    "!../../convex/**/*.test.ts",
    "!../../convex/schema.ts",
    "!../../convex/auth.config.ts",
    "!../../convex/convex.config.ts",
  ],
  { eager: true },
) as Record<string, Record<string, unknown>>;
const current = snapshotOf(
  Object.fromEntries(
    Object.entries(loaded).map(([path, module]) => [
      path.replace("../../convex/", "").replace(/\.ts$/, ""),
      module,
    ]),
  ),
);
const transport = vi.fn<typeof fetch>();

beforeEach(() => {
  transport.mockReset().mockImplementation(async () => {
    throw new Error("Unexpected provider transport in a boundary test.");
  });
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function contextDenied(operation: Promise<unknown>, code: string) {
  try {
    await operation;
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    const data = (error as ConvexError<Value>).data;
    expect(data).toMatchObject({ kind: "TENANT_CONTEXT_DENIED", code });
    expect(JSON.stringify(data)).not.toMatch(
      /org_fixture|user_fixture|Tenant [AB]/,
    );
    expect(transport).not.toHaveBeenCalled();
    return;
  }
  throw new Error("Registered boundary unexpectedly allowed a denied caller.");
}

async function connectionDenied(operation: Promise<unknown>) {
  await expect(operation).resolves.toMatchObject({
    ok: false,
    requestId: expect.any(String),
    denial: { code: "AUTHORIZATION_DENIED" },
  });
  expect(transport).not.toHaveBeenCalled();
}

/** What somebody without a session gets for a code that opens nothing. */
const NO_CODE: Readonly<Record<string, Value>> = {
  "stock/driver:look": null,
  "stock/driver:say": { said: false, why: "OVER" },
  "sales/customerPage:open": { ok: false, code: "NOT_FOUND" },
  "sales/customerPage:answer": { ok: false, code: "NOT_FOUND" },
};

describe("representative registered coverage of every shipping public module", () => {
  it("matches runtime exports, includes every function kind and makes coverage gaps explicit", () => {
    const publicEntries = Object.entries(current).filter(
      ([, entry]) => entry.visibility === "public",
    );
    const publicModules = [
      ...new Set(publicEntries.map(([name]) => name.split(":")[0])),
    ].sort();
    const coveredModules = [
      ...new Set(PUBLIC_API_EXAMPLES.map(({ name }) => name.split(":")[0])),
    ].sort();
    expect(coveredModules).toEqual(publicModules);
    expect(coveredModules).toHaveLength(200);
    expect(new Set(PUBLIC_API_EXAMPLES.map(({ kind }) => kind))).toEqual(
      new Set(["query", "mutation", "action"]),
    );
    expect(PUBLIC_API_EXAMPLES.map(({ name }) => name)).toContain(
      "finishedGoods/jobScans:extractJobTicket",
    );
    for (const example of PUBLIC_API_EXAMPLES) {
      expect(current[example.name]).toMatchObject({
        visibility: "public",
        kind: example.kind,
      });
    }
    // The inventory covers 241 representative functions, not every public export
    // or every successful payload hidden behind nested v.any() validators.
    expect(PUBLIC_API_EXAMPLES).toHaveLength(241);
    expect(publicEntries.length).toBeGreaterThan(PUBLIC_API_EXAMPLES.length);
  });

  for (const example of PUBLIC_API_EXAMPLES) {
    describe(example.name, () => {
      // The driver at the door and a customer have no session. Who asks makes no difference:
      // without a code that is open, everybody gets the one same answer.
      if (Object.hasOwn(NO_CODE, example.name)) {
        it.each([
          ["nobody", null],
          ["an unknown person", { subject: "unknown_public_fixture" }],
          ["somebody of this business", PUBLIC_API_ACTOR],
          ["somebody of another business", PUBLIC_API_FOREIGN_ACTOR],
        ])("answers %s without a code the same", async (_who, identity) => {
          const world = await createPublicApiWorld(MODULES);
          await expect(
            invokePublicExample(world, example, identity ?? undefined),
          ).resolves.toEqual(NO_CODE[example.name]);
          expect(transport).not.toHaveBeenCalled();
        });
        it("takes no argument that it does not name", async () => {
          const world = await createPublicApiWorld(MODULES);
          await expect(
            invokePublicExample(world, example, undefined, {
              ...example.args(world),
              warehouseId: world.warehouses.alphaA,
            }),
          ).rejects.toThrow(/Validator error|extra field/i);
        });
        return;
      }
      const rawLineAction =
        example.name === "customerLine/transport:connectPrimary" ||
        example.name === "staffLine/transport:connect";
      const denied = rawLineAction ? connectionDenied : contextDenied;
      it("denies an anonymous registered call with valid arguments", async () => {
        const world = await createPublicApiWorld(MODULES);
        await denied(invokePublicExample(world, example), "ANONYMOUS");
      });
      it("rejects an identity that is absent from the verified mirror", async () => {
        const world = await createPublicApiWorld(MODULES);
        await denied(
          invokePublicExample(world, example, {
            subject: "unknown_public_fixture",
            org_id: "org_fixture_a",
          }),
          "USER_UNKNOWN",
        );
      });
      it("rejects a session without an active organization claim", async () => {
        const world = await createPublicApiWorld(MODULES);
        await denied(
          invokePublicExample(world, example, {
            subject: "user_fixture_a",
          }),
          "ACTIVE_ORGANIZATION_MISSING",
        );
      });
      it("runs Convex's argument validators instead of calling a handler directly", async () => {
        const world = await createPublicApiWorld(MODULES);
        const invalid =
          example.name === "workspace/current:readCurrent"
            ? { orgId: world.orgB }
            : { ...example.args(world), warehouseId: 42 };
        await expect(
          invokePublicExample(world, example, PUBLIC_API_ACTOR, invalid),
        ).rejects.toThrow(/Validator error|extra field/i);
        expect(transport).not.toHaveBeenCalled();
      });
      if (rawLineAction) {
        it("denies an active workspace actor without the LINE connection grant", async () => {
          const world = await createPublicApiWorld(MODULES);
          await connectionDenied(
            invokePublicExample(world, example, PUBLIC_API_ACTOR),
          );
        });
      }
      if (
        !example.name.startsWith("hr/") &&
        !example.name.startsWith("aiUsage/") &&
        !example.name.startsWith("authorization/") &&
        !example.name.startsWith("customers/") &&
        !example.name.startsWith("customerLine/") &&
        !example.name.startsWith("staffLine/") &&
        !example.name.startsWith("procurement/") &&
        !example.name.startsWith("sales/") &&
        !example.name.startsWith("search/") &&
        !example.name.startsWith("session/") &&
        !example.name.startsWith("workspace/")
      ) {
        it("denies another tenant's warehouse without leaking its owner", async () => {
          const world = await createPublicApiWorld(MODULES);
          await contextDenied(
            invokePublicExample(world, example, PUBLIC_API_FOREIGN_ACTOR),
            "WAREHOUSE_UNKNOWN",
          );
        });
        it("denies an ungranted warehouse inside the actor's own tenant", async () => {
          const world = await createPublicApiWorld(MODULES);
          await contextDenied(
            invokePublicExample(world, example, PUBLIC_API_ACTOR, {
              ...example.args(world),
              warehouseId: world.warehouses.bravoA,
            }),
            "WAREHOUSE_OUT_OF_SCOPE",
          );
        });
      }
    });
  }
});

describe("representative registered payloads and safe HR capability gates", () => {
  it("keeps batch, product, pallet and storage detail fields used by existing clients", async () => {
    vi.stubEnv("R2_BUCKET", "photos-test");
    vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
    vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
    const world = await createPublicApiWorld(MODULES);
    // A stored rate: enabling Staff LINE schedules no USD/THB fetch.
    await world.t.run((ctx) =>
      ctx.db.insert("usdThbRates", {
        rate: 33.5,
        date: "2026-11-27",
        fetchedAt: Date.now(),
      }),
    );
    await world.t.mutation(internal.staffLine.provision.enableForOrganization, {
      orgId: world.orgA,
    });
    await world.t.mutation(
      internal.customerLine.provision.grantOrgAdminLineAccess,
      { orgId: world.orgA },
    );
    const expected: Readonly<Record<string, object | null>> = {
      "staffLine/admin:status": { connection: null },
      // Seeded when Staff LINE is enabled; amounts only, never chat text.
      "staffLine/agents:agents": {
        agents: [
          { key: "ownerBrief", budgetThb: 1500, spentSatang: 0, state: "ok" },
          { key: "warehouse", budgetThb: 800, spentSatang: 0, state: "ok" },
          { key: "purchasing", budgetThb: 800, spentSatang: 0, state: "ok" },
          { key: "hr", budgetThb: 800, spentSatang: 0, state: "ok" },
        ],
      },
      "staffLine/self:confirmLink": { ok: false, code: "LINK_UNAVAILABLE" },
      "customerLine/connection:viewer": {
        canRead: true,
        canManageGroups: true,
        canSend: true,
        canManageConnection: true,
      },
      // No LINE account is connected, and nobody wrote.
      "customerLine/chats:counts": {
        needsYou: { count: 0, more: false },
        followUp: { count: 0, more: false },
      },
      "customerLine/chatMessages:list": { page: [], continueCursor: null },
      "customers/catalogue:viewer": { canManage: true },
      "customers/catalogue:listCustomersPage": {
        status: "ready",
        page: [
          {
            customerId: expect.any(String),
            code: "C-0001",
            name: "Public contract customer",
            status: "ACTIVE",
            province: "Bangkok",
          },
        ],
        isDone: true,
        continueCursor: "",
        scanned: 1,
      },
      "customers/writes:createCustomer": {
        ok: true,
        customerId: expect.any(String),
        replayed: false,
      },
      "customers/catalogue:listCustomerRowDetails": {
        canManage: true,
        rows: [],
      },
      "customers/tags:listCustomerTags": [],
      "customers/signs:companies": { moreCustomers: false },
      "customers/signs:saveCompany": { ok: true, replayed: false },
      "customers/signs:setCustomerSign": { ok: false, code: "NOT_FOUND" },
      "customers/linking:reviewSummary": {
        canViewWarehouseData: true,
        canReview: true,
        unresolvedNameCount: 0,
        unresolvedScanCount: 0,
        hasMore: false,
      },
      "procurement/requests:access": {
        permissions: [
          "procurement.request.own",
          "procurement.approval.decide",
          "procurement.sourcing.manage",
          "procurement.order.release",
          "procurement.receipt.record",
          "procurement.finance.read",
          "procurement.policy.manage",
          "procurement.release.manage",
        ],
      },
      "procurement/requests:listMine": { items: [], isDone: true },
      "procurement/approvals:listAssigned": { items: [], isDone: true },
      "procurement/policy:overview": {
        configured: true,
        policyVersion: 1,
        suppliers: [],
        rules: [],
      },
      "procurement/orders:listQueue": {
        demand: [],
        orders: [],
        suppliers: [],
        isDone: true,
      },
      "procurement/receipts:listReceiving": { items: [], isDone: true },
      "procurement/finance:list": { items: [], isDone: true },
      "procurement/orders:getForRelease": null,
      "procurement/dispatch:listExceptions": { items: [], isDone: true },
      "procurement/releaseRules:decisions": { items: [], isDone: true },
      // The inventory dashboard of a warehouse with no jobs or zones yet.
      "dashboard/alerts:summary": {
        ok: true,
        late: { count: 0, capped: false, veryLate: 0, mostDaysLate: 0 },
        dueSoon: { count: 0, capped: false },
        fullZones: { count: 0, capped: false },
      },
      "dashboard/delivery:late": { ok: true, items: [], isDone: true },
      "dashboard/stock:aging": { ok: true, total: 0, oldStock: 0 },
      "dashboard/space:zones": {
        ok: true,
        period: { from: "2026-11-26", to: "2026-12-10" },
        zones: [],
        hasPlacements: false,
      },
      "dashboard/spaceInsights:history": {
        ok: true,
        zones: [],
        oftenFull: [],
        unused: [],
        buildings: [],
      },
      "dashboard/spaceInsights:fit": {
        ok: true,
        height: [],
        wrongCondition: [],
      },
      // An unknown zone is null, not an error.
      "dashboard/spaceInsights:zone": { ok: true, zone: null },
      "dashboard/stats:range": {
        ok: true,
        period: { from: "2026-12-01", to: "2026-12-10", ongoing: true },
        palletCounts: true,
        totals: { jobsIn: 0, jobsShipped: 0 },
      },
      "stock/board:buildings": [],
      "stock/handling:pallet": { pallet: { id: world.palletId } },
      // The fixture's pallet came in through the storage map.
      "stock/history:entries": {
        items: [{ kind: "RECEIVED", lines: [{ pallets: 1, pieces: 50 }] }],
        cursor: null,
      },
      "stock/moves:list": { items: [], more: false },
      "stock/problems:list": { items: [], cursor: null },
      "stock/shipments:list": { items: [], more: false },
      "stock/jobs:list": { items: [], more: false, cursor: null },
      "stock/jobRecord:read": null,
      "stock/jobs:sheetMatch": { job: null, customer: null, productIds: [] },
      "stock/jobsFromSheets:sheets": { job: null, count: 0, sheets: [] },
      "stock/packing:stickers": {
        pallets: [{ id: world.palletId, job: null, open: true }],
        undo: null,
      },
      "stock/storing:spotFor": {
        building: null,
        pallet: { id: world.palletId, pieces: 50, state: "waits" },
        rules: { count: "skip", label: "skip", store: "skip" },
      },
      // The store rule is "skip" here, and the pallet waits: nothing to rank by.
      "stock/storing:suggest": { none: null },
      "stock/arrivals:sending": null,
      "stock/road:list": { items: [], more: false, moreAt: null },
      "stock/road:due": { times: [], moreAt: null },
      "stock/dayChecks:rows": { late: null, days: [], hour: 17 },
      "stock/dayChecks:question": {
        building: { id: world.buildingId },
        customers: [],
        trucks: [],
        answered: null,
      },
      "stock/dayChecks:settings": {
        evening: true,
        hour: 17,
        late: false,
        undo: true,
      },
      // Off until a business wants it.
      "stock/driverCodes:open": { on: false, codes: [] },
      "stock/floor:today": {
        pack: { jobs: 0 },
        store: { pallets: 0 },
        load: { pallets: 0, late: 0 },
      },
      "stock/floor:seen": {
        kind: "pallet",
        id: world.palletId,
        next: "store",
        pieces: 50,
      },
      "stock/prints:settings": { bays: [], sticker: { copies: 1 } },
      "stock/prints:watch": { bays: [], job: null },
      "stock/prints:waiting": null,
      "stock/packing:find": { items: [{ id: world.palletId, job: null }] },
      "stock/deliveries:list": { items: [], cursor: null },
      "stock/transfers:coming": { items: [], more: false },
      "stock/returns:returnable": { items: [], cursor: null },
      "stock/papers:find": { items: [], more: false },
      "stock/loads:open": {
        ...{ filling: [], left: [], planned: [] },
        planning: "off",
      },
      "stock/plans:jobs": { jobs: [], more: false },
      // Nobody plans trucks until that step is switched on.
      "stock/fetching:screen": { kind: "off" },
      "stock/plans:screen": { plan: "off", trucks: [], truck: null },
      "stock/lots:ids": [],
      "stock/products:minimums": { items: [], more: false },
      "stock/counts:open": { items: [], more: false },
      "stock/areas:get": { rows: [], height: "off" },
      "stock/settings:get": { version: 0, rules: { scanLabels: false } },
      "stock/reports:historyRows": {
        items: [{ kind: "RECEIVED", lines: [{ pallets: 1, pieces: 50 }] }],
      },
      "stock/importing:check": { items: [] },
      "stock/jobsImport:check": { items: [] },
      "stock/summary:mine": { time: "08:00", line: false },
      "stock/placeSettings:save": {
        written: false,
        error: { code: "NO_PLACES" },
      },
      "storageLayouts/plans:list": [],
      // The layouts in code belong to the factory's own organization.
      "storageLayouts/plans:apply": {
        written: false,
        error: { code: "NOT_FOUND" },
      },
      "dashboard/quality:summary": {
        ok: true,
        jobs: { total: 0, located: 0, aiRead: 0 },
        // The fixture's one pallet has no measurements.
        pallets: { total: 1, measured: 0 },
      },
      "dashboard/settings:save": { ok: true, version: 1, changed: true },
      "dashboard/layouts:save": { ok: true, replayed: false, version: 1 },
      "dashboard/views:list": { views: [] },
      // A missing (or foreign) customer is null, not an error.
      "customers/workspace:getCustomerWorkspace": null,
      "customers/workspace:getCustomerPendingReview": null,
      "customers/requirements:getCustomerRequirements": null,
      "customers/places:getCustomerPlaces": null,
      "customers/documents:listCustomerDocuments": [],
      "customers/records:listCustomerContainers": [],
      "customers/problems:get": null,
      "customers/problems:listOfCustomer": {
        open: [],
        openMore: false,
        done: [],
        doneMore: false,
      },
      "customers/problems:list": { problems: [] },
      "customers/problems:month": { problems: 0, truncated: false, kinds: [] },
      "customers/activity:getCustomerActivity": null,
      "customers/activity:getLastDelivery": null,
      "customers/due:listDueCustomers": { customers: [], complete: true },
      "finishedGoods/jobRequirements:forJobs": [],
      "finishedGoods/attachments:beginUpload": {
        status: "pending",
        method: "PUT",
        contentType: "image/jpeg",
        assetId: expect.any(String),
        uploadUrl: expect.any(String),
      },
      "aiUsage/reports:summary": {
        complete: true,
        byFeature: {
          JOB_TICKET_SCAN: { operationCount: 0 },
          AI_SEARCH: { operationCount: 0 },
        },
      },
      "hr/access:display": {
        organizationId: world.orgA,
        permissions: expect.any(Array),
        timezoneSupported: true,
      },
      "hr/access:sitesPage": {
        ok: true,
        status: "ready",
        isDone: true,
        selected: null,
      },
      "hr/periods:list": {
        items: [{ id: world.periodId, status: "DRAFT" }],
        complete: true,
      },
      "hr/periods:listPage": {
        ok: true,
        status: "ready",
        page: [{ id: world.periodId, status: "DRAFT" }],
        isDone: true,
        sitesComplete: true,
      },
      // A past period with no one employed: refused before any write.
      "hr/periodClose:begin": {
        written: false,
        error: { code: "PERIOD_EMPTY" },
      },
      "hr/review:queue": { ok: true, complete: true, items: [] },
      "hr/review:queuePage": {
        ok: true,
        status: "ready",
        page: [],
        isDone: true,
        tab: "OPEN",
      },
      "hr/search:adminEmployees": { items: [], complete: true },
      "hr/self:profile": { linked: false },
      "hr/setup:listEmployees": { items: [], complete: true },
      "hr/setup:employeesPage": {
        ok: true,
        status: "ready",
        page: [],
        isDone: true,
        sitesComplete: true,
      },
      "hr/memberAccess:employeeAccess": { ok: false, code: "NOT_FOUND" },
      "hr/invitations:people": { ok: true, items: [] },
      "hr/preferences:current": { ok: false, code: "HR_NOT_LINKED" },
      "hr/recovery:reconcileRequest": { resolved: true, status: "FENCED" },
      "hr/policies:current": { ok: false, code: "POLICY_ORG_SCOPE_REQUIRED" },
      "hr/leaveRules:current": {
        ok: false,
        code: "POLICY_ORG_SCOPE_REQUIRED",
      },
      "hr/leaveChecks:current": {
        ok: false,
        code: "POLICY_ORG_SCOPE_REQUIRED",
      },
      "hr/leaveUsed:people": { ok: false, code: "POLICY_NOT_ACTIVE" },
      "hr/newsSwitch:current": {
        ok: false,
        code: "POLICY_ORG_SCOPE_REQUIRED",
      },
      "hr/startList:current": { ok: true, people: true, leave: false },
      "hr/leave:homeBalance": { ok: false, code: "HR_NOT_LINKED" },
      "hr/leave:self": { ok: false, code: "HR_NOT_LINKED" },
      "hr/announcements:self": { ok: false, code: "HR_NOT_LINKED" },
      "hr/notifications:list": { ok: false, code: "HR_NOT_LINKED" },
      "hr/notifications:unreadSummary": {
        clerkScope: {
          clerkOrgId: "org_fixture_a",
          clerkUserId: "user_fixture_a",
        },
        linked: false,
        total: 0,
      },
      "hr/payslipOverview:overview": {
        ok: false,
        code: "PAYROLL_SCOPE_REQUIRED",
      },
      "hr/payslips:list": { ok: false, code: "HR_NOT_LINKED" },
      "hr/org:getCompanyProfile": { profile: null },
      "hr/roster:shifts": { ok: true, complete: true, items: [] },
      "hr/employeeProfile:employeeLifecycle": { ok: false, code: "NOT_FOUND" },
      "hr/leaving:preview": { ok: false, code: "NOT_FOUND" },
      "hr/selfPeriods:list": { ok: false, code: "HR_NOT_LINKED" },
      // A client may not read with a date of its own.
      "hr/inbox:page": { ok: false, code: "BUSINESS_DATE_CHANGED" },
      "hr/ownStandIns:list": { ok: false, code: "BUSINESS_DATE_CHANGED" },
      "hr/requestReads:mine": { ok: false, code: "HR_NOT_LINKED" },
      "hr/requests:submit": {
        written: false,
        error: { code: "HR_NOT_LINKED" },
      },
      "hr/approvalFlows:delegations": { given: [], received: [] },
      "hr/documentNumbers:formats": expect.arrayContaining([
        expect.objectContaining({ docType: "OVERTIME", prefix: "OT" }),
      ]),
      "hr/attachments:beginUpload": { written: true },
      "hr/bonuses:list": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/claimPayments:awaiting": {
        written: false,
        error: { code: "PAYSLIP_CAPABILITY_UNAVAILABLE" },
      },
      "hr/claims:categories": [],
      "hr/clockDevices:list": { ok: true, items: [] },
      "hr/clockPlaces:requirements": { ok: false, code: "HR_NOT_LINKED" },
      "hr/corrections:withdraw": {
        written: false,
        error: { code: "NOT_FOUND", field: "correctionId" },
      },
      "hr/employeeBulk:importPreview": {
        ready: false,
        rows: [],
        errors: [
          { code: "CSV_COLUMN_MISSING", field: "employee_code", row: 1 },
        ],
      },
      "hr/employeeDocuments:expiring": { items: [], nextCursor: null },
      "hr/holidayCalendars:list": { ok: true, items: [] },
      "hr/holidayYear:plan": {
        ok: true,
        sites: [{ added: [], moved: [], renamed: [], removed: [], kept: [] }],
      },
      "hr/leaveFlow:queue": { complete: true, items: [] },
      "hr/leavePay:list": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/leaveSettlements:list": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/lifecycleSchedules:list": { items: [], nextCursor: null },
      "hr/overtime:mine": { ok: false, code: "HR_NOT_LINKED" },
      "hr/payItems:list": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/payrollReads:month": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/payViews:list": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/payrollBankFiles:accounts": {
        ok: false,
        code: "PAYROLL_SCOPE_REQUIRED",
      },
      "hr/payrollFiles:download": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/payrollPayments:record": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/payrollReads:runs": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/payrollRuns:create": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/payrollSettings:get": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/payrollSlips:self": { ok: false, code: "HR_NOT_LINKED" },
      "hr/payrollUnpaid:list": { ok: false, code: "PAYROLL_SCOPE_REQUIRED" },
      "hr/peoplePolicy:get": {
        version: 0,
        probationDays: 119,
        leaverAccessDays: 0,
      },
      "hr/peopleReports:report": {
        ok: true,
        rows: [],
        totals: { amount: 0, rows: 0 },
        nextCursor: null,
      },
      "hr/recalculate:preview": {
        ok: false,
        code: "RECALCULATION_TOO_LARGE",
        field: "employeeIds",
      },
      "hr/requestEvents:switches": expect.arrayContaining([
        expect.objectContaining({
          event: "SUBMITTED",
          inApp: true,
          external: false,
        }),
      ]),
      "hr/requestOutbox:channels": { items: [], sendingEnabled: false },
      "hr/requestSettings:list": expect.arrayContaining([
        expect.objectContaining({ key: "OVERTIME", enabled: true, version: 0 }),
      ]),
      "hr/salary:list": {
        written: false,
        error: { code: "PAYROLL_SCOPE_REQUIRED" },
      },
      "hr/settingsOverview:current": {
        ok: true,
        rules: { late: null, requestsOn: 7 },
        shifts: 0,
        holiday: null,
      },
      "hr/shiftPatterns:list": { ok: true, items: [] },
      "hr/leaveReview:one": { ok: false, code: "BUSINESS_DATE_CHANGED" },
      "hr/myRequests:list": { ok: false, code: "HR_NOT_LINKED" },
      "hr/myRequests:one": { ok: false, code: "HR_NOT_LINKED" },
      "hr/periodReadiness:open": { ok: true, items: expect.any(Array) },
      "hr/requestForm:route": { ok: false, code: "HR_NOT_LINKED" },
      "hr/standIns:active": { ok: true, items: [] },
      "hr/teamToday:groups": { ok: true, groups: expect.any(Object) },
      "hr/timeExport:covers": { ok: true, people: 0, wider: false },
      "hr/timeExport:download": { written: true, rows: 0, nextCursor: null },
      "hr/timeReports:departments": { ok: true, employees: 0, items: [] },
      "hr/timeResults:mine": { ok: false, code: "HR_NOT_LINKED" },
      "hr/warnings:mine": { ok: false, code: "HR_NOT_LINKED" },
      "hr/workRules:list": { ok: true, currentId: null, items: [] },
      "sales/requests:drop": { ok: false, code: "NOT_FOUND" },
      "sales/costs:askContact": { ok: false, code: "NOT_FOUND" },
      "sales/prices:newVersion": { ok: false, code: "NOT_FOUND" },
      "sales/sending:send": { ok: false, code: "NOT_FOUND" },
      "sales/lineSending:get": null,
      "sales/files:sign": [],
      "sales/approvals:answer": { ok: false, code: "NOT_FOUND" },
      "sales/links:get": null,
      "sales/settings:get": {
        lowPriceBps: 1200,
        mineBps: 1200,
        version: 0,
      },
      "sales/reads:waitingCount": { count: 0, more: false },
      "sales/orders:drop": { ok: false, code: "NOT_FOUND" },
      "sales/ordersQuestions:askDays": { ok: false, code: "NOT_FOUND" },
      "sales/ordersConfirm:startAnyway": { ok: false, code: "NOT_FOUND" },
      "sales/creditLimits:get": null,
      "sales/ordersDeposit:askLess": { ok: false, code: "NOT_FOUND" },
      "sales/ordersChange:giveUp": { ok: false, code: "NOT_FOUND" },
      "sales/ordersClose:rest": null,
      "sales/ordersClose:moneyAfter": null,
      "sales/ordersSends:takeBack": { ok: false, code: "NOT_FOUND" },
      "sales/ordersKept:keep": { ok: false, code: "NOT_FOUND" },
      "sales/ordersFollow:get": null,
      "sales/ordersFiles:sign": [],
      "sales/ordersReads:waitingCount": { count: 0, more: false },
      "finishedGoods/batches:getBatch": {
        batch: { _id: world.batchId, status: "DRAFT", revision: 1 },
        product: { _id: world.productId, sku: "PUBLIC-1" },
        units: [],
        editable: true,
      },
      "finishedGoods/batchManagement:get": {
        batch: { _id: world.batchId, status: "DRAFT", revision: 1 },
        product: { _id: world.productId, sku: "PUBLIC-1" },
        units: [],
      },
      // The seeded Org admin administers Access.
      "authorization/members:membersPage": {
        status: "ready",
        page: [expect.objectContaining({ isSelf: true, status: "ACTIVE" })],
        isDone: true,
        continueCursor: "",
      },
      "authorization/reach:sensitiveHolders": {
        areas: expect.arrayContaining([
          expect.objectContaining({
            area: "access",
            holders: [expect.objectContaining({ isSelf: true })],
          }),
        ]),
      },
      "authorization/roles:getMyEffectiveGrants": { canManageAccess: true },
      "session/bootstrap:current": {
        workspace: { ok: true, value: { organization: { id: world.orgA } } },
        hrAccess: { ok: true },
        aiUsageAccess: { ok: true },
        effectiveGrants: { ok: true, value: { canManageAccess: true } },
      },
      "aiUsage/dimensions:warehouseOptions": {
        status: "ready",
        isDone: true,
        continueCursor: "",
      },
      "finishedGoods/catalogue:findSku": {
        _id: world.productId,
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        sku: "PUBLIC-1",
        name: "Public contract product",
        unit: "PCS",
        status: "ACTIVE",
      },
      "finishedGoods/jobShipments:shipJobScans": {
        written: false,
        error: { code: "SCAN_GROUP_SIZE_INVALID" },
      },
      "finishedGoods/jobScans:listJobScans": {
        items: [],
        continueCursor: expect.any(String),
        isDone: true,
      },
      "finishedGoods/summaryMaintenance:prepare": {
        ready: true,
        isDone: true,
        scanned: 1,
      },
      "finishedGoods/workflow:getPallet": {
        placement: null,
        destination: null,
        carriesPallet: false,
      },
      "finishedGoods/jobScanLocations:resolve": {
        ok: false,
        error: { code: "LOCATION_NOT_FOUND" },
      },
      "storageLayouts/locationCatalogue:page": {
        status: "ready",
        page: [],
        isDone: true,
      },
      "workspace/current:readCurrent": {
        organization: { id: world.orgA, name: "Tenant A" },
        warehouses: [
          {
            id: world.warehouses.alphaA,
            code: "ALPHA",
            name: "Warehouse ALPHA",
          },
        ],
        navigationPermissions: expect.any(Array),
        complete: true,
      },
      "workspace/quickMenus:current": {
        clerkScope: {
          clerkOrgId: "org_fixture_a",
          clerkUserId: "user_fixture_a",
        },
        actorUserId: world.userA,
        customized: false,
        version: 0,
      },
      "workspace/quickMenus:save": {
        ok: true,
        replayed: false,
        version: 1,
        pinnedKeys: ["admin.aiUsage", "planner.finishedGoods"],
      },
      // Runs after save in inventory order, so the receipt exists.
      "workspace/quickMenus:receiptStatus": { status: "CONFIRMED", version: 1 },
    };
    const checked: string[] = [];
    expect(Object.keys(expected).sort()).toEqual(
      PUBLIC_API_EXAMPLES.filter((example) => example.kind !== "action")
        .map(({ name }) => name)
        // Whole answers of these two are above and in `stock-driver`.
        .filter((name) => !Object.hasOwn(NO_CODE, name))
        .sort(),
    );
    for (const example of PUBLIC_API_EXAMPLES) {
      const expectedResult = expected[example.name];
      if (expectedResult === undefined) continue;
      const outcome = await invokePublicExample(
        world,
        example,
        PUBLIC_API_ACTOR,
      );
      expect(outcome).toMatchObject({
        ok: true,
        requestId: expect.any(String),
      });
      const value = allowedValue(outcome);
      if (
        expectedResult === null ||
        example.name === "customers/catalogue:listCustomersPage"
      )
        expect(value).toEqual(expectedResult);
      else expect(value).toMatchObject(expectedResult);
      checked.push(example.name);
    }
    expect(checked.sort()).toEqual(Object.keys(expected).sort());
    const actor = world.t.withIdentity(PUBLIC_API_ACTOR);
    // The reviewed no-active-client migration moves immutable history out of
    // current detail. Exercise both registered endpoints, not a mock adapter.
    const detail = allowedValue(
      await actor.query(api.finishedGoods.batches.getBatch, {
        warehouseId: world.warehouses.alphaA,
        batchId: world.batchId,
      }),
    );
    expect(detail).not.toHaveProperty("history");
    const revisions = allowedValue(
      await actor.query(api.finishedGoods.batches.pageBatchRevisions, {
        warehouseId: world.warehouses.alphaA,
        batchId: world.batchId,
        pageSize: 20,
      }),
    );
    expect(revisions).toMatchObject({
      page: [{ batchId: world.batchId, revision: 1 }],
      isDone: true,
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("keeps the other tenant's workspace result isolated", async () => {
    const world = await createPublicApiWorld(MODULES);
    const example = PUBLIC_API_EXAMPLES.find(
      ({ name }) => name === "workspace/current:readCurrent",
    )!;
    const value = allowedValue(
      await invokePublicExample(world, example, PUBLIC_API_FOREIGN_ACTOR),
    );
    expect(value).toMatchObject({
      organization: { id: world.orgB },
      warehouses: [{ id: world.warehouses.alphaB }],
    });
    expect(JSON.stringify(value)).not.toContain(world.orgA);
    expect(JSON.stringify(value)).not.toContain(world.warehouses.alphaA);
  });
});

describe("shipping registered job-ticket action", () => {
  it("calls only mocked provider transport and preserves the real extraction result contract", async () => {
    const world = await createPublicApiWorld(MODULES);
    vi.stubEnv("AI_IMAGE_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "synthetic-provider-test-key");
    vi.stubEnv("JOB_SCAN_DEMO_AI", "0");
    const extraction = {
      factory_order: "FO-PUBLIC-100",
      product_barcode_text: "PUBLIC-SKU",
      part_name: "Synthetic part",
      quantity: "50",
    };
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(extraction),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const result = await world.t
      .withIdentity(PUBLIC_API_ACTOR)
      .action(api.finishedGoods.jobScans.extractJobTicket, {
        warehouseId: world.warehouses.alphaA,
        imageUrl: "https://example.test/synthetic-ticket.png",
      });
    expect(result).toMatchObject({
      ok: true,
      requestId: expect.any(String),
      value: {
        ok: true,
        mock: false,
        fields: {
          factoryOrder: "FO-PUBLIC-100",
          productBarcodeText: "PUBLIC-SKU",
          partName: "Synthetic part",
          quantity: 50,
        },
        raw: JSON.stringify(extraction),
      },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer synthetic-provider-test-key",
        }),
      }),
    );
  });

  it("denies the real read-only role before provider transport", async () => {
    const world = await createPublicApiWorld(MODULES, "SUPERVISOR");
    vi.stubEnv("AI_IMAGE_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "synthetic-provider-test-key");
    const result = await world.t
      .withIdentity(PUBLIC_API_ACTOR)
      .action(api.finishedGoods.jobScans.extractJobTicket, {
        warehouseId: world.warehouses.alphaA,
        imageUrl: "https://example.test/synthetic-ticket.png",
      });
    expect(result).toMatchObject({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED" },
    });
    expect(transport).not.toHaveBeenCalled();
  });
});

// convex-test's withIdentity supplies already-authenticated claims. These tests
// prove claim/mirror/tenant rejection, not JWT cryptographic verification. A real
// issuer, signed convex token and expired/invalid JWT require trusted staging.
