"use client";

import {
  useConvexAuth,
  useMutation,
  useQuery_experimental,
} from "convex/react";
import { useCallback, useMemo } from "react";

import { api } from "../../../convex/_generated/api";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { clientRef } from "@/lib/convex/clientRef";

import type {
  AccessDataSource,
  AccessHistoryEntry,
  AccessMemberSummary,
  AccessMutationResult,
  AccessPendingApproval,
  AccessRefusal,
  AccessRoleSummary,
  EffectiveGrantsResult,
} from "./accessTypes";

const roles = api.authorization.roles;

export const accessRefs = Object.freeze({
  getMyEffectiveGrants: clientRef(roles.getMyEffectiveGrants),
  listRoles: clientRef(roles.listRoles),
  getRole: clientRef(roles.getRole),
  listMembers: clientRef(roles.listMembers),
  listPendingApprovals: clientRef(roles.listPendingApprovals),
  listAccessHistory: clientRef(roles.listAccessHistory),
  createRole: clientRef(roles.createRole),
  duplicateRole: clientRef(roles.duplicateRole),
  updateRoleCells: clientRef(roles.updateRoleCells),
  archiveRole: clientRef(roles.archiveRole),
  assignMemberRoles: clientRef(roles.assignMemberRoles),
  decideApproval: clientRef(roles.decideApproval),
});

/* Wire shapes ------------------------------------------------------------- */
// Every tenant function answers `{ ok, requestId, value | denial }`; the
// Access writes nest their own outcome inside `value`.

type Nullable<T> = { readonly [K in keyof T]: T[K] | null };

type Envelope<T> =
  | { readonly ok: true; readonly requestId: string; readonly value: T }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly denial: { readonly code: string; readonly reason?: string };
    };

type WriteOutcome =
  | {
      readonly ok: true;
      readonly status: "APPLIED" | "PENDING_APPROVAL";
      readonly roleId?: string;
      readonly approvalIds: readonly string[];
    }
  | { readonly ok: false; readonly code: string };

interface WireRole {
  readonly _id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: AccessRoleSummary["status"];
  readonly seeded: boolean;
  readonly memberCount: number;
  readonly permissionCodes: readonly string[];
  readonly pendingAddedCodes: readonly string[];
}

interface WireMembers {
  readonly members: readonly (Omit<
    AccessMemberSummary,
    "roles" | "warehouses"
  > & {
    readonly warehouses: readonly {
      readonly warehouseId: string;
      readonly code: string;
      readonly name: string;
    }[];
    readonly roleIds: readonly string[];
  })[];
  readonly roles: readonly {
    readonly _id: string;
    readonly name: string;
    readonly seeded: boolean;
  }[];
}

type WireApproval = Omit<
  AccessPendingApproval,
  "id" | "targetMembershipId" | "targetDisplayName"
> & {
  readonly _id: string;
  readonly targetMembershipId: string | null;
  readonly targetMemberName: string | null;
};

type WireHistoryEntry = Nullable<
  Pick<AccessHistoryEntry, "entityId" | "denialReason">
> &
  Omit<AccessHistoryEntry, "id" | "entityId" | "denialReason" | "changes"> & {
    readonly _id: string;
    readonly changes: readonly {
      readonly field: string;
      readonly from?: string;
      readonly to?: string;
    }[];
  };

/* Mapping ----------------------------------------------------------------- */

function valueOf<T>(state: {
  readonly status: string;
  readonly data?: unknown;
}): T | undefined {
  if (state.status !== "success") return undefined;
  const envelope = state.data as Envelope<T>;
  return envelope.ok ? envelope.value : undefined;
}

function refusalOf(state: {
  readonly status: string;
  readonly data?: unknown;
  readonly error?: unknown;
}): AccessRefusal | null {
  if (state.status === "error") return refusalFromError(state.error);
  if (state.status !== "success") return null;
  const envelope = state.data as Envelope<unknown>;
  return envelope.ok
    ? null
    : {
        reason: readDenialReason(envelope.denial),
        requestId: envelope.requestId,
      };
}

function refusalFromError(error: unknown): AccessRefusal {
  const candidate = error as
    | {
        readonly data?: { readonly code?: string; readonly requestId?: string };
        readonly message?: string;
      }
    | undefined;
  return {
    reason: candidate?.data?.code ?? candidate?.message ?? "UNKNOWN",
    requestId: candidate?.data?.requestId ?? "",
  };
}

function toRole(role: WireRole): AccessRoleSummary {
  return {
    id: role._id,
    key: role.key,
    name: role.name,
    ...(role.description === null ? {} : { description: role.description }),
    status: role.status,
    seeded: role.seeded,
    memberCount: role.memberCount,
    permissionCodes: role.permissionCodes,
    pendingApprovalCodes: role.pendingAddedCodes,
  };
}

function toMembers(wire: WireMembers): AccessMemberSummary[] {
  const roleById = new Map(wire.roles.map((role) => [role._id, role]));
  return wire.members.map(({ roleIds, warehouses, ...member }) => ({
    ...member,
    warehouses: warehouses.map(({ warehouseId, code, name }) => ({
      id: warehouseId,
      code,
      name,
    })),
    roles: roleIds.flatMap((roleId) => {
      const role = roleById.get(roleId);
      return role === undefined
        ? []
        : [{ id: role._id, name: role.name, seeded: role.seeded }];
    }),
  }));
}

function toApproval({
  _id,
  targetMembershipId,
  targetMemberName,
  ...approval
}: WireApproval): AccessPendingApproval {
  return {
    ...approval,
    id: _id,
    ...(targetMembershipId === null ? {} : { targetMembershipId }),
    ...(targetMemberName === null
      ? {}
      : { targetDisplayName: targetMemberName }),
  };
}

function toHistory(entry: WireHistoryEntry): AccessHistoryEntry {
  return {
    id: entry._id,
    occurredAt: entry.occurredAt,
    ...(entry.actorKind === undefined ? {} : { actorKind: entry.actorKind }),
    action: entry.action,
    entityTable: entry.entityTable,
    ...(entry.entityId === null ? {} : { entityId: entry.entityId }),
    outcome: entry.outcome,
    ...(entry.denialReason === null
      ? {}
      : { denialReason: entry.denialReason }),
    requestId: entry.requestId,
    changes: entry.changes,
  };
}

type WriteSuccess = Extract<WriteOutcome, { ok: true }>;

async function runWrite<T>(
  call: () => Promise<unknown>,
  toValue: (outcome: WriteSuccess) => T,
): Promise<AccessMutationResult<T>> {
  try {
    const envelope = (await call()) as Envelope<WriteOutcome>;
    if (!envelope.ok)
      return {
        ok: false,
        reason: readDenialReason(envelope.denial),
        requestId: envelope.requestId,
      };
    const outcome = envelope.value;
    if (!outcome.ok)
      return { ok: false, reason: outcome.code, requestId: envelope.requestId };
    return { ok: true, value: toValue(outcome) };
  } catch (error) {
    return { ok: false, ...refusalFromError(error) };
  }
}

const pendingOf = (outcome: WriteSuccess) => ({
  pendingApproval: outcome.status === "PENDING_APPROVAL",
  ...(outcome.approvalIds[0] === undefined
    ? {}
    : { pendingApprovalId: outcome.approvalIds[0] }),
});

/* Hook -------------------------------------------------------------------- */

/**
 * Default runtime Convex adapter for `AccessScreen`.
 * Pass `enabled={false}` when an injected `AccessDataSource` is supplied.
 */
export function useConvexAccessDataSource(enabled = true): AccessDataSource {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const args =
    enabled && !isLoading && isAuthenticated ? {} : ("skip" as const);

  const grantsState = useQuery_experimental({
    query: accessRefs.getMyEffectiveGrants,
    args,
  });
  const rolesState = useQuery_experimental({
    query: accessRefs.listRoles,
    args,
  });
  const membersState = useQuery_experimental({
    query: accessRefs.listMembers,
    args,
  });
  const approvalsState = useQuery_experimental({
    query: accessRefs.listPendingApprovals,
    args,
  });
  const historyState = useQuery_experimental({
    query: accessRefs.listAccessHistory,
    args,
  });

  const createRoleMut = useMutation(accessRefs.createRole);
  const duplicateRoleMut = useMutation(accessRefs.duplicateRole);
  const updateRoleCellsMut = useMutation(accessRefs.updateRoleCells);
  const archiveRoleMut = useMutation(accessRefs.archiveRole);
  const assignMemberRolesMut = useMutation(accessRefs.assignMemberRoles);
  const decideApprovalMut = useMutation(accessRefs.decideApproval);

  const createRole = useCallback<AccessDataSource["createRole"]>(
    (input) =>
      runWrite(
        () =>
          createRoleMut({
            ...input,
            permissionCodes: [...input.permissionCodes],
            requestId: crypto.randomUUID(),
          }),
        (outcome) => ({
          roleId: outcome.roleId ?? "",
          pendingApproval: outcome.status === "PENDING_APPROVAL",
        }),
      ),
    [createRoleMut],
  );

  const duplicateRole = useCallback<AccessDataSource["duplicateRole"]>(
    (input) =>
      runWrite(
        () => duplicateRoleMut({ ...input, requestId: crypto.randomUUID() }),
        (outcome) => ({ roleId: outcome.roleId ?? "" }),
      ),
    [duplicateRoleMut],
  );

  const updateRoleCells = useCallback<AccessDataSource["updateRoleCells"]>(
    (input) =>
      runWrite(
        () =>
          updateRoleCellsMut({
            ...input,
            permissionCodes: [...input.permissionCodes],
            requestId: crypto.randomUUID(),
          }),
        (outcome) => ({ roleId: input.roleId, ...pendingOf(outcome) }),
      ),
    [updateRoleCellsMut],
  );

  const archiveRole = useCallback<AccessDataSource["archiveRole"]>(
    (input) =>
      runWrite(
        () => archiveRoleMut({ ...input, requestId: crypto.randomUUID() }),
        () => ({ roleId: input.roleId }),
      ),
    [archiveRoleMut],
  );

  const assignMemberRoles = useCallback<AccessDataSource["assignMemberRoles"]>(
    (input) =>
      runWrite(
        () =>
          assignMemberRolesMut({
            ...input,
            roleIds: [...input.roleIds],
            requestId: crypto.randomUUID(),
          }),
        (outcome) => ({
          membershipId: input.membershipId,
          pendingApproval: outcome.status === "PENDING_APPROVAL",
        }),
      ),
    [assignMemberRolesMut],
  );

  const decideApproval = useCallback<AccessDataSource["decideApproval"]>(
    (input) =>
      runWrite(
        () =>
          decideApprovalMut({
            approvalId: input.approvalId,
            decision: input.decision === "APPROVED" ? "APPROVE" : "REJECT",
            requestId: crypto.randomUUID(),
          }),
        () => ({ approvalId: input.approvalId, status: input.decision }),
      ),
    [decideApprovalMut],
  );

  return useMemo<AccessDataSource>(() => {
    const roleList = valueOf<{ readonly roles: readonly WireRole[] }>(
      rolesState,
    );
    const memberList = valueOf<WireMembers>(membersState);
    const approvalList = valueOf<{
      readonly approvals: readonly WireApproval[];
    }>(approvalsState);
    const historyList = valueOf<{
      readonly events: readonly WireHistoryEntry[];
    }>(historyState);

    return {
      effectiveGrants: valueOf<EffectiveGrantsResult>(grantsState),
      roles: roleList?.roles.map(toRole),
      members: memberList && toMembers(memberList),
      pendingApprovals: approvalList?.approvals.map(toApproval),
      history: historyList?.events.map(toHistory),
      loading:
        enabled &&
        (isLoading ||
          (isAuthenticated &&
            (grantsState.status === "pending" ||
              rolesState.status === "pending"))),
      denied: refusalOf(rolesState) ?? refusalOf(grantsState),
      createRole,
      duplicateRole,
      updateRoleCells,
      archiveRole,
      assignMemberRoles,
      decideApproval,
    };
  }, [
    approvalsState,
    archiveRole,
    assignMemberRoles,
    createRole,
    decideApproval,
    duplicateRole,
    enabled,
    grantsState,
    historyState,
    isAuthenticated,
    isLoading,
    membersState,
    rolesState,
    updateRoleCells,
  ]);
}
