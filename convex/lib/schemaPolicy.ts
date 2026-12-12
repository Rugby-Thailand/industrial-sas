import type {
  GenericSchema,
  SchemaDefinition,
  TableDefinition,
} from "convex/server";
import type { GenericValidator } from "convex/values";

import { TENANT_DISCRIMINATOR } from "./tenantTable";

export const GLOBAL_TABLES = [
  "organizations",
  "users",
  "permissions",
  "customerLineRoutes",
  "jobTicketStorageSweep",
] as const;

export const TENANT_TABLES = [
  "warehouses",
  "customers",
  "customerCatalogueSignals",
  "customerAliases",
  "customerWarehouseActivity",
  "customerLineConnections",
  "customerLineGroups",
  "customerLineContacts",
  "customerLineQuestions",
  "customerLineEvents",
  "memberships",
  "membershipRoles",
  "membershipWarehouses",
  "roles",
  "rolePermissions",
  "entitlements",
  "featureSwitches",
  "roleChangeApprovals",
  "auditEvents",
  "idempotencyRecords",
  "devices",
  "sessionsAudit",
  "supportGrants",
  "locations",
  "storageBuildings",
  "storageFloors",
  "storageFloorReservedBlocks",
  "storageZones",
  "storagePositions",
  "finishedGoodsProducts",
  "finishedGoodsProductSummaries",
  "finishedGoodsUnitContributions",
  "finishedGoodsSummaryReadiness",
  "finishedGoodsChangeShards",
  "finishedGoodsWarehouseTotals",
  "storageCatalogueSignals",
  "finishedGoodsBatches",
  "finishedGoodsBatchRevisions",
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "storageZoneOccupancy",
  "storageZoneOccupancyEntries",
  "storageZoneOccupancyReadiness",
  "storageZoneSurfaces",
  "finishedGoodsScanAssignments",
  "finishedGoodsJobScans",
  "jobTicketAssets",
  "finishedGoodsJobScanSearchRows",
  "finishedGoodsJobScanTerms",
  "finishedGoodsJobScanTermGrams",
  "finishedGoodsJobScanGrams",
  "locationSearchGrams",
  "searchIndexReadiness",
  "searchIndexReconcile",
  "finishedGoodsCounters",
  "finishedGoodsMoves",
  "finishedGoodsHistoryStarts",
  "finishedGoodsDailyStats",
  "storageZoneDailyOccupancy",
  "dashboardSettings",
  "hrEmployees",
  "hrCompanyProfiles",
  "hrCompanyLogos",
  "hrBranches",
  "hrDepartments",
  "hrPositions",
  "hrPositionLevels",
  "hrEmployeeProfiles",
  "hrEmployeePayments",
  "hrEmploymentEvents",
  "hrShortcutPreferences",
  "homeQuickMenuPreferences",
  "hrPolicyDrafts",
  "hrPolicyVersions",
  "hrLeaveAccounts",
  "hrLeaveLedger",
  "hrLeaveRequests",
  "hrLeaveRequestRevisions",
  "hrLeaveDayClaims",
  "hrAnnouncements",
  "hrAnnouncementRecipients",
  "hrNotifications",
  "hrNotificationBatches",
  "hrPayslipImports",
  "hrPayslipRows",
  "hrPayslipPayloads",
  "hrPayslipTickets",
  "hrHolidays",
  "hrShifts",
  "hrRosterAssignments",
  "hrAttendanceDays",
  "hrAttendanceEvents",
  "hrCorrectionRequests",
  "hrPeriods",
  "hrPeriodVersions",
  "hrPeriodRows",
  "actionQuotas",
  "aiUsageEvents",
  "aiUsageOperations",
  "aiUsageDailySummaries",
  "aiCostSettings",
  "procurementSettings",
  "procurementSuppliers",
  "procurementApprovalRules",
  "procurementDelegations",
  "procurementRequests",
  "procurementRequestRevisions",
  "procurementRequestDecisions",
  "procurementApprovalAssignments",
  "procurementDemandLines",
  "procurementAllocations",
  "procurementOrders",
  "procurementOrderRevisions",
  "procurementReceivingEvents",
  "procurementReceivingExceptions",
  "procurementDispatches",
  "procurementReleaseRules",
  "procurementDispatchPauses",
  "procurementReleaseLedgers",
  "procurementReleaseDecisions",
] as const;

export type GlobalTableName = (typeof GLOBAL_TABLES)[number];
export type TenantTableName = (typeof TENANT_TABLES)[number];

export type TableClassification = "global" | "tenant" | "unclassified";

export function classifyTable(name: string): TableClassification {
  if ((GLOBAL_TABLES as readonly string[]).includes(name)) return "global";
  if ((TENANT_TABLES as readonly string[]).includes(name)) return "tenant";
  return "unclassified";
}

/**
 * Tenant tables whose writes feed derived rows maintained in the same
 * transaction (product summaries, warehouse totals, zone occupancy and
 * surfaces, catalogue signals, search indexes). A tenant mutation may write
 * them only when it declares the derived-state `writer` that owns those
 * updates; `mutationWithOrg` refuses the write otherwise. Which derived rows
 * change, and how, belongs to that writer, not to this policy.
 */
export const PROJECTED_SOURCE_TABLES: ReadonlySet<TenantTableName> = new Set([
  "locations",
  "storageBuildings",
  "storageFloors",
  "storageZones",
  "storagePositions",
  "finishedGoodsProducts",
  "finishedGoodsBatches",
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "finishedGoodsMoves",
  "finishedGoodsJobScans",
] as const satisfies readonly TenantTableName[]);

export const FORBIDDEN_FIELD_WORDS = [
  "password",
  "passwd",
  "passcode",
  "secret",
  "secrets",
  "token",
  "tokens",
  "credential",
  "credentials",
  "mfa",
  "totp",
  "otp",
  "pin",
  "cookie",
  "bearer",
  "jwt",
  "authorization",
] as const;

export const FORBIDDEN_FIELD_PHRASES = [
  "apikey",
  "accesskey",
  "secretkey",
  "signingkey",
  "privatekey",
  "sessiontoken",
  "refreshtoken",
  "accesstoken",
  "recoverycode",
  "backupcode",
] as const;

export function fieldWords(fieldPath: string): readonly string[] {
  return fieldPath
    .replaceAll("[]", "")
    .replaceAll("[*]", "")
    .split(/[._]/)
    .flatMap((part) => part.split(/(?=[A-Z])/))
    .map((word) => word.toLowerCase())
    .filter((word) => word.length > 0);
}

export type UniquenessCondition =
  | { readonly kind: "always" }
  | { readonly kind: "whenPresent"; readonly fields: readonly string[] }
  | { readonly kind: "nonEmpty"; readonly field: string }
  | { readonly kind: "activePlacement" };

export const ALWAYS: UniquenessCondition = Object.freeze({ kind: "always" });

export function whenPresent(...fields: readonly string[]): UniquenessCondition {
  return { kind: "whenPresent", fields };
}

export type UniquenessContract = {
  readonly table: string;
  readonly key: readonly string[];
  readonly condition: UniquenessCondition;
};

export function uniquenessIndexName(key: readonly string[]): string {
  return `by_${key.join("_")}`;
}

export const UNIQUENESS_CONTRACTS: readonly UniquenessContract[] = [
  { table: "hrCompanyProfiles", key: ["orgId"], condition: ALWAYS },
  { table: "hrCompanyLogos", key: ["orgId"], condition: ALWAYS },
  { table: "hrBranches", key: ["orgId", "revenueBranchNo"], condition: ALWAYS },
  { table: "hrDepartments", key: ["orgId", "nameKey"], condition: ALWAYS },
  { table: "hrPositions", key: ["orgId", "nameKey"], condition: ALWAYS },
  { table: "hrPositionLevels", key: ["orgId", "nameKey"], condition: ALWAYS },
  {
    table: "hrEmployeeProfiles",
    key: ["orgId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrEmployeePayments",
    key: ["orgId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrLeaveRequestRevisions",
    key: ["orgId", "leaveRequestId", "version"],
    condition: ALWAYS,
  },
  { table: "hrPolicyDrafts", key: ["orgId", "capability"], condition: ALWAYS },
  {
    table: "hrPolicyVersions",
    key: ["orgId", "capability", "effectiveDate"],
    condition: ALWAYS,
  },
  {
    table: "hrLeaveAccounts",
    key: ["orgId", "employeeId", "type", "periodStart"],
    condition: ALWAYS,
  },
  {
    table: "hrLeaveDayClaims",
    key: ["orgId", "employeeId", "businessDate"],
    condition: ALWAYS,
  },
  {
    table: "hrAnnouncementRecipients",
    key: ["orgId", "announcementId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrNotifications",
    key: ["orgId", "employeeId", "eventKey"],
    condition: ALWAYS,
  },
  {
    table: "hrShifts",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  {
    table: "hrRosterAssignments",
    key: ["orgId", "employeeId", "businessDate"],
    condition: ALWAYS,
  },
  {
    table: "aiUsageEvents",
    key: ["orgId", "operationId", "attemptNo"],
    condition: ALWAYS,
  },
  {
    table: "aiUsageEvents",
    key: ["orgId", "providerGenerationId"],
    condition: whenPresent("providerGenerationId"),
  },
  {
    table: "aiUsageOperations",
    key: ["orgId", "operationId"],
    condition: ALWAYS,
  },
  {
    table: "aiUsageDailySummaries",
    key: ["orgId", "summaryKey"],
    condition: ALWAYS,
  },
  { table: "aiCostSettings", key: ["orgId", "version"], condition: ALWAYS },
  { table: "procurementSettings", key: ["orgId"], condition: ALWAYS },
  {
    table: "procurementSuppliers",
    key: ["orgId", "normalizedName"],
    condition: ALWAYS,
  },
  {
    table: "procurementRequests",
    key: ["orgId", "sequence"],
    condition: ALWAYS,
  },
  {
    table: "procurementRequestRevisions",
    key: ["orgId", "requestId", "revision"],
    condition: ALWAYS,
  },
  {
    table: "procurementDemandLines",
    key: ["orgId", "requestId", "lineKey"],
    condition: ALWAYS,
  },
  { table: "procurementOrders", key: ["orgId", "sequence"], condition: ALWAYS },
  {
    table: "procurementOrders",
    key: ["orgId", "creationRequestId"],
    condition: whenPresent("creationRequestId"),
  },
  {
    table: "procurementOrderRevisions",
    key: ["orgId", "orderId", "revision"],
    condition: ALWAYS,
  },
  {
    table: "procurementReceivingEvents",
    key: ["orgId", "creationRequestId"],
    condition: whenPresent("creationRequestId"),
  },
  {
    table: "procurementReceivingExceptions",
    key: ["orgId", "resolutionRequestId"],
    condition: whenPresent("resolutionRequestId"),
  },
  // One send intent per order revision, whatever request ID released it.
  {
    table: "procurementDispatches",
    key: ["orgId", "orderId", "revision"],
    condition: ALWAYS,
  },
  {
    table: "procurementDispatches",
    key: ["orgId", "releaseRequestId"],
    condition: whenPresent("releaseRequestId"),
  },
  // One immutable version sequence per release-rule scope.
  {
    table: "procurementReleaseRules",
    key: ["orgId", "scopeKey", "version"],
    condition: ALWAYS,
  },
  {
    table: "procurementDispatchPauses",
    key: ["orgId", "scopeKey"],
    condition: ALWAYS,
  },
  // The daily limit serializes on one ledger row per day and currency.
  {
    table: "procurementReleaseLedgers",
    key: ["orgId", "day", "currency"],
    condition: ALWAYS,
  },
  {
    table: "finishedGoodsPallets",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  {
    table: "finishedGoodsPlacements",
    // Position codes identify a location group and are intentionally shared.
    // Moves legitimately retain a STORED source and RESERVED destination.
    // Only one hold per pallet/status is live; RELEASED rows are history.
    key: ["orgId", "palletId", "status"],
    condition: { kind: "activePlacement" },
  },
  {
    table: "finishedGoodsCounters",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  { table: "finishedGoodsHistoryStarts", key: ["orgId"], condition: ALWAYS },
  {
    table: "dashboardSettings",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "finishedGoodsProducts",
    key: ["orgId", "warehouseId", "sku"],
    condition: { kind: "nonEmpty", field: "sku" },
  },
  {
    table: "storageBuildings",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  {
    table: "storageZones",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  {
    table: "storageFloors",
    key: ["orgId", "buildingId", "floorNumber"],
    condition: ALWAYS,
  },
  {
    table: "hrPeriodRows",
    key: ["orgId", "versionId", "employeeId", "businessDate"],
    condition: ALWAYS,
  },
  {
    table: "finishedGoodsPlacements",
    key: ["orgId", "assignmentId", "sequence"],
    condition: whenPresent("assignmentId", "sequence"),
  },
  { table: "organizations", key: ["clerkOrganizationId"], condition: ALWAYS },
  { table: "users", key: ["clerkUserId"], condition: ALWAYS },
  { table: "permissions", key: ["code"], condition: ALWAYS },
  { table: "customerLineRoutes", key: ["webhookKey"], condition: ALWAYS },
  { table: "customerLineRoutes", key: ["botUserId"], condition: ALWAYS },
  {
    table: "customerLineConnections",
    key: ["orgId", "webhookKey"],
    condition: ALWAYS,
  },
  {
    table: "customerLineConnections",
    key: ["orgId", "botUserId"],
    condition: ALWAYS,
  },
  {
    table: "customerLineContacts",
    key: ["orgId", "groupId", "lineUserId"],
    condition: ALWAYS,
  },
  {
    table: "customerLineEvents",
    key: ["orgId", "connectionId", "eventId"],
    condition: ALWAYS,
  },
  { table: "warehouses", key: ["orgId", "code"], condition: ALWAYS },
  { table: "customers", key: ["orgId", "code"], condition: ALWAYS },
  {
    table: "customerAliases",
    key: ["orgId", "customerId", "normalizedAlias"],
    condition: ALWAYS,
  },
  {
    table: "customerWarehouseActivity",
    key: ["orgId", "customerId", "warehouseId"],
    condition: ALWAYS,
  },
  { table: "memberships", key: ["orgId", "userId"], condition: ALWAYS },
  {
    table: "memberships",
    key: ["orgId", "clerkMembershipId"],
    condition: ALWAYS,
  },
  {
    table: "membershipRoles",
    key: ["orgId", "membershipId", "roleId"],
    condition: ALWAYS,
  },
  {
    table: "membershipWarehouses",
    key: ["orgId", "membershipId", "warehouseId"],
    condition: ALWAYS,
  },
  { table: "roles", key: ["orgId", "key"], condition: ALWAYS },
  {
    table: "rolePermissions",
    key: ["orgId", "roleId", "permissionCode"],
    condition: ALWAYS,
  },
  { table: "entitlements", key: ["orgId", "key"], condition: ALWAYS },
  { table: "featureSwitches", key: ["orgId", "switchKey"], condition: ALWAYS },
  {
    table: "idempotencyRecords",
    key: ["orgId", "operation", "requestId"],
    condition: ALWAYS,
  },
  {
    table: "devices",
    key: ["orgId", "installationId"],
    condition: whenPresent("installationId"),
  },
  { table: "devices", key: ["orgId", "label"], condition: ALWAYS },
  {
    table: "locations",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  {
    table: "storagePositions",
    key: ["orgId", "locationId"],
    condition: ALWAYS,
  },
  { table: "storagePositions", key: ["orgId", "qrValue"], condition: ALWAYS },
  {
    table: "storagePositions",
    key: ["orgId", "warehouseId", "code"],
    condition: ALWAYS,
  },
  { table: "hrEmployees", key: ["orgId", "code"], condition: ALWAYS },
  {
    table: "hrShortcutPreferences",
    key: ["orgId", "userId"],
    condition: ALWAYS,
  },
  {
    table: "homeQuickMenuPreferences",
    key: ["orgId", "userId"],
    condition: ALWAYS,
  },
  {
    table: "hrEmployees",
    key: ["orgId", "userId"],
    condition: whenPresent("userId"),
  },
  {
    table: "hrHolidays",
    key: ["orgId", "warehouseId", "date"],
    condition: ALWAYS,
  },
  {
    table: "hrAttendanceDays",
    key: ["orgId", "employeeId", "businessDate"],
    condition: ALWAYS,
  },
  {
    table: "hrPeriodVersions",
    key: ["orgId", "periodId", "version"],
    condition: ALWAYS,
  },
] as const;

/* Bounded lookup contracts (indexed, deliberately not unique)                 */

export type LookupContract = {
  readonly table: string;
  readonly key: readonly string[];
};

export const BOUNDED_LOOKUP_CONTRACTS: readonly LookupContract[] = [
  { table: "customerAliases", key: ["orgId", "normalizedAlias"] },
  // Primary OA: at most one row is primary; reads take(2) and refuse ambiguity.
  { table: "customerLineConnections", key: ["orgId", "primary"] },
  // Enrollment history of one LINE group on one OA; latest wins.
  {
    table: "customerLineGroups",
    key: ["orgId", "connectionId", "lineGroupId"],
  },
  { table: "customerLineQuestions", key: ["orgId", "groupId", "messageId"] },
  { table: "customerLineQuestions", key: ["orgId", "groupId", "state"] },
  {
    table: "customerLineEvents",
    key: ["orgId", "connectionId", "unsentMessageId"],
  },
  { table: "hrDepartments", key: ["orgId", "managerEmployeeId"] },
  // Approvers of one submitted revision; closed together by its decision.
  {
    table: "procurementApprovalAssignments",
    key: ["orgId", "requestId", "revision"],
  },
  { table: "procurementDelegations", key: ["orgId", "delegateUserId"] },
  // The allocations of one order, and of one request across its orders.
  { table: "procurementAllocations", key: ["orgId", "orderId"] },
  { table: "procurementAllocations", key: ["orgId", "requestId", "status"] },
  // The receiving ledger and review exceptions of one order.
  { table: "procurementReceivingEvents", key: ["orgId", "orderId"] },
  { table: "procurementReceivingExceptions", key: ["orgId", "orderId"] },
  { table: "supportGrants", key: ["orgId", "ticketRef"] },
  // Pending changes of one role, and the expiry sweep over pending changes.
  { table: "roleChangeApprovals", key: ["orgId", "roleId", "status"] },
  { table: "roleChangeApprovals", key: ["orgId", "status", "expiresAt"] },
  { table: "storagePositions", key: ["orgId", "zoneId", "status"] },
  { table: "hrEmployees", key: ["orgId", "warehouseId"] },
  { table: "hrEmployees", key: ["orgId", "supervisorUserId"] },
  { table: "hrAttendanceDays", key: ["orgId", "warehouseId", "businessDate"] },
  { table: "hrAttendanceEvents", key: ["orgId", "dayId"] },
  { table: "hrCorrectionRequests", key: ["orgId", "dayId"] },
  { table: "hrPeriods", key: ["orgId", "warehouseId"] },
  { table: "hrPeriodRows", key: ["orgId", "versionId"] },
  // Home unread badges: one `.take(UNREAD_BADGE_CAP)` per event.
  {
    table: "hrNotifications",
    key: ["orgId", "employeeId", "unread", "event"],
  },
] as const;

export type IndexFacts = {
  readonly name: string;
  readonly fields: readonly string[];
};

export type TableFacts = {
  readonly name: string;
  readonly classification: TableClassification;
  readonly fieldNames: readonly string[];
  readonly optionalFieldNames: readonly string[];
  readonly fieldPaths: readonly string[];
  readonly indexes: readonly IndexFacts[];
};

function descend(
  validator: GenericValidator,
  path: string,
  out: string[],
): void {
  switch (validator.kind) {
    case "object":
      for (const [name, child] of Object.entries(validator.fields)) {
        const childPath = `${path}.${name}`;
        out.push(childPath);
        descend(child, childPath, out);
      }
      return;
    case "array":
      descend(validator.element, `${path}[]`, out);
      return;
    case "record":
      descend(validator.value, `${path}[*]`, out);
      return;
    case "union":
      for (const member of validator.members) descend(member, path, out);
      return;
    default:
      return;
  }
}

export function describeTable(
  name: string,
  definition: TableDefinition,
): TableFacts {
  const documentValidator = definition.validator;
  const variants =
    documentValidator.kind === "union"
      ? documentValidator.members
      : [documentValidator];
  if (variants.some((variant) => variant.kind !== "object"))
    throw new Error(`Table "${name}" requires object variants`);
  const fields = new Map<string, GenericValidator>();
  const optionalFieldNames: string[] = [];
  const fieldPaths: string[] = [];
  for (const variant of variants) {
    if (variant.kind !== "object") continue;
    for (const [fieldName, fieldValidator] of Object.entries(variant.fields)) {
      fields.set(fieldName, fieldValidator);
      if (fieldValidator.isOptional === "optional")
        optionalFieldNames.push(fieldName);
      fieldPaths.push(fieldName);
      descend(fieldValidator, fieldName, fieldPaths);
    }
  }
  const fieldNames = [...fields.keys()];
  // A required tenant discriminator must be present on every union branch.
  for (const field of fieldNames) {
    if (
      variants.some(
        (variant) => variant.kind === "object" && !(field in variant.fields),
      )
    )
      optionalFieldNames.push(field);
  }

  return {
    name,
    classification: classifyTable(name),
    fieldNames,
    optionalFieldNames,
    fieldPaths,
    indexes: definition[" indexes"]().map((index) => ({
      name: index.indexDescriptor,
      fields: index.fields,
    })),
  };
}

export function describeSchema(
  schema: SchemaDefinition<GenericSchema, boolean>,
): readonly TableFacts[] {
  return Object.entries(schema.tables).map(([name, definition]) =>
    describeTable(name, definition),
  );
}

/** Storage IDs are deployment-wide. Only file claims and cleanup use this index. */
export function isJobTicketStorageIndex(
  table: string,
  index: TableFacts["indexes"][number],
): boolean {
  return (
    table === "jobTicketAssets" &&
    index.name === "by_storageId" &&
    index.fields.length === 1 &&
    index.fields[0] === "storageId"
  );
}

export function tenantTableViolations(facts: TableFacts): readonly string[] {
  const problems: string[] = [];

  if (!facts.fieldNames.includes(TENANT_DISCRIMINATOR)) {
    problems.push(
      `${facts.name}: tenant table has no "${TENANT_DISCRIMINATOR}" field`,
    );
  }
  if (facts.fieldNames[0] !== TENANT_DISCRIMINATOR) {
    problems.push(
      `${facts.name}: "${TENANT_DISCRIMINATOR}" is not the first declared field ` +
        `(found "${facts.fieldNames[0] ?? "<none>"}")`,
    );
  }
  if (facts.optionalFieldNames.includes(TENANT_DISCRIMINATOR)) {
    problems.push(
      `${facts.name}: "${TENANT_DISCRIMINATOR}" is optional; a document with no ` +
        "tenant belongs to every tenant",
    );
  }
  if (facts.indexes.length === 0) {
    problems.push(
      `${facts.name}: tenant table declares no index, so it can only be scanned`,
    );
  }
  for (const index of facts.indexes) {
    if (
      index.fields[0] !== TENANT_DISCRIMINATOR &&
      !isJobTicketStorageIndex(facts.name, index)
    ) {
      problems.push(
        `${facts.name}.${index.name}: index begins with "${index.fields[0] ?? "<none>"}" ` +
          `instead of "${TENANT_DISCRIMINATOR}"`,
      );
    }
  }

  return problems;
}

export function globalTableViolations(facts: TableFacts): readonly string[] {
  return facts.fieldNames.includes(TENANT_DISCRIMINATOR)
    ? [
        `${facts.name}: global table carries "${TENANT_DISCRIMINATOR}"; ` +
          "either scope it properly or remove it from GLOBAL_TABLES",
      ]
    : [];
}

export function forbiddenFieldPaths(facts: TableFacts): readonly string[] {
  const forbidden: string[] = [];

  for (const path of facts.fieldPaths) {
    const words = fieldWords(path);
    for (const word of words) {
      if ((FORBIDDEN_FIELD_WORDS as readonly string[]).includes(word)) {
        forbidden.push(`${facts.name}.${path} (word "${word}")`);
      }
    }
    for (let index = 0; index + 1 < words.length; index += 1) {
      const phrase = `${words[index]}${words[index + 1]}`;
      if ((FORBIDDEN_FIELD_PHRASES as readonly string[]).includes(phrase)) {
        forbidden.push(`${facts.name}.${path} (phrase "${phrase}")`);
      }
    }
  }

  return forbidden;
}

export function uniquenessContractViolations(
  allFacts: readonly TableFacts[],
): readonly string[] {
  const byName = new Map(allFacts.map((facts) => [facts.name, facts]));
  const problems: string[] = [];

  for (const contract of UNIQUENESS_CONTRACTS) {
    const keyLabel = `[${contract.key.join(", ")}]`;
    const indexName = uniquenessIndexName(contract.key);
    const facts = byName.get(contract.table);
    if (facts === undefined) {
      problems.push(
        `${contract.table}: table named by a uniqueness contract is absent`,
      );
      continue;
    }

    for (const field of contract.key) {
      if (!facts.fieldNames.includes(field)) {
        problems.push(`${contract.table}: key field "${field}" is absent`);
      }
    }

    const conditionalFields =
      contract.condition.kind === "whenPresent"
        ? contract.condition.fields
        : [];

    for (const field of conditionalFields) {
      if (!contract.key.includes(field)) {
        problems.push(
          `${contract.table}.${indexName}: contract ${keyLabel} is conditional on ` +
            `"${field}", which is not part of the key`,
        );
        continue;
      }
      if (!facts.optionalFieldNames.includes(field)) {
        problems.push(
          `${contract.table}.${indexName}: contract ${keyLabel} is marked "when present" ` +
            `for "${field}", but the schema declares it required, so the condition can never apply`,
        );
      }
    }

    for (const field of contract.key) {
      if (
        facts.optionalFieldNames.includes(field) &&
        !conditionalFields.includes(field)
      ) {
        problems.push(
          `${contract.table}.${indexName}: key field "${field}" is optional but the ` +
            `contract ${keyLabel} is unconditional; two absent values are not a collision, so ` +
            'declare it with whenPresent("' +
            field +
            '")',
        );
      }
    }

    const index = facts.indexes.find(
      (candidate) => candidate.name === indexName,
    );
    if (index === undefined) {
      problems.push(
        `${contract.table}: index "${indexName}" is absent, so the uniqueness ` +
          `check on ${keyLabel} would be unbounded`,
      );
      continue;
    }
    if (index.fields.join(",") !== contract.key.join(",")) {
      problems.push(
        `${contract.table}.${indexName}: indexes [${index.fields.join(", ")}] ` +
          `but the contract key is ${keyLabel}`,
      );
    }
  }

  return problems;
}

export function lookupContractViolations(
  allFacts: readonly TableFacts[],
  contracts: readonly LookupContract[] = BOUNDED_LOOKUP_CONTRACTS,
): readonly string[] {
  const byName = new Map(allFacts.map((facts) => [facts.name, facts]));
  const problems: string[] = [];

  for (const contract of contracts) {
    const keyLabel = `[${contract.key.join(", ")}]`;
    const facts = byName.get(contract.table);
    if (facts === undefined) {
      problems.push(
        `${contract.table}: table named by a bounded-lookup contract is absent`,
      );
      continue;
    }

    for (const field of contract.key) {
      if (!facts.fieldNames.includes(field)) {
        problems.push(
          `${contract.table}: bounded-lookup key field "${field}" is absent`,
        );
      }
    }

    const key = contract.key.join(",");
    const indexed = facts.indexes.some(
      (candidate) =>
        candidate.fields.slice(0, contract.key.length).join(",") === key,
    );
    if (!indexed) {
      problems.push(
        `${contract.table}: no index begins with ${keyLabel}, so reading it ` +
          "would scan the table",
      );
    }
  }

  return problems;
}

export function cardinalityContradictions(
  unique: readonly UniquenessContract[] = UNIQUENESS_CONTRACTS,
  lookups: readonly LookupContract[] = BOUNDED_LOOKUP_CONTRACTS,
): readonly string[] {
  const uniqueKeys = new Set(
    unique.map((contract) => `${contract.table}:${contract.key.join(",")}`),
  );
  return lookups
    .filter((contract) =>
      uniqueKeys.has(`${contract.table}:${contract.key.join(",")}`),
    )
    .map(
      (contract) =>
        `${contract.table}: [${contract.key.join(", ")}] is declared both unique and ` +
        'cardinality "many"; the two contracts contradict each other',
    );
}

export function unclassifiedTables(
  allFacts: readonly TableFacts[],
): readonly string[] {
  return allFacts
    .filter((facts) => facts.classification === "unclassified")
    .map((facts) => facts.name);
}

export function missingTables(
  allFacts: readonly TableFacts[],
): readonly string[] {
  const present = new Set(allFacts.map((facts) => facts.name));
  return [...GLOBAL_TABLES, ...TENANT_TABLES].filter(
    (name) => !present.has(name),
  );
}

export function schemaPolicyViolations(
  allFacts: readonly TableFacts[],
): readonly string[] {
  return [
    ...missingTables(allFacts).map(
      (name) =>
        `${name}: table expected by the policy is not defined in the schema`,
    ),
    ...unclassifiedTables(allFacts).map(
      (name) =>
        `${name}: table is neither in GLOBAL_TABLES nor TENANT_TABLES; classify it ` +
        "before it holds data",
    ),
    ...allFacts.flatMap((facts) => {
      switch (facts.classification) {
        case "tenant":
          return tenantTableViolations(facts);
        case "global":
          return globalTableViolations(facts);
        case "unclassified":
          return [];
      }
    }),
    ...allFacts.flatMap((facts) =>
      forbiddenFieldPaths(facts).map(
        (path) =>
          `${path}: field name suggests credential material (INV-0001-06)`,
      ),
    ),
    ...uniquenessContractViolations(allFacts),
    ...lookupContractViolations(allFacts),
    ...cardinalityContradictions(),
  ];
}

export function closedValueSet(validator: GenericValidator): readonly string[] {
  if (validator.kind !== "union") {
    throw new Error(
      `Validator is "${validator.kind}", not a closed union of literals`,
    );
  }
  return validator.members.map((member) => {
    if (member.kind !== "literal" || typeof member.value !== "string") {
      throw new Error(`Union member is "${member.kind}", not a string literal`);
    }
    return member.value;
  });
}
