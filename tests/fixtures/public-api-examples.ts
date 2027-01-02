import { makeFunctionReference, type FunctionReference } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { PAYROLL_PERMISSION_CODES } from "../../convex/lib/permissions";
import {
  ORDER_PERMISSION,
  SALES_PERMISSION_CODES,
} from "../../convex/model/authorization/navigationPermissions";
import { enableProcurement } from "../../convex/procurement/provision";
import { createStorageBuilding, writeLayout } from "./layout-writer";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
  type ConvexTestModuleMap,
} from "./convex-tenant-world";

export const PUBLIC_API_ACTOR = {
  subject: "user_fixture_a",
  org_id: "org_fixture_a",
};
const PUBLIC_API_CLERK_SCOPE = {
  clerkOrgId: PUBLIC_API_ACTOR.org_id,
  clerkUserId: PUBLIC_API_ACTOR.subject,
};
export const PUBLIC_API_FOREIGN_ACTOR = {
  subject: "user_fixture_a",
  org_id: "org_fixture_b",
};

export type PublicApiWorld = ConvexTenantWorld & {
  readonly productId: Id<"finishedGoodsProducts">;
  readonly batchId: Id<"finishedGoodsBatches">;
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly buildingId: Id<"storageBuildings">;
  readonly periodId: Id<"hrPeriods">;
};

export function allowedValue(outcome: unknown): unknown {
  if (
    outcome === null ||
    typeof outcome !== "object" ||
    !("ok" in outcome) ||
    outcome.ok !== true ||
    !("value" in outcome)
  ) {
    throw new Error("Expected a permitted registered public API result.");
  }
  return outcome.value;
}

function writtenId(outcome: unknown): string {
  const value = allowedValue(outcome);
  if (
    value === null ||
    typeof value !== "object" ||
    !("written" in value) ||
    value.written !== true ||
    !("documentId" in value) ||
    typeof value.documentId !== "string"
  ) {
    throw new Error("Expected a successful registered fixture write.");
  }
  return value.documentId;
}

/**
 * Use the real role catalogue and registered mutations, without handler stubs.
 * Payroll grants are the one addition: no default role carries them, so an
 * administrator grants them on the Access page. The building comes from the
 * layout fixture, because the app has no command that draws one. Every ID belongs to a schema-validated
 * in-memory document rather than a hand-written string that only looks like one.
 */
export async function createPublicApiWorld(
  modules: ConvexTestModuleMap,
  role: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN",
): Promise<PublicApiWorld> {
  const world = await createConvexTenantWorld(modules);
  const authorization = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    extraGrants: {
      HR_ADMIN: [
        ...PAYROLL_PERMISSION_CODES,
        ...SALES_PERMISSION_CODES,
        ORDER_PERMISSION.plan,
      ],
    },
  });
  // Purchasing is opt-in; tenant A uses the operator's enable path.
  await world.t.run((ctx) => enableProcurement(ctx, { orgId: world.orgA }));
  const actor = world.t.withIdentity(PUBLIC_API_ACTOR);
  const warehouseId = world.warehouses.alphaA;
  const product = writtenId(
    await actor.mutation(api.finishedGoods.workflow.saveProduct, {
      warehouseId,
      requestId: "public-fixture-product",
      sku: "PUBLIC-1",
      name: "Public contract product",
      unit: "PCS",
      storageFormat: "PALLET",
      defaultQuantity: 50,
      storageCondition: "ANY",
      draft: false,
    }),
  );
  const productId = await world.t.run(async (ctx) =>
    ctx.db.normalizeId("finishedGoodsProducts", product),
  );
  if (productId === null)
    throw new Error("Registered product write returned the wrong table ID.");
  const batch = writtenId(
    await actor.mutation(api.finishedGoods.batches.saveBatchDraft, {
      warehouseId,
      productId,
      requestId: "public-fixture-batch",
      storageFormat: "PALLET",
      totalQuantity: 50,
      packages: [
        {
          quantity: 50,
          dimensionsChecked: true,
          lengthMm: 1_200,
          widthMm: 1_000,
          heightMm: 1_400,
        },
      ],
    }),
  );
  const batchId = await world.t.run(async (ctx) =>
    ctx.db.normalizeId("finishedGoodsBatches", batch),
  );
  if (batchId === null)
    throw new Error("Registered batch write returned the wrong table ID.");
  const building = writtenId(
    await writeLayout(actor, createStorageBuilding, {
      warehouseId,
      requestId: "public-fixture-building",
      code: "PUBLIC-B",
      name: "Public contract building",
      widthMm: 10_000,
      depthMm: 20_000,
      defaultFloorHeightMm: 3_000,
      floorCount: 1,
    }),
  );
  const buildingId = await world.t.run(async (ctx) =>
    ctx.db.normalizeId("storageBuildings", building),
  );
  if (buildingId === null)
    throw new Error("Registered building write returned the wrong table ID.");
  const pallet = writtenId(
    await actor.mutation(api.stock.handling.addPallets, {
      warehouseId,
      buildingId,
      productId,
      requestId: "public-fixture-pallet",
      pieces: 50,
      piecesPerPallet: 50,
    }),
  );
  const palletId = await world.t.run(async (ctx) =>
    ctx.db.normalizeId("finishedGoodsPallets", pallet),
  );
  if (palletId === null)
    throw new Error("Registered pallet write returned the wrong table ID.");
  // A past attendance period with no employees: closing it is refused.
  const periodId = await world.t.run((ctx) =>
    ctx.db.insert("hrPeriods", {
      orgId: world.orgA,
      warehouseId,
      startDate: "2020-01-01",
      endDate: "2020-01-07",
      status: "DRAFT",
      draftVersion: 1,
      latestClosedVersion: 0,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    }),
  );
  if (role !== "ORG_ADMIN") {
    const roleId = authorization.rolesA.get(role);
    if (roleId === undefined)
      throw new Error("Missing existing read-only fixture role.");
    await world.t.run(
      async (ctx) =>
        await ctx.db.patch("membershipRoles", authorization.membershipRoleA, {
          roleId,
        }),
    );
  } else {
    // A second role, so the ORG_ADMIN role keeps its shipped grants.
    await world.t.run((ctx) =>
      ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: authorization.identities.membershipA,
        roleId: authorization.rolesA.get("HR_ADMIN")!,
        grantedAt: 0,
      }),
    );
  }
  return {
    ...world,
    productId,
    batchId,
    palletId,
    buildingId,
    periodId,
  };
}

type Kind = "query" | "mutation" | "action";
type ExampleFor<K extends Kind> = {
  readonly name: string;
  readonly kind: K;
  readonly reference: FunctionReference<
    K,
    "public",
    Record<string, unknown>,
    unknown
  >;
  readonly args: (world: PublicApiWorld) => Record<string, unknown>;
};
export type PublicApiExample =
  ExampleFor<"query"> | ExampleFor<"mutation"> | ExampleFor<"action">;

function example<K extends Kind>(
  name: string,
  kind: K,
  args: ExampleFor<K>["args"],
): ExampleFor<K> {
  return {
    name,
    kind,
    reference: makeFunctionReference<K, Record<string, unknown>, unknown>(name),
    args,
  };
}

// Each shipping public module has an explicit example. The coverage suite
// compares this inventory with runtime registered exports, so new modules
// cannot silently be omitted. This is representative coverage, not every API.
/** An id of the right table that belongs to no row. */
const MISSING_QUOTATION = `${"9".repeat(17)}salesQuotations`;
const MISSING_ORDER = `${"9".repeat(17)}salesOrders`;

export const PUBLIC_API_EXAMPLES: readonly PublicApiExample[] = [
  example("aiUsage/reports:summary", "query", () => ({})),
  example("aiUsage/dimensions:warehouseOptions", "query", () => ({})),
  example("authorization/members:membersPage", "query", () => ({})),
  example("authorization/reach:sensitiveHolders", "query", () => ({})),
  example("authorization/roles:getMyEffectiveGrants", "query", () => ({})),
  example("search/ai:interpret", "action", () => ({
    query: "",
    context: { page: null, employee: false, date: false, period: false },
  })),
  example("session/bootstrap:current", "query", () => ({})),
  example("staffLine/admin:status", "query", () => ({})),
  example("staffLine/agents:agents", "query", () => ({})),
  example("staffLine/self:confirmLink", "mutation", () => ({
    link: "synthetic-ref",
  })),
  example("staffLine/transport:connect", "action", () => ({
    channelSecret: "synthetic-channel-secret",
    accessToken: "synthetic-channel-token",
  })),
  example("customerLine/connection:viewer", "query", () => ({})),
  example("customerLine/chats:counts", "query", () => ({})),
  example("customerLine/chatMessages:list", "query", () => ({
    chatId: "no-chat",
  })),
  example("customerLine/transport:connectPrimary", "action", () => ({
    channelSecret: "synthetic-channel-secret",
    accessToken: "synthetic-channel-token",
  })),
  example("customers/catalogue:viewer", "query", () => ({})),
  example("procurement/requests:access", "query", () => ({})),
  example("procurement/requests:listMine", "query", () => ({})),
  example("procurement/approvals:listAssigned", "query", () => ({})),
  example("procurement/policy:overview", "query", () => ({})),
  example("procurement/orders:listQueue", "query", () => ({})),
  example("procurement/orders:getForRelease", "query", () => ({
    orderId: "missing-order",
  })),
  example("procurement/receipts:listReceiving", "query", () => ({})),
  example("procurement/finance:list", "query", () => ({})),
  example("procurement/dispatch:listExceptions", "query", () => ({})),
  example("procurement/releaseRules:decisions", "query", () => ({})),
  example("customers/writes:createCustomer", "mutation", () => ({
    requestId: "public-customer-create",
    name: "Public contract customer",
    deliveryAddress: { line: "Private address", province: "Bangkok" },
  })),
  example("customers/catalogue:listCustomersPage", "query", () => ({
    pageSize: 20,
  })),
  example("customers/catalogue:listCustomerRowDetails", "query", () => ({
    customerIds: [],
  })),
  example("customers/tags:listCustomerTags", "query", () => ({})),
  example("customers/signs:companies", "query", () => ({})),
  example("customers/signs:saveCompany", "mutation", () => ({
    requestId: "public-company-save",
    code: "PUB",
    name: "Public contract company",
    colour: 11,
  })),
  example("customers/signs:setCustomerSign", "mutation", () => ({
    requestId: "public-customer-sign",
    customerId: "missing-customer",
    expectedVersion: 1,
  })),
  example("customers/linking:reviewSummary", "query", () => ({})),
  example("customers/workspace:getCustomerWorkspace", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/workspace:getCustomerPendingReview", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/requirements:getCustomerRequirements", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/places:getCustomerPlaces", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/documents:listCustomerDocuments", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/records:listCustomerContainers", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/problems:get", "query", () => ({
    problemId: "missing-problem",
  })),
  example("customers/problems:listOfCustomer", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/problems:list", "query", () => ({ view: "OPEN" })),
  example("customers/problems:month", "query", () => ({ month: "2026-12" })),
  example("customers/problemAi:propose", "action", () => ({ text: " " })),
  example("customers/activity:getCustomerActivity", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/activity:getLastDelivery", "query", () => ({
    customerId: "missing-customer",
  })),
  example("customers/due:listDueCustomers", "query", () => ({
    today: "2026-12-10",
  })),
  example("customers/setupAi:proposeCustomerSetup", "action", () => ({
    customerId: "missing-customer",
    target: "CONTACT",
    text: " ",
  })),
  example("sales/requests:drop", "mutation", () => ({
    requestId: "public-quotation-drop",
    quotationId: MISSING_QUOTATION,
    expectedRevision: 1,
  })),
  example("sales/costs:askContact", "mutation", () => ({
    requestId: "public-quotation-question",
    quotationId: MISSING_QUOTATION,
    expectedRevision: 1,
    question: "Which paper?",
  })),
  example("sales/prices:newVersion", "mutation", () => ({
    requestId: "public-quotation-version",
    quotationId: MISSING_QUOTATION,
    expectedRevision: 1,
  })),
  example("sales/sending:send", "mutation", () => ({
    requestId: "public-quotation-send",
    quotationId: MISSING_QUOTATION,
    expectedRevision: 1,
    way: "LINE",
  })),
  example("sales/lineSending:get", "query", () => ({
    quotationId: MISSING_QUOTATION,
  })),
  example("sales/files:sign", "mutation", () => ({
    quotationId: MISSING_QUOTATION,
    documentIds: [],
  })),
  example("sales/approvals:answer", "mutation", () => ({
    requestId: "public-quotation-low-price",
    quotationId: MISSING_QUOTATION,
    expectedRevision: 1,
    yes: true,
  })),
  example("sales/links:get", "query", () => ({
    quotationId: MISSING_QUOTATION,
  })),
  example("sales/links:make", "action", () => ({
    requestId: "public-quotation-link",
    quotationId: MISSING_QUOTATION,
    linkNo: 1,
  })),
  example("sales/customerPage:open", "mutation", () => ({
    code: "a".repeat(43),
  })),
  example("sales/customerPage:answer", "mutation", () => ({
    code: "a".repeat(43),
    versionNo: 1,
    sentAt: 1,
    kind: "YES",
    name: "Somebody",
  })),
  example("sales/settings:get", "query", () => ({})),
  example("sales/reads:waitingCount", "query", () => ({})),
  example("sales/orders:drop", "mutation", () => ({
    requestId: "public-order-drop",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
  })),
  example("sales/ordersQuestions:askDays", "mutation", () => ({
    requestId: "public-order-days",
    orderId: MISSING_ORDER,
  })),
  example("sales/ordersConfirm:startAnyway", "mutation", () => ({
    requestId: "public-order-start",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
  })),
  example("sales/creditLimits:get", "query", () => ({
    customerId: `${"9".repeat(17)}customers`,
  })),
  example("sales/ordersDeposit:askLess", "mutation", () => ({
    requestId: "public-order-ask-less",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
  })),
  example("sales/ordersChange:giveUp", "mutation", () => ({
    requestId: "public-order-give-up",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
  })),
  example("sales/ordersClose:rest", "query", () => ({
    orderId: MISSING_ORDER,
  })),
  example("sales/ordersClose:moneyAfter", "query", () => ({
    orderId: MISSING_ORDER,
    lines: [],
  })),
  example("sales/ordersSends:takeBack", "mutation", () => ({
    requestId: "public-order-back",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
    send: 1,
  })),
  example("sales/ordersKept:keep", "mutation", () => ({
    requestId: "public-order-keep",
    orderId: MISSING_ORDER,
    expectedRevision: 1,
    line: 1,
  })),
  example("sales/ordersFollow:get", "query", () => ({
    orderId: MISSING_ORDER,
  })),
  example("sales/ordersFiles:sign", "mutation", () => ({
    orderId: MISSING_ORDER,
    documentIds: [],
  })),
  example("sales/ordersReads:waitingCount", "query", () => ({})),
  example("finishedGoods/jobRequirements:forJobs", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    jobScanIds: [],
  })),
  example("dashboard/alerts:summary", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("dashboard/delivery:late", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
    pageSize: 20,
  })),
  example("dashboard/stock:aging", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("dashboard/space:zones", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
    period: { mode: "cycle", year: 2026, month: 12 },
  })),
  example("dashboard/spaceInsights:history", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("dashboard/spaceInsights:fit", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("dashboard/spaceInsights:zone", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
    zoneId: "not-a-zone",
  })),
  example("stock/board:buildings", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("stock/handling:pallet", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    palletId: w.palletId,
  })),
  example("stock/history:entries", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/moves:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/problems:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/placeSettings:save", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
    requestId: "public-place-settings",
    buildingId: w.buildingId,
    locationIds: [],
    set: { stackHigh: 2 },
  })),
  example("stock/shipments:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    today: "2026-12-10",
  })),
  example("stock/jobs:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    status: "OPEN",
  })),
  example("stock/storing:spotFor", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    palletId: w.palletId,
  })),
  example("stock/storing:suggest", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    palletId: w.palletId,
  })),
  example("stock/jobRecord:read", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    jobId: "no-job-has-this",
  })),
  example("stock/jobs:sheetMatch", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    number: "FO-1",
    customerName: "Siam Print",
    productCode: "PART-1",
  })),
  example("stock/jobsFromSheets:sheets", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    number: "FO-1",
  })),
  example("stock/packing:stickers", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    palletIds: [w.palletId],
  })),
  example("stock/loads:open", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/fetching:screen", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/plans:screen", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/plans:jobs", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  // An address that names nothing any more.
  example("stock/arrivals:sending", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    dispatchId: "gone",
  })),
  example("stock/road:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/road:due", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/dayChecks:rows", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    at: "2026-12-10 17",
  })),
  example("stock/dayChecks:question", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    at: "2026-12-10 17",
  })),
  example("stock/dayChecks:settings", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  // The two without a session: a code that nobody made.
  example("stock/driver:look", "query", () => ({ code: "a".repeat(43) })),
  example("stock/driver:say", "mutation", () => ({
    code: "a".repeat(43),
    pallets: ["001"],
    rev: 0,
  })),
  example("stock/driverCodes:make", "action", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/driverCodes:open", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/floor:today", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("stock/floor:seen", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    code: "001",
  })),
  example("stock/prints:settings", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("stock/prints:watch", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("stock/prints:waiting", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    bay: "bay-1",
  })),
  example("stock/packing:find", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    text: "001",
  })),
  example("stock/deliveries:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    today: "2026-12-10",
  })),
  example("stock/transfers:coming", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/returns:returnable", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    today: "2026-12-10",
  })),
  example("stock/papers:find", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    text: "DN-7",
  })),
  example("stock/lots:ids", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    codes: ["L-1"],
  })),
  example("stock/products:minimums", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/counts:open", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/areas:get", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("stock/settings:get", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("stock/reports:historyRows", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("stock/importing:check", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
    rows: [],
  })),
  example("stock/jobsImport:check", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    rows: [],
  })),
  example("stock/summary:mine", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    buildingId: w.buildingId,
  })),
  example("dashboard/stats:range", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
    period: { mode: "month", year: 2026, month: 12 },
  })),
  example("dashboard/quality:summary", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    today: "2026-12-10",
  })),
  example("dashboard/settings:save", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
    expectedVersion: 0,
    settings: {
      cutoffDay: 20,
      soonDays: 3,
      veryLateDays: 7,
      oldStockDays: 90,
      longerThanUsual: 2,
      zoneFullPct: 95,
    },
  })),
  example("dashboard/layouts:save", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
    requestId: "public-api-layout-1",
    expectedVersion: 0,
    tabs: [
      {
        id: "today",
        hidden: false,
        widgets: [{ key: "doNow", size: "full" }],
      },
    ],
  })),
  example("dashboard/views:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("hr/access:display", "query", () => ({})),
  example("hr/access:sitesPage", "query", () => ({ search: "a" })),
  example("hr/periods:list", "query", () => ({})),
  example("hr/periods:listPage", "query", () => ({ pageSize: 20 })),
  example("hr/periodClose:begin", "mutation", (world) => ({
    requestId: "public-period-close",
    periodId: world.periodId,
    expectedFingerprint: "not-reviewed",
  })),
  example("hr/review:queue", "query", () => ({
    from: "2026-10-01",
    to: "2026-10-01",
  })),
  example("hr/review:queuePage", "query", () => ({
    from: "2026-10-01",
    to: "2026-10-01",
    tab: "OPEN",
  })),
  example("hr/search:adminEmployees", "query", () => ({ text: "fixture" })),
  example("hr/self:profile", "query", () => ({})),
  example("hr/setup:listEmployees", "query", () => ({})),
  example("hr/setup:employeesPage", "query", () => ({ search: "fixture" })),
  example("hr/memberAccess:employeeAccess", "query", () => ({
    employeeId: "nobody",
  })),
  example("hr/invitations:people", "query", () => ({
    employeeIds: ["nobody"],
  })),
  example("hr/preferences:current", "query", () => ({})),
  example("hr/recovery:reconcileRequest", "mutation", () => ({
    operation: "hr.preferences.save",
    requestId: "public-uncertain-preferences",
  })),
  example("hr/policies:current", "query", () => ({
    capability: "ANNOUNCEMENTS",
  })),
  example("hr/leaveRules:current", "query", () => ({})),
  example("hr/leaveChecks:current", "query", () => ({})),
  example("hr/leaveUsed:people", "query", () => ({})),
  example("hr/newsSwitch:current", "query", () => ({})),
  example("hr/startList:current", "query", () => ({ today: "2099-06-15" })),
  example("hr/leave:homeBalance", "query", () => ({})),
  example("hr/leave:self", "query", () => ({})),
  example("hr/announcements:self", "query", () => ({})),
  example("hr/notifications:list", "query", () => ({})),
  example("hr/notifications:unreadSummary", "query", () => ({})),
  example("hr/payslipOverview:overview", "query", () => ({})),
  example("hr/payslips:list", "query", () => ({})),
  example("hr/org:getCompanyProfile", "query", () => ({})),
  example("hr/roster:shifts", "query", (world) => ({
    warehouseId: world.warehouses.alphaA,
  })),
  example("hr/employeeProfile:employeeLifecycle", "query", () => ({
    employeeId: "missing",
  })),
  example("hr/leaving:preview", "query", () => ({
    employeeId: "missing",
    lastDay: "2000-01-01",
  })),
  example("hr/requestReads:mine", "query", () => ({})),
  example("hr/inbox:page", "query", () => ({ today: "2000-01-01" })),
  example("hr/ownStandIns:list", "query", () => ({ today: "2000-01-01" })),
  example("hr/requests:submit", "mutation", () => ({
    requestId: "coverage-hr-request-submit",
    details: {
      kind: "OFFSITE",
      place: "HOME",
      from: "2026-12-21",
      to: "2026-12-21",
    },
    reason: "Coverage",
  })),
  example("hr/approvalFlows:delegations", "query", () => ({})),
  example("hr/documentNumbers:formats", "query", () => ({})),
  example("hr/attachments:beginUpload", "mutation", () => ({
    fileName: "evidence.pdf",
    contentType: "application/pdf",
    size: 1,
    purpose: "REQUEST",
  })),
  example("hr/bonuses:list", "mutation", () => ({
    requestId: "coverage-hr-bonus-list",
  })),
  example("hr/claimPayments:awaiting", "mutation", () => ({
    requestId: "coverage-hr-claims-due",
    kind: "EXPENSE",
  })),
  example("hr/claims:categories", "query", () => ({})),
  example("hr/clockDevices:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("hr/clockPlaces:requirements", "query", () => ({})),
  example("hr/corrections:withdraw", "mutation", () => ({
    requestId: "coverage-hr-correction-withdraw",
    correctionId: "missing",
    expectedVersion: 1,
  })),
  example("hr/employeeBulk:importPreview", "query", () => ({ csv: "" })),
  example("hr/employeeDocuments:expiring", "query", () => ({
    until: "2026-12-31",
  })),
  example("hr/holidayCalendars:list", "query", () => ({ year: 2026 })),
  example("hr/holidayYear:plan", "query", (w) => ({
    year: 2026,
    lists: [{ warehouseIds: [w.warehouses.alphaA], days: [] }],
  })),
  example("hr/leaveFlow:queue", "query", () => ({})),
  example("hr/leavePay:list", "query", () => ({
    employeeId: "missing",
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/leaveSettlements:list", "mutation", () => ({
    requestId: "coverage-hr-settlements",
    status: "PROPOSED",
  })),
  example("hr/lifecycleSchedules:list", "query", () => ({})),
  example("hr/overtime:mine", "query", () => ({
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/payItems:list", "mutation", () => ({
    requestId: "coverage-hr-pay-items",
  })),
  example("hr/payViews:list", "query", () => ({})),
  example("hr/payrollBankFiles:accounts", "query", () => ({
    runId: "missing",
  })),
  example("hr/payrollFiles:download", "mutation", () => ({
    requestId: "coverage-hr-payroll-file",
    file: "BANK",
    period: "missing",
  })),
  example("hr/payrollPayments:record", "mutation", () => ({
    requestId: "coverage-hr-payroll-payment",
    runId: "missing",
    results: [{ rowId: "missing", status: "PAID" }],
  })),
  example("hr/payrollReads:month", "query", () => ({ fallback: "2026-12" })),
  example("hr/payrollReads:runs", "query", () => ({})),
  example("hr/payrollRuns:create", "mutation", () => ({
    requestId: "coverage-hr-payroll-run",
    kind: "REGULAR",
    payMonth: "2026-12",
    payType: "ALL",
  })),
  example("hr/payrollSettings:get", "query", () => ({})),
  example("hr/payrollSlips:self", "query", () => ({})),
  example("hr/payrollUnpaid:list", "query", () => ({ runId: "missing" })),
  example("hr/peoplePolicy:get", "query", () => ({})),
  example("hr/peopleReports:report", "query", () => ({
    report: "EXPENSES",
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/recalculate:preview", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    employeeIds: [],
    from: "2026-01-01",
    to: "2026-01-02",
    action: { kind: "PLAN" },
  })),
  example("hr/requestEvents:switches", "query", () => ({})),
  example("hr/requestOutbox:channels", "query", () => ({})),
  example("hr/requestSettings:list", "query", () => ({})),
  example("hr/salary:list", "mutation", () => ({
    requestId: "coverage-hr-salary-list",
    date: "2026-12-31",
  })),
  example("hr/settingsOverview:current", "query", () => ({
    today: "2026-12-10",
  })),
  example("hr/shiftPatterns:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("hr/leaveReview:one", "query", () => ({
    today: "2026-12-22",
    id: "missing",
  })),
  example("hr/myRequests:list", "query", () => ({})),
  example("hr/myRequests:one", "query", () => ({ id: "missing" })),
  example("hr/periodReadiness:open", "query", () => ({})),
  example("hr/requestForm:route", "query", () => ({ kind: "TIME_FIX" })),
  example("hr/standIns:active", "query", () => ({})),
  example("hr/teamToday:groups", "query", () => ({})),
  example("hr/timeExport:covers", "query", () => ({
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/timeExport:download", "mutation", () => ({
    requestId: "coverage-hr-time-export",
    report: "TIME",
    unit: "MINUTES",
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/timeReports:departments", "query", () => ({
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/timeResults:mine", "query", () => ({
    from: "2026-12-01",
    to: "2026-12-31",
  })),
  example("hr/warnings:mine", "query", () => ({})),
  example("hr/workRules:list", "query", () => ({})),
  example("hr/selfPeriods:list", "query", () => ({})),
  example("finishedGoods/batches:getBatch", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    batchId: w.batchId,
  })),
  example("finishedGoods/attachments:beginUpload", "mutation", (w) => ({
    contentType: "image/jpeg",
    size: 123,
    warehouseId: w.warehouses.alphaA,
  })),
  example("finishedGoods/batchManagement:get", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    batchId: w.batchId,
  })),
  example("finishedGoods/catalogue:findSku", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    sku: "PUBLIC-1",
  })),
  example("finishedGoods/jobScanLocations:resolve", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    code: "PUBLIC-UNKNOWN-LOCATION",
  })),
  example("finishedGoods/jobScans:listJobScans", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    filter: "ALL",
    pageSize: 20,
  })),
  example("finishedGoods/jobShipments:shipJobScans", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
    requestId: "public-api-ship-example",
    ids: [],
    expectedVersions: [],
  })),
  example("finishedGoods/jobScans:extractJobTicket", "action", (w) => ({
    warehouseId: w.warehouses.alphaA,
    imageUrl: "https://example.test/synthetic-ticket.png",
  })),
  example(
    "finishedGoods/locationImage:extractLocationLabel",
    "action",
    (w) => ({
      warehouseId: w.warehouses.alphaA,
      imageDataUrl: "data:image/jpeg;base64,YWJj",
    }),
  ),
  example("finishedGoods/summaryMaintenance:prepare", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("finishedGoods/workflow:getPallet", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    palletId: w.palletId,
  })),
  example("storageLayouts/locationCatalogue:page", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
    pageSize: 20,
  })),
  example("storageLayouts/plans:apply", "mutation", (w) => ({
    warehouseId: w.warehouses.alphaA,
    key: "FG1",
  })),
  example("storageLayouts/plans:list", "query", (w) => ({
    warehouseId: w.warehouses.alphaA,
  })),
  example("workspace/current:readCurrent", "query", () => ({})),
  example("workspace/quickMenus:current", "query", () => ({})),
  example("workspace/quickMenus:save", "mutation", (w) => ({
    requestId: "public-home-quick-menu-save",
    expectedClerkScope: PUBLIC_API_CLERK_SCOPE,
    expectedActorUserId: w.userA,
    expectedVersion: 0,
    pinnedKeys: ["admin.aiUsage", "planner.finishedGoods"],
  })),
  example("workspace/quickMenus:receiptStatus", "query", (w) => ({
    requestId: "public-home-quick-menu-save",
    expectedClerkScope: PUBLIC_API_CLERK_SCOPE,
    expectedActorUserId: w.userA,
    expectedVersion: 0,
    pinnedKeys: ["admin.aiUsage", "planner.finishedGoods"],
  })),
];

export async function invokePublicExample(
  world: PublicApiWorld,
  example: PublicApiExample,
  identity?: { readonly subject: string; readonly org_id?: string },
  args = example.args(world),
): Promise<unknown> {
  const harness =
    identity === undefined ? world.t : world.t.withIdentity(identity);
  switch (example.kind) {
    case "query":
      return await harness.query(example.reference, args);
    case "mutation":
      return await harness.mutation(example.reference, args);
    case "action":
      return await harness.action(example.reference, args);
  }
}
