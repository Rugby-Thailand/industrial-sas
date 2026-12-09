"use client";

import {
  useConvexAuth,
  useMutation,
  useQuery_experimental,
} from "convex/react";
import {
  anyApi,
  type DefaultFunctionArgs,
  type FunctionReference,
} from "convex/server";
import { useCallback, useMemo } from "react";

import type {
  AccessDataSource,
  AccessHistoryEntry,
  AccessMemberSummary,
  AccessMutationResult,
  AccessPendingApproval,
  AccessRefusal,
  AccessRoleSummary,
  ArchiveRoleInput,
  AssignMemberRolesInput,
  CreateRoleInput,
  DecideApprovalInput,
  DuplicateRoleInput,
  EffectiveGrantsResult,
  UpdateRoleCellsInput,
} from "./accessTypes";

type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason?: string;
      readonly code?: string;
      readonly requestId?: string;
    };

/**
 * Isolated runtime resolver for the Wave 2 `convex/authorization/roles.ts`
 * contract. Keeps `src/lib` untouched while backend codegen lands in parallel.
 */
interface AccessFunctionMap {
  readonly getMyEffectiveGrants: FunctionReference<
    "query",
    "public",
    Record<string, never>,
    Outcome<EffectiveGrantsResult>
  >;
  readonly listRoles: FunctionReference<
    "query",
    "public",
    Record<string, never>,
    Outcome<readonly AccessRoleSummary[]>
  >;
  readonly getRole: FunctionReference<
    "query",
    "public",
    { readonly roleId: string },
    Outcome<AccessRoleSummary>
  >;
  readonly listMembers: FunctionReference<
    "query",
    "public",
    Record<string, never>,
    Outcome<readonly AccessMemberSummary[]>
  >;
  readonly listPendingApprovals: FunctionReference<
    "query",
    "public",
    Record<string, never>,
    Outcome<readonly AccessPendingApproval[]>
  >;
  readonly listAccessHistory: FunctionReference<
    "query",
    "public",
    Record<string, never>,
    Outcome<readonly AccessHistoryEntry[]>
  >;
  readonly createRole: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{ readonly roleId: string; readonly pendingApproval?: boolean }>
  >;
  readonly duplicateRole: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{ readonly roleId: string }>
  >;
  readonly updateRoleCells: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{
      readonly roleId: string;
      readonly pendingApproval?: boolean;
      readonly pendingApprovalId?: string;
    }>
  >;
  readonly archiveRole: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{ readonly roleId: string }>
  >;
  readonly assignMemberRoles: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{
      readonly membershipId: string;
      readonly pendingApproval?: boolean;
    }>
  >;
  readonly decideApproval: FunctionReference<
    "mutation",
    "public",
    DefaultFunctionArgs,
    Outcome<{
      readonly approvalId: string;
      readonly status: "APPROVED" | "REJECTED";
    }>
  >;
}

const rolesApi = (
  anyApi as unknown as {
    readonly authorization: { readonly roles: AccessFunctionMap };
  }
).authorization.roles;

export const accessRefs = Object.freeze({
  getMyEffectiveGrants: rolesApi.getMyEffectiveGrants,
  listRoles: rolesApi.listRoles,
  getRole: rolesApi.getRole,
  listMembers: rolesApi.listMembers,
  listPendingApprovals: rolesApi.listPendingApprovals,
  listAccessHistory: rolesApi.listAccessHistory,
  createRole: rolesApi.createRole,
  duplicateRole: rolesApi.duplicateRole,
  updateRoleCells: rolesApi.updateRoleCells,
  archiveRole: rolesApi.archiveRole,
  assignMemberRoles: rolesApi.assignMemberRoles,
  decideApproval: rolesApi.decideApproval,
});

function toRefusal(outcome: {
  readonly reason?: string;
  readonly code?: string;
  readonly requestId?: string;
}): AccessRefusal {
  return {
    reason: outcome.reason ?? outcome.code ?? "NO_PERMISSION",
    requestId: outcome.requestId ?? "",
  };
}

function normalizeMutationResult<T>(
  outcome: Outcome<T>,
): AccessMutationResult<T> {
  if (outcome.ok) return { ok: true, value: outcome.value };
  return { ok: false, ...toRefusal(outcome) };
}

function normalizeMutationError<T>(error: unknown): AccessMutationResult<T> {
  const candidate = error as
    | {
        readonly data?: {
          readonly reason?: string;
          readonly code?: string;
          readonly requestId?: string;
        };
        readonly message?: string;
      }
    | undefined;
  return {
    ok: false,
    reason:
      candidate?.data?.reason ??
      candidate?.data?.code ??
      candidate?.message ??
      "UNKNOWN",
    requestId: candidate?.data?.requestId ?? "",
  };
}

/**
 * Default runtime Convex adapter for `AccessScreen`.
 * Pass `enabled={false}` when an injected `AccessDataSource` is supplied.
 */
export function useConvexAccessDataSource(enabled = true): AccessDataSource {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const canQuery = enabled && !isLoading && isAuthenticated;
  const args = canQuery ? {} : ("skip" as const);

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

  const createRole = useCallback(
    async (
      input: CreateRoleInput,
    ): Promise<
      AccessMutationResult<{
        readonly roleId: string;
        readonly pendingApproval?: boolean;
      }>
    > => {
      try {
        return normalizeMutationResult(
          await createRoleMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [createRoleMut],
  );

  const duplicateRole = useCallback(
    async (
      input: DuplicateRoleInput,
    ): Promise<AccessMutationResult<{ readonly roleId: string }>> => {
      try {
        return normalizeMutationResult(
          await duplicateRoleMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [duplicateRoleMut],
  );

  const updateRoleCells = useCallback(
    async (
      input: UpdateRoleCellsInput,
    ): Promise<
      AccessMutationResult<{
        readonly roleId: string;
        readonly pendingApproval?: boolean;
        readonly pendingApprovalId?: string;
      }>
    > => {
      try {
        return normalizeMutationResult(
          await updateRoleCellsMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [updateRoleCellsMut],
  );

  const archiveRole = useCallback(
    async (
      input: ArchiveRoleInput,
    ): Promise<AccessMutationResult<{ readonly roleId: string }>> => {
      try {
        return normalizeMutationResult(
          await archiveRoleMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [archiveRoleMut],
  );

  const assignMemberRoles = useCallback(
    async (
      input: AssignMemberRolesInput,
    ): Promise<
      AccessMutationResult<{
        readonly membershipId: string;
        readonly pendingApproval?: boolean;
      }>
    > => {
      try {
        return normalizeMutationResult(
          await assignMemberRolesMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [assignMemberRolesMut],
  );

  const decideApproval = useCallback(
    async (
      input: DecideApprovalInput,
    ): Promise<
      AccessMutationResult<{
        readonly approvalId: string;
        readonly status: "APPROVED" | "REJECTED";
      }>
    > => {
      try {
        return normalizeMutationResult(
          await decideApprovalMut(input as unknown as DefaultFunctionArgs),
        );
      } catch (error) {
        return normalizeMutationError(error);
      }
    },
    [decideApprovalMut],
  );

  return useMemo<AccessDataSource>(() => {
    const effectiveGrants =
      grantsState.status === "success" && grantsState.data.ok
        ? grantsState.data.value
        : undefined;
    const roles =
      rolesState.status === "success" && rolesState.data.ok
        ? rolesState.data.value
        : undefined;
    const members =
      membersState.status === "success" && membersState.data.ok
        ? membersState.data.value
        : undefined;
    const pendingApprovals =
      approvalsState.status === "success" && approvalsState.data.ok
        ? approvalsState.data.value
        : undefined;
    const history =
      historyState.status === "success" && historyState.data.ok
        ? historyState.data.value
        : undefined;

    const deniedOutcome =
      rolesState.status === "success" && !rolesState.data.ok
        ? toRefusal(rolesState.data)
        : grantsState.status === "success" && !grantsState.data.ok
          ? toRefusal(grantsState.data)
          : null;

    const loading =
      enabled &&
      (isLoading ||
        (isAuthenticated &&
          (grantsState.status === "pending" ||
            rolesState.status === "pending")));

    return {
      effectiveGrants,
      roles,
      members,
      pendingApprovals,
      history,
      loading,
      denied: deniedOutcome,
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
