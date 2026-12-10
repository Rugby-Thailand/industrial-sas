import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const states = new Map<unknown, unknown>();
const mutate = vi.fn();

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery_experimental: ({ query }: { query: unknown }) =>
    states.get(query) ?? { status: "pending" },
  useMutation: getTestMutation,
}));

const { accessRefs, useConvexAccessDataSource } = await import("./accessApi");

const ok = (value: unknown) => ({
  status: "success",
  data: { ok: true, requestId: "req-q", value },
});

describe("useConvexAccessDataSource", () => {
  beforeEach(() => {
    states.clear();
    mutate.mockReset();
    for (const reference of [
      accessRefs.archiveRole,
      accessRefs.decideApproval,
      accessRefs.updateRoleCells,
      accessRefs.assignMemberRoles,
    ])
      registerTestMutation(reference, mutate);
  });

  it("maps the backend read shapes onto the screen types", () => {
    states.set(
      accessRefs.listRoles,
      ok({
        roles: [
          {
            _id: "r1",
            key: "ORG_ADMIN",
            name: "Admin",
            description: null,
            status: "ACTIVE",
            seeded: true,
            memberCount: 1,
            permissionCodes: ["access.roles.read"],
            pendingAddedCodes: ["hr.holiday.delete"],
          },
        ],
      }),
    );
    states.set(
      accessRefs.listMembers,
      ok({
        members: [
          {
            membershipId: "m1",
            userId: "u1",
            displayName: "Ann",
            status: "ACTIVE",
            isSelf: true,
            scopeMode: "WAREHOUSE_SCOPED",
            warehouses: [{ warehouseId: "w1", code: "BN", name: "Bang Na" }],
            roleIds: ["r1", "archived"],
            pendingRoleIds: [],
          },
        ],
        roles: [{ _id: "r1", name: "Admin", seeded: true }],
      }),
    );
    states.set(
      accessRefs.listPendingApprovals,
      ok({
        approvals: [
          {
            _id: "a1",
            kind: "ROLE_EDIT",
            roleId: "r1",
            roleName: "Admin",
            targetMembershipId: null,
            targetMemberName: null,
            requestedByUserId: "u2",
            requestedByName: "Bo",
            requestedAt: 1,
            expiresAt: 2,
            status: "PENDING",
            addedCodes: ["hr.holiday.delete"],
            canApprove: true,
          },
        ],
      }),
    );
    states.set(
      accessRefs.listAccessHistory,
      ok({
        events: [
          {
            _id: "e1",
            occurredAt: 3,
            actorUserId: "u1",
            actorKind: "USER",
            action: "access.role.update",
            permissionCode: null,
            entityTable: "roles",
            entityId: "r1",
            outcome: "ALLOWED",
            denialReason: null,
            requestId: "req-1",
            changes: [{ field: "name", from: "A", to: "B" }],
            severity: null,
            approvalBypassReason: null,
          },
        ],
      }),
    );

    const { result } = renderHook(() => useConvexAccessDataSource());

    expect(result.current.roles).toEqual([
      expect.objectContaining({
        id: "r1",
        pendingApprovalCodes: ["hr.holiday.delete"],
      }),
    ]);
    expect(result.current.roles?.[0]).not.toHaveProperty("description");
    expect(result.current.members?.[0]).toMatchObject({
      isSelf: true,
      warehouses: [{ id: "w1", code: "BN", name: "Bang Na" }],
      roles: [{ id: "r1", name: "Admin", seeded: true }],
    });
    expect(result.current.pendingApprovals?.[0]).toMatchObject({ id: "a1" });
    expect(result.current.pendingApprovals?.[0]).not.toHaveProperty(
      "targetMembershipId",
    );
    expect(result.current.history?.[0]).toMatchObject({
      id: "e1",
      requestId: "req-1",
      entityId: "r1",
    });
    expect(result.current.history?.[0]).not.toHaveProperty("denialReason");
  });

  it("reports a denied read as a refusal with the server's reason", () => {
    states.set(accessRefs.listRoles, {
      status: "success",
      data: {
        ok: false,
        requestId: "req-9",
        denial: { code: "AUTHORIZATION_DENIED", reason: "NO_PERMISSION" },
      },
    });
    const { result } = renderHook(() => useConvexAccessDataSource());
    expect(result.current.denied).toEqual({
      reason: "NO_PERMISSION",
      requestId: "req-9",
    });
  });

  it("reports a denied write's reason, else the generic code", async () => {
    const { result } = renderHook(() => useConvexAccessDataSource());
    const archive = () =>
      act(async () => await result.current.archiveRole({ roleId: "r1" }));
    const denial = {
      kind: "AUTHORIZATION_DENIED",
      code: "AUTHORIZATION_DENIED",
    };

    mutate.mockResolvedValueOnce({
      ok: false,
      requestId: "req-d1",
      denial: { ...denial, reason: "FEATURE_SWITCH_OFF" },
    });
    expect(await archive()).toEqual({
      ok: false,
      reason: "FEATURE_SWITCH_OFF",
      requestId: "req-d1",
    });

    mutate.mockResolvedValueOnce({ ok: false, requestId: "req-d2", denial });
    expect(await archive()).toEqual({
      ok: false,
      reason: "AUTHORIZATION_DENIED",
      requestId: "req-d2",
    });
  });

  it("sends a request ID and the backend decision, and unwraps nested write outcomes", async () => {
    const { result } = renderHook(() => useConvexAccessDataSource());

    mutate.mockResolvedValueOnce({
      ok: true,
      requestId: "req-w",
      value: { ok: true, replayed: false, status: "APPLIED", approvalIds: [] },
    });
    let decided: unknown;
    await act(async () => {
      decided = await result.current.decideApproval({
        approvalId: "a1",
        decision: "REJECTED",
      });
    });
    expect(mutate).toHaveBeenLastCalledWith({
      approvalId: "a1",
      decision: "REJECT",
      requestId: expect.any(String),
    });
    expect(decided).toEqual({
      ok: true,
      value: { approvalId: "a1", status: "REJECTED" },
    });

    mutate.mockResolvedValueOnce({
      ok: true,
      requestId: "req-u",
      value: {
        ok: true,
        replayed: false,
        status: "PENDING_APPROVAL",
        roleId: "r1",
        approvalIds: ["a2"],
      },
    });
    let updated: unknown;
    await act(async () => {
      updated = await result.current.updateRoleCells({
        roleId: "r1",
        permissionCodes: ["hr.holiday.delete"],
      });
    });
    expect(updated).toEqual({
      ok: true,
      value: { roleId: "r1", pendingApproval: true, pendingApprovalId: "a2" },
    });

    mutate.mockResolvedValueOnce({
      ok: true,
      requestId: "req-s",
      value: { ok: false, code: "SELF_ESCALATION", field: "roleIds" },
    });
    let assigned: unknown;
    await act(async () => {
      assigned = await result.current.assignMemberRoles({
        membershipId: "m1",
        roleIds: ["r1"],
      });
    });
    expect(assigned).toEqual({
      ok: false,
      reason: "SELF_ESCALATION",
      requestId: "req-s",
    });
  });
});
