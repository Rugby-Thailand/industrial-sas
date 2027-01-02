/**
 * Uniqueness contracts: the tenant (and global) keys that must hold at most
 * one row, each backed by an index of the same fields
 * (`uniquenessContractViolations` in `./schemaPolicy` checks the schema;
 * `convex/operations/duplicateAudit.ts` checks stored rows). Add a contract
 * here with each new single-row-per-key table.
 */

type UniquenessCondition =
  | { readonly kind: "always" }
  | { readonly kind: "whenPresent"; readonly fields: readonly string[] }
  | { readonly kind: "nonEmpty"; readonly field: string }
  | { readonly kind: "activePlacement" }
  | { readonly kind: "activeBinding" };

export const ALWAYS: UniquenessCondition = Object.freeze({
  kind: "always",
} as const);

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
  {
    table: "finishedGoodsJobScanAiRaw",
    key: ["orgId", "jobScanId"],
    condition: ALWAYS,
  },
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
  { table: "hrRequests", key: ["orgId", "number"], condition: ALWAYS },
  {
    table: "hrRequestRevisions",
    key: ["orgId", "requestId", "revision"],
    condition: ALWAYS,
  },
  {
    table: "hrApprovalFlows",
    key: ["orgId", "kind", "departmentKey"],
    condition: ALWAYS,
  },
  { table: "hrDocumentFormats", key: ["orgId", "docType"], condition: ALWAYS },
  {
    table: "hrDocumentSequences",
    key: ["orgId", "docType", "series"],
    condition: ALWAYS,
  },
  {
    table: "hrPayrollSettings",
    key: ["orgId"],
    condition: ALWAYS,
  },
  {
    table: "hrSalaries",
    key: ["orgId", "employeeId", "effectiveDate"],
    condition: ALWAYS,
  },
  {
    table: "hrPayrollProfiles",
    key: ["orgId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrProvidentMembers",
    key: ["orgId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrPayItems",
    key: ["orgId", "code"],
    condition: ALWAYS,
  },
  {
    table: "hrPayItemEmployees",
    key: ["orgId", "itemId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrPayrollRows",
    key: ["orgId", "runId", "employeeCode"],
    condition: ALWAYS,
  },
  {
    table: "hrPayrollRows",
    key: ["orgId", "runId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrPayBatchLines",
    key: ["orgId", "batchId", "employeeId"],
    condition: ALWAYS,
  },
  {
    table: "hrPayAdjustments",
    key: ["orgId", "sourceTable", "sourceId", "part"],
    condition: ALWAYS,
  },
  {
    table: "hrExpenseCategories",
    key: ["orgId", "nameKey"],
    condition: ALWAYS,
  },
  { table: "hrAdvanceSettings", key: ["orgId"], condition: ALWAYS },
  { table: "hrClaimPayments", key: ["orgId", "requestId"], condition: ALWAYS },
  { table: "hrRequestSettings", key: ["orgId", "key"], condition: ALWAYS },
  {
    table: "hrRequestEventSwitches",
    key: ["orgId", "event"],
    condition: ALWAYS,
  },
  {
    table: "hrNotificationOutbox",
    key: ["orgId", "channelId", "eventKey"],
    condition: ALWAYS,
  },
  { table: "hrPeoplePolicies", key: ["orgId"], condition: ALWAYS },
  {
    table: "hrLeaveSettlements",
    key: ["orgId", "employeeId", "lastWorkingDate"],
    condition: ALWAYS,
  },
  { table: "hrWarningLetters", key: ["orgId", "number"], condition: ALWAYS },
  { table: "hrPolicyDrafts", key: ["orgId", "capability"], condition: ALWAYS },
  {
    table: "hrPolicyVersions",
    key: ["orgId", "capability", "effectiveDate"],
    condition: ALWAYS,
  },
  { table: "hrLeaveStarts", key: ["orgId", "employeeId"], condition: ALWAYS },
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
    table: "hrShiftPatterns",
    key: ["orgId", "warehouseId", "nameKey"],
    condition: ALWAYS,
  },
  {
    table: "hrWorkRuleVersions",
    key: ["orgId", "effectiveFrom"],
    condition: ALWAYS,
  },
  {
    table: "hrClockSettings",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "hrClockPlaces",
    key: ["orgId", "warehouseId", "nameKey"],
    condition: ALWAYS,
  },
  {
    table: "hrClockDevices",
    key: ["orgId", "serial"],
    condition: ALWAYS,
  },
  {
    table: "hrDeviceEnrollments",
    key: ["orgId", "deviceId", "deviceUserCode"],
    condition: ALWAYS,
  },
  {
    table: "hrDevicePunches",
    key: ["orgId", "deviceId", "deviceUserCode", "occurredAt"],
    condition: ALWAYS,
  },
  {
    table: "hrHolidayCalendars",
    key: ["orgId", "year", "nameKey"],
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
    table: "procurementSequences",
    key: ["orgId", "kind"],
    condition: ALWAYS,
  },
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
    table: "storageZoneMonthlyOccupancy",
    key: ["orgId", "zoneId", "month"],
    condition: ALWAYS,
  },
  {
    table: "dashboardSettings",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "dashboardLayouts",
    key: ["orgId", "userId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "dashboardDefaultLayouts",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "finishedGoodsProducts",
    key: ["orgId", "warehouseId", "sku"],
    condition: { kind: "nonEmpty", field: "sku" },
  },
  // One customer uses a part number once in a warehouse.
  {
    table: "finishedGoodsProducts",
    key: ["orgId", "warehouseId", "customerId", "customerPartKey"],
    condition: whenPresent("customerId", "customerPartKey"),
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
  { table: "stockDriverRoutes", key: ["codeHash"], condition: ALWAYS },
  { table: "staffLineRoutes", key: ["webhookKey"], condition: ALWAYS },
  { table: "staffLineRoutes", key: ["botUserId"], condition: ALWAYS },
  { table: "staffLineRoutes", key: ["ownerOrganizationId"], condition: ALWAYS },
  { table: "staffLineConnections", key: ["orgId"], condition: ALWAYS },
  {
    table: "staffLineFences",
    key: ["orgId", "membershipId"],
    condition: ALWAYS,
  },
  {
    table: "staffLineEvents",
    key: ["orgId", "connectionId", "eventId"],
    condition: ALWAYS,
  },
  {
    table: "staffLineLinkAttempts",
    key: ["orgId", "refHash"],
    condition: ALWAYS,
  },
  {
    table: "staffLineLinkAttempts",
    key: ["orgId", "nonceHash"],
    condition: whenPresent("nonceHash"),
  },
  {
    table: "staffLineLinkAttempts",
    key: ["orgId", "connectionId", "lineUserId", "seq"],
    condition: ALWAYS,
  },
  {
    table: "staffLineBindings",
    key: ["orgId", "lineUserId", "state"],
    condition: { kind: "activeBinding" },
  },
  {
    table: "staffLineBindings",
    key: ["orgId", "membershipId", "state"],
    condition: { kind: "activeBinding" },
  },
  {
    table: "staffLineBindings",
    key: ["orgId", "userId", "state"],
    condition: { kind: "activeBinding" },
  },
  {
    table: "staffLineReachability",
    key: ["orgId", "connectionId", "lineUserId"],
    condition: ALWAYS,
  },
  {
    table: "staffLineMenus",
    key: ["orgId", "connectionId", "key"],
    condition: ALWAYS,
  },
  {
    table: "staffLineMenuState",
    key: ["orgId", "connectionId"],
    condition: ALWAYS,
  },
  {
    table: "staffLineReplyCounts",
    key: ["orgId", "connectionId", "month"],
    condition: ALWAYS,
  },
  {
    table: "chatConfirmTokens",
    key: ["orgId", "cardHash"],
    condition: whenPresent("cardHash"),
  },
  {
    table: "chatAgents",
    key: ["orgId", "key"],
    condition: ALWAYS,
  },
  {
    table: "chatAgentSpend",
    key: ["orgId", "agent", "month"],
    condition: ALWAYS,
  },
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
  { table: "customerLineFileRoutes", key: ["codeHash"], condition: ALWAYS },
  {
    table: "customerLineChats",
    key: ["orgId", "connectionId", "lineId"],
    condition: ALWAYS,
  },
  {
    table: "customerLinePeople",
    key: ["orgId", "chatId", "lineUserId"],
    condition: ALWAYS,
  },
  {
    table: "customerLineMessages",
    key: ["orgId", "connectionId", "lineMessageId"],
    condition: whenPresent("lineMessageId"),
  },
  {
    table: "customerLineMessages",
    key: ["orgId", "chatId", "clientId"],
    condition: whenPresent("clientId"),
  },
  {
    table: "customerLineMessages",
    key: ["orgId", "sourceId", "versionNo", "chatId"],
    condition: whenPresent("sourceId", "versionNo"),
  },
  {
    table: "customerLineEvents",
    key: ["orgId", "connectionId", "eventId"],
    condition: ALWAYS,
  },
  { table: "warehouses", key: ["orgId", "code"], condition: ALWAYS },
  { table: "customers", key: ["orgId", "code"], condition: ALWAYS },
  {
    table: "customers",
    key: ["orgId", "companyId", "signColour"],
    condition: whenPresent("companyId", "signColour"),
  },
  {
    table: "customerTags",
    key: ["orgId", "normalizedName"],
    condition: ALWAYS,
  },
  { table: "customerCompanies", key: ["orgId", "code"], condition: ALWAYS },
  {
    table: "customerAliases",
    key: ["orgId", "customerId", "normalizedAlias"],
    condition: ALWAYS,
  },
  {
    table: "customerRequirements",
    key: ["orgId", "customerId"],
    condition: ALWAYS,
  },
  {
    table: "customerContainers",
    key: ["orgId", "customerId", "owner", "normalizedName"],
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
  {
    table: "roleChatLevels",
    key: ["orgId", "roleId", "topic"],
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
  {
    table: "stockCounters",
    key: ["orgId", "warehouseId", "kind"],
    condition: ALWAYS,
  },
  {
    table: "stockSettings",
    key: ["orgId", "warehouseId"],
    condition: ALWAYS,
  },
  {
    table: "stockPlaceSettings",
    key: ["orgId", "locationId"],
    condition: ALWAYS,
  },
  {
    table: "stockProducts",
    key: ["orgId", "productId"],
    condition: ALWAYS,
  },
  {
    table: "stockMinimums",
    key: ["orgId", "buildingId", "productId"],
    condition: ALWAYS,
  },
  {
    table: "stockLots",
    key: ["orgId", "warehouseId", "codeKey"],
    condition: ALWAYS,
  },
  {
    table: "stockShipments",
    key: ["orgId", "warehouseId", "number"],
    condition: ALWAYS,
  },
  {
    table: "stockDayChecks",
    key: ["orgId", "buildingId", "day"],
    condition: ALWAYS,
  },
  // A cancelled job has no key: its number may be used again.
  {
    table: "stockPackJobs",
    key: ["orgId", "warehouseId", "numberKey"],
    condition: whenPresent("numberKey"),
  },
  {
    table: "stockJobImportChanges",
    key: ["orgId", "importId", "jobId"],
    condition: ALWAYS,
  },
  // "Pallet 3" of a job is given once, also when that pallet is undone.
  {
    table: "stockPalletLines",
    key: ["orgId", "jobId", "no"],
    condition: ALWAYS,
  },
  {
    table: "stockDailyFlow",
    key: ["orgId", "buildingId", "productId", "day", "kind", "reason"],
    condition: ALWAYS,
  },
  {
    table: "stockSummarySubscriptions",
    key: ["orgId", "buildingId", "userId"],
    condition: ALWAYS,
  },
  {
    table: "storageLayoutDrawings",
    key: ["orgId", "buildingId"],
    condition: ALWAYS,
  },
  {
    table: "storageMeasurements",
    key: ["orgId", "buildingId", "measureId"],
    condition: ALWAYS,
  },
  { table: "salesQuotations", key: ["orgId", "number"], condition: ALWAYS },
  {
    table: "salesQuotationVersions",
    key: ["orgId", "quotationId", "no"],
    condition: ALWAYS,
  },
  { table: "salesLineCosts", key: ["orgId", "lineId"], condition: ALWAYS },
  { table: "salesCostNotes", key: ["orgId", "versionId"], condition: ALWAYS },
  {
    table: "salesQuotationProfits",
    key: ["orgId", "versionId"],
    condition: ALWAYS,
  },
  {
    table: "salesQuotationFiles",
    key: ["orgId", "documentId"],
    condition: ALWAYS,
  },
  {
    table: "salesQuotationLinks",
    key: ["orgId", "quotationId", "no"],
    condition: ALWAYS,
  },
  { table: "salesLinkRoutes", key: ["codeHash"], condition: ALWAYS },
  { table: "salesLinkCallers", key: ["callerHash"], condition: ALWAYS },
  { table: "salesSettings", key: ["orgId"], condition: ALWAYS },
  { table: "salesOrders", key: ["orgId", "number"], condition: ALWAYS },
  {
    table: "salesOrderVersions",
    key: ["orgId", "orderId", "no"],
    condition: ALWAYS,
  },
  { table: "salesOrderSums", key: ["orgId", "versionId"], condition: ALWAYS },
  {
    table: "salesOrderQuestions",
    key: ["orgId", "orderId", "key"],
    condition: ALWAYS,
  },
  { table: "salesOrderJobs", key: ["orgId", "jobId"], condition: ALWAYS },
  {
    table: "salesOrderShipments",
    key: ["orgId", "shipmentId"],
    condition: ALWAYS,
  },
  {
    table: "salesOrderSends",
    key: ["orgId", "orderId", "no"],
    condition: ALWAYS,
  },
  {
    table: "salesOrderKept",
    key: ["orgId", "orderId", "line"],
    condition: ALWAYS,
  },
  { table: "salesOrderFiles", key: ["orgId", "documentId"], condition: ALWAYS },
  {
    table: "salesCreditLimits",
    key: ["orgId", "customerId", "no"],
    condition: ALWAYS,
  },
] as const;
