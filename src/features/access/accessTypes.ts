import type { PermissionMode } from "@/lib/authorization/effectiveGrants";

export type AccessTabKey = "roles" | "members" | "approvals" | "history";

export interface EffectiveGrantsResult {
  readonly permissionMode: PermissionMode;
  readonly grantedCodes: readonly string[];
  readonly switchedOffKeys: readonly string[];
  readonly singleAdminOrg: boolean;
  readonly currentUserId?: string;
  readonly currentMembershipId?: string;
}

export interface AccessRoleSummary {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description?: string;
  readonly status: "ACTIVE" | "ARCHIVED";
  readonly seeded: boolean;
  readonly memberCount: number;
  readonly permissionCodes: readonly string[];
  readonly pendingApprovalCodes?: readonly string[];
}

export interface AccessWarehouseRef {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export interface AccessMemberRoleRef {
  readonly id: string;
  readonly name: string;
  readonly seeded: boolean;
}

export interface AccessMemberSummary {
  readonly membershipId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly status: "ACTIVE" | "SUSPENDED" | "REVOKED";
  readonly scopeMode: "ORG_WIDE" | "WAREHOUSE_SCOPED";
  readonly warehouses: readonly AccessWarehouseRef[];
  readonly roles: readonly AccessMemberRoleRef[];
  readonly pendingRoleIds?: readonly string[];
  readonly isSelf?: boolean;
}

export interface AccessPendingApproval {
  readonly id: string;
  readonly kind: "ROLE_EDIT" | "ROLE_ASSIGNMENT";
  readonly roleId: string;
  readonly roleName: string;
  readonly targetMembershipId?: string;
  readonly targetDisplayName?: string;
  readonly requestedByUserId: string;
  readonly requestedByName: string;
  readonly requestedAt: number;
  readonly expiresAt: number;
  readonly status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  readonly addedCodes: readonly string[];
  readonly canApprove: boolean;
}

export interface AccessAuditChange {
  readonly field: string;
  readonly from?: string;
  readonly to?: string;
}

export interface AccessHistoryEntry {
  readonly id: string;
  readonly occurredAt: number;
  readonly actorName?: string;
  readonly actorKind?: string;
  readonly action: string;
  readonly entityTable: string;
  readonly entityId?: string;
  readonly outcome: "ALLOWED" | "DENIED";
  readonly denialReason?: string;
  readonly requestId: string;
  readonly changes?: readonly AccessAuditChange[];
}

export interface AccessRefusal {
  readonly reason: string;
  readonly requestId: string;
  readonly actionLabel?: string;
  readonly featureLabel?: string;
}

export type AccessMutationResult<T> =
  | { readonly ok: true; readonly value: T }
  | ({ readonly ok: false } & AccessRefusal);

export interface CreateRoleInput {
  readonly name: string;
  readonly description?: string;
  readonly permissionCodes: readonly string[];
  readonly confirmSingleAdmin?: boolean;
}

export interface DuplicateRoleInput {
  readonly sourceRoleId: string;
  readonly name: string;
  readonly description?: string;
}

export interface UpdateRoleCellsInput {
  readonly roleId: string;
  readonly name?: string;
  readonly description?: string;
  readonly permissionCodes: readonly string[];
  readonly confirmSingleAdmin?: boolean;
}

export interface ArchiveRoleInput {
  readonly roleId: string;
}

export interface AssignMemberRolesInput {
  readonly membershipId: string;
  readonly roleIds: readonly string[];
  readonly confirmSingleAdmin?: boolean;
}

export interface DecideApprovalInput {
  readonly approvalId: string;
  readonly decision: "APPROVED" | "REJECTED";
}

export interface AccessDataSource {
  readonly effectiveGrants: EffectiveGrantsResult | undefined;
  readonly roles: readonly AccessRoleSummary[] | undefined;
  readonly members: readonly AccessMemberSummary[] | undefined;
  readonly pendingApprovals: readonly AccessPendingApproval[] | undefined;
  readonly history: readonly AccessHistoryEntry[] | undefined;
  readonly loading?: boolean;
  readonly denied?: AccessRefusal | null;
  readonly timezone?: string;
  readonly createRole: (args: CreateRoleInput) => Promise<
    AccessMutationResult<{
      readonly roleId: string;
      readonly pendingApproval?: boolean;
    }>
  >;
  readonly duplicateRole: (
    args: DuplicateRoleInput,
  ) => Promise<AccessMutationResult<{ readonly roleId: string }>>;
  readonly updateRoleCells: (args: UpdateRoleCellsInput) => Promise<
    AccessMutationResult<{
      readonly roleId: string;
      readonly pendingApproval?: boolean;
      readonly pendingApprovalId?: string;
    }>
  >;
  readonly archiveRole: (
    args: ArchiveRoleInput,
  ) => Promise<AccessMutationResult<{ readonly roleId: string }>>;
  readonly assignMemberRoles: (args: AssignMemberRolesInput) => Promise<
    AccessMutationResult<{
      readonly membershipId: string;
      readonly pendingApproval?: boolean;
    }>
  >;
  readonly decideApproval: (args: DecideApprovalInput) => Promise<
    AccessMutationResult<{
      readonly approvalId: string;
      readonly status: "APPROVED" | "REJECTED";
    }>
  >;
}
