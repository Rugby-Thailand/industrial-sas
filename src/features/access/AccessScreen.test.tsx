import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => new Map<string, unknown>());
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : queries.get(getFunctionName(ref)),
}));

const router = vi.hoisted(() => ({
  back: vi.fn(() => window.history.back()),
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/access",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { chooseOption } from "@tests/fixtures/select-control";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { CODE } from "../../../convex/model/authorization/featureRegistry";

import { AccessScreen } from "./AccessScreen";

const access = api.authorization.roles;
const ok = (value: unknown) => ({ ok: true, requestId: "req-q", value });
const applied = (extra: object = {}) => ({
  ok: true,
  requestId: "req-w",
  value: {
    ok: true,
    replayed: false,
    status: "APPLIED",
    approvalIds: [],
    ...extra,
  },
});
const pendingApproval = applied({
  status: "PENDING_APPROVAL",
  approvalIds: ["apr-new"],
});

const SEEDED_ROLE = {
  _id: "role-org-admin",
  key: "ORG_ADMIN",
  // Stored in English; the screens name a built-in role by its key.
  name: "Stored administrator name",
  description: "Built-in administrator template",
  status: "ACTIVE",
  seeded: true,
  memberCount: 2,
  permissionCodes: [
    NAVIGATION_PERMISSION.customers,
    NAVIGATION_PERMISSION.customerManage,
    CODE.accessAdministration.read,
    CODE.accessAdministration.update,
  ],
  pendingAddedCodes: [],
};

const ADMIN_LABEL = "Organization administrator";

const CUSTOM_ROLE = {
  _id: "role-clerk",
  key: "custom_clerk",
  name: "Warehouse Clerk",
  description: "Reads and scans without permanent delete",
  status: "ACTIVE",
  seeded: false,
  memberCount: 3,
  permissionCodes: [
    NAVIGATION_PERMISSION.customers,
    CODE.scanRecords.read,
    CODE.scanRecords.create,
  ],
  pendingAddedCodes: [],
};

const MEMBERS = [
  {
    membershipId: "mem-self",
    displayName: "Admin Alice",
    status: "ACTIVE",
    isSelf: true,
    scopeMode: "ORG_WIDE",
    warehouses: [],
    roleIds: [SEEDED_ROLE._id],
    pendingRoleIds: [],
  },
  {
    membershipId: "mem-bob",
    displayName: "Clerk Bob",
    status: "ACTIVE",
    isSelf: false,
    scopeMode: "WAREHOUSE_SCOPED",
    warehouses: [
      { warehouseId: "wh-bn", code: "BN", name: "Bang Na" },
      { warehouseId: "wh-ry", code: "RY", name: "Rayong" },
    ],
    roleIds: [CUSTOM_ROLE._id],
    pendingRoleIds: [],
  },
];

const APPROVALS = [
  {
    _id: "apr-1",
    kind: "ROLE_EDIT",
    roleName: CUSTOM_ROLE.name,
    role: CUSTOM_ROLE,
    targetMemberName: null,
    requestedByName: "Admin Alice",
    expiresAt: Date.UTC(2026, 11, 10, 9, 0),
    addedCodes: [CODE.scanRecords.delete],
    canApprove: false,
    blockedBy: "SELF_APPROVAL",
  },
  {
    _id: "apr-2",
    kind: "ROLE_ASSIGNMENT",
    roleName: SEEDED_ROLE.name,
    role: SEEDED_ROLE,
    targetMemberName: "Clerk Bob",
    requestedByName: "Admin Brian",
    expiresAt: Date.UTC(2026, 11, 10, 10, 0),
    addedCodes: [CODE.accessAdministration.update],
    canApprove: true,
    blockedBy: null,
  },
];

const HISTORY = [
  {
    _id: "hist-1",
    occurredAt: Date.UTC(2026, 11, 8, 11, 30),
    actorName: "Admin Brian",
    memberName: null,
    action: "access.role.update",
    entityTable: "roles",
    entityId: CUSTOM_ROLE._id,
    outcome: "ALLOWED",
    denialReason: null,
    requestId: "R-HIST-001",
    changes: [
      {
        field: "permissionCodes",
        from: "finishedGoods.scanRecords.read",
        to: "finishedGoods.scanRecords.create,finishedGoods.scanRecords.read",
      },
    ],
  },
];

function serve({ singleAdminOrg = false } = {}) {
  queries.set(
    getFunctionName(access.getMyEffectiveGrants),
    ok({
      grantedCodes: [
        CODE.accessAdministration.update,
        CODE.accessAdministration.read,
      ],
      canManageAccess: true,
    }),
  );
  queries.set(
    getFunctionName(access.listRoles),
    ok({ roles: [SEEDED_ROLE, CUSTOM_ROLE], singleAdminOrg }),
  );
  queries.set(getFunctionName(access.listMembers), ok({ members: MEMBERS }));
  queries.set(
    getFunctionName(access.listPendingApprovals),
    ok({ approvals: APPROVALS }),
  );
  queries.set(
    getFunctionName(access.listAccessHistory),
    ok({ events: HISTORY }),
  );
}

/** Registers the one write a case expects, answering `outcome`. */
function expectWrite(
  reference: Parameters<typeof registerTestMutation>[0],
  outcome: unknown = applied(),
) {
  const spy = vi.fn(async (_args: unknown) => outcome);
  registerTestMutation(reference, spy);
  return spy;
}

let stopHistory: () => void;

beforeEach(() => {
  queries.clear();
  serve();
  router.back.mockClear();
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/dashboard");
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", "/en/access");
});

afterEach(() => {
  stopHistory();
});

function renderAccessScreen(
  initialTab?: "roles" | "members" | "approvals" | "history",
) {
  return renderWithIntl(
    <NavigationGuardProvider>
      <AccessScreen initialTab={initialTab} />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
}

const roleRow = (id: string) => screen.getByTestId(`access-role-row-${id}`);
const editCustomRole = () =>
  fireEvent.click(
    within(roleRow(CUSTOM_ROLE._id)).getByRole("button", {
      name: "Edit permissions",
    }),
  );

async function expectBackLeavesAccess() {
  act(() => window.history.back());
  await waitFor(() => expect(window.location.pathname).toBe("/en/dashboard"));
}

describe("AccessScreen", () => {
  it.each(["members", "roles", "approvals"] as const)(
    "names a built-in role in Thai on the %s tab, never by its stored name",
    (tab) => {
      renderWithIntl(
        <NavigationGuardProvider>
          <AccessScreen initialTab={tab} />
        </NavigationGuardProvider>,
        { locale: "th" },
      );
      expect(screen.getAllByText(/ผู้ดูแลองค์กร/u)[0]).toBeVisible();
      expect(screen.queryByText(new RegExp(SEEDED_ROLE.name, "u"))).toBeNull();
      // A custom role has only its own name.
      expect(
        screen.getAllByText(new RegExp(CUSTOM_ROLE.name, "u"))[0],
      ).toBeVisible();
    },
  );

  it("says that a payroll role needs every workplace, only to a member who has some", () => {
    const approver = {
      ...SEEDED_ROLE,
      _id: "role-approver",
      key: "PAYROLL_APPROVER",
      permissionCodes: [CODE.hrPayroll.read, CODE.hrPayroll.approve],
    };
    const [self, bob] = MEMBERS;
    queries.set(
      getFunctionName(access.listRoles),
      ok({ roles: [CUSTOM_ROLE, approver], singleAdminOrg: false }),
    );
    queries.set(
      getFunctionName(access.listMembers),
      ok({
        members: [
          self,
          bob,
          {
            ...bob,
            membershipId: "mem-all",
            scopeMode: "ORG_WIDE",
            warehouses: [],
          },
        ],
      }),
    );
    renderAccessScreen("members");
    const give = (membershipId: string) => {
      fireEvent.click(
        within(
          screen.getByTestId(`access-member-row-${membershipId}`),
        ).getByRole("button", { name: "Manage roles" }),
      );
      const sheet = screen.getByTestId("access-member-roles-sheet");
      expect(
        within(sheet).queryByTestId("access-member-payroll-scope"),
      ).toBeNull();
      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: "Pay approver" }),
      );
      return within(sheet);
    };
    const some = give("mem-bob");
    expect(some.getByTestId("access-member-payroll-scope")).toBeVisible();
    // It warns; the administrator may still widen the workplaces afterwards.
    expect(some.getByTestId("access-member-save-roles")).toBeEnabled();
    fireEvent.click(some.getByRole("button", { name: "Cancel" }));
    expect(
      give("mem-all").queryByTestId("access-member-payroll-scope"),
    ).toBeNull();
  });

  it("keeps Chat and Staff LINE hidden without the entitlement", () => {
    renderAccessScreen();
    expect(screen.queryByRole("columnheader", { name: "Chat" })).toBeNull();
    expect(screen.queryByText("Staff LINE")).toBeNull();
  });

  it("shows a built-in level and lowers a copy through the guarded Chat mutation", async () => {
    const withReview = (role: typeof SEEDED_ROLE | typeof CUSTOM_ROLE) => ({
      ...role,
      permissionCodes: [...role.permissionCodes, CODE.hrTeamReview.reviewTeam],
    });
    queries.set(
      getFunctionName(access.listRoles),
      ok({
        staffLineEnabled: true,
        roles: [withReview(SEEDED_ROLE), withReview(CUSTOM_ROLE)],
      }),
    );
    queries.set(
      getFunctionName(access.getRoleChatLevels),
      ok([{ topic: "teamLeave", level: "askAndDo", max: "askAndDo" }]),
    );
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const update = expectWrite(access.updateRoleChatLevels, pending);
    renderAccessScreen();
    expect(screen.getByRole("columnheader", { name: "Chat" })).toBeVisible();
    expect(screen.getByText("Staff LINE")).toBeVisible();
    expect(screen.getByText("Ask and do")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      within(screen.getByTestId("role-grid-row-customers")).getByText(
        "Not in chat",
      ),
    ).toBeVisible();
    editCustomRole();
    const label = "Chat on HR team review";
    const control = screen.getByRole("combobox", { name: label });
    const read = screen.getByRole("checkbox", { name: "Read on Staff LINE" });
    fireEvent.click(read);
    expect(control).toBeDisabled();
    fireEvent.click(read);
    chooseOption(label, "Ask");
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        roleId: CUSTOM_ROLE._id,
        topic: "teamLeave",
        level: "ask",
        requestId: expect.any(String),
      }),
    );
    expect(control).toBeDisabled();
    expect(read).toBeDisabled();
    expect(screen.getByTestId("access-create-role")).toBeDisabled();
    await act(async () => {
      finish(applied());
      await pending;
    });
    await waitFor(() => expect(control).toBeEnabled());
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("shows the loading notice until grants and roles arrive, then a denied read with its request ID", () => {
    queries.delete(getFunctionName(access.listRoles));
    const view = renderAccessScreen();
    expect(screen.getByTestId("access-screen-loading")).toBeVisible();
    view.unmount();

    queries.set(getFunctionName(access.listRoles), {
      ok: false,
      requestId: "req-denied",
      denial: {
        kind: "AUTHORIZATION_DENIED",
        code: "AUTHORIZATION_DENIED",
        requestId: "req-denied",
        message: "Not authorized",
        reason: "NO_PERMISSION",
      },
    });
    renderAccessScreen();
    expect(screen.getByTestId("access-screen-denied")).toHaveTextContent(
      "You don't have permission for this action · req-denied",
    );
  });

  describe("Roles tab — built-in vs custom lifecycle (E2.1, E2.2)", () => {
    it("shows built-in role as read-only with Duplicate only, and custom role with Edit, Duplicate and Archive", () => {
      renderAccessScreen();

      const seededRow = roleRow(SEEDED_ROLE._id);
      expect(within(seededRow).getByText("Built-in")).toBeVisible();
      expect(
        within(seededRow).getByRole("button", { name: "View permissions" }),
      ).toBeVisible();
      expect(
        within(seededRow).getByRole("button", { name: "Duplicate" }),
      ).toBeVisible();
      expect(
        within(seededRow).queryByRole("button", { name: "Archive" }),
      ).toBeNull();
      expect(screen.getByTestId("role-grid-readonly-notice")).toBeVisible();

      const customRow = roleRow(CUSTOM_ROLE._id);
      expect(within(customRow).getByText("Custom")).toBeVisible();
      expect(within(customRow).getByText("3 members")).toBeVisible();
      expect(
        within(customRow).getByRole("button", { name: "Edit permissions" }),
      ).toBeVisible();
      expect(
        within(customRow).getByRole("button", { name: "Archive" }),
      ).toBeVisible();
    });

    it("supports Create, Duplicate, Edit cells, and Archive showing affected member count", async () => {
      const createRole = expectWrite(
        access.createRole,
        applied({ roleId: "role-new" }),
      );
      const duplicateRole = expectWrite(
        access.duplicateRole,
        applied({ roleId: "role-copy" }),
      );
      const updateRoleCells = expectWrite(access.updateRoleCells);
      const archiveRole = expectWrite(access.archiveRole);
      renderAccessScreen();

      // 1. Create role: the name is required first.
      fireEvent.click(screen.getByTestId("access-create-role"));
      const createDialog = screen.getByTestId("access-create-role-dialog");
      fireEvent.click(
        within(createDialog).getByRole("button", { name: "Create role" }),
      );
      expect(createDialog).toHaveTextContent("Enter a role name.");
      fireEvent.change(within(createDialog).getByLabelText(/Role name/), {
        target: { value: "Sales Viewer" },
      });
      fireEvent.click(
        within(createDialog).getByRole("button", { name: "Create role" }),
      );
      await waitFor(() =>
        expect(createRole).toHaveBeenCalledWith({
          name: "Sales Viewer",
          permissionCodes: [],
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-create-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      // 2. Duplicate built-in role
      fireEvent.click(
        within(roleRow(SEEDED_ROLE._id)).getByRole("button", {
          name: "Duplicate",
        }),
      );
      const dupDialog = screen.getByTestId("access-duplicate-role-dialog");
      expect(within(dupDialog).getByLabelText(/Role name/)).toHaveValue(
        `${ADMIN_LABEL} (Copy)`,
      );
      fireEvent.change(within(dupDialog).getByLabelText(/Role name/), {
        target: { value: "Custom Admin Copy" },
      });
      fireEvent.click(
        within(dupDialog).getByRole("button", { name: "Duplicate role" }),
      );
      await waitFor(() =>
        expect(duplicateRole).toHaveBeenCalledWith({
          sourceRoleId: SEEDED_ROLE._id,
          name: "Custom Admin Copy",
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-duplicate-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      // 3. Edit custom role cells
      editCustomRole();
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Create on Customers" }),
      );
      fireEvent.click(screen.getByTestId("access-save-role-cells"));
      await waitFor(() =>
        expect(updateRoleCells).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE._id,
          permissionCodes: expect.arrayContaining([CODE.customers.create]),
          requestId: expect.any(String),
        }),
      );

      // 4. Archive custom role showing affected member count (3 members)
      fireEvent.click(
        within(roleRow(CUSTOM_ROLE._id)).getByRole("button", {
          name: "Archive",
        }),
      );
      const archiveDialog = screen.getByTestId("access-archive-role-dialog");
      expect(archiveDialog).toHaveTextContent("3 members");
      fireEvent.click(
        within(archiveDialog).getByRole("button", { name: "Archive role" }),
      );
      await waitFor(() =>
        expect(archiveRole).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE._id,
          requestId: expect.any(String),
        }),
      );
    });

    it("keeps the archive dialog open with the refusal when the last access administrator would be lost (Q6)", async () => {
      const archiveRole = expectWrite(access.archiveRole, {
        ok: true,
        requestId: "req-last",
        value: {
          ok: false,
          code: "LAST_ACCESS_ADMINISTRATOR",
          field: "roleId",
        },
      });
      renderAccessScreen();

      fireEvent.click(
        within(roleRow(CUSTOM_ROLE._id)).getByRole("button", {
          name: "Archive",
        }),
      );
      const dialog = screen.getByTestId("access-archive-role-dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Archive role" }),
      );

      await waitFor(() =>
        expect(dialog).toHaveTextContent(
          "The request could not be completed · req-last",
        ),
      );
      expect(archiveRole).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("access-archive-role-dialog")).toBeVisible();
    });

    it("shows pending 48h dual-admin approval banner in multi-admin org when adding Permanent Delete", async () => {
      const updateRoleCells = expectWrite(
        access.updateRoleCells,
        pendingApproval,
      );
      renderAccessScreen();

      editCustomRole();
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Delete on Scanned records" }),
      );
      fireEvent.click(screen.getByTestId("access-save-role-cells"));

      expect(
        await screen.findByTestId("access-role-pending-approval-banner"),
      ).toHaveTextContent("48 hours");
      expect(updateRoleCells).toHaveBeenCalledWith({
        roleId: CUSTOM_ROLE._id,
        permissionCodes: expect.arrayContaining([CODE.scanRecords.delete]),
        requestId: expect.any(String),
      });
    });

    it("requires explicit typed confirmation before passing confirmSingleAdmin in a single-admin org (Q4)", async () => {
      serve({ singleAdminOrg: true });
      const updateRoleCells = expectWrite(access.updateRoleCells);
      renderAccessScreen();

      editCustomRole();
      expect(
        screen.getByTestId("role-grid-single-admin-warning"),
      ).toBeVisible();

      fireEvent.click(
        screen.getByRole("checkbox", { name: "Delete on Scanned records" }),
      );
      fireEvent.click(screen.getByTestId("access-save-role-cells"));

      const confirmDialog = screen.getByTestId(
        "access-single-admin-confirm-dialog",
      );
      const confirmButton = within(confirmDialog).getByRole("button", {
        name: "Apply sensitive changes",
      });
      expect(confirmButton).toBeDisabled();
      expect(updateRoleCells).not.toHaveBeenCalled();

      fireEvent.change(
        within(confirmDialog).getByLabelText(/Confirmation phrase/),
        { target: { value: "CONFIRM" } },
      );
      expect(confirmButton).toBeEnabled();
      fireEvent.click(confirmButton);

      await waitFor(() =>
        expect(updateRoleCells).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE._id,
          permissionCodes: expect.arrayContaining([CODE.scanRecords.delete]),
          confirmSingleAdmin: true,
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-single-admin-confirm-dialog"),
        ).not.toBeInTheDocument(),
      );
      await expectBackLeavesAccess();
    });
  });

  describe("Members tab — warehouse scope alongside roles & self-assignment block (E2.3, Q3, Q6)", () => {
    it("displays warehouse scope alongside roles, blocks self-assignment, and saves role assignments via Sheet", async () => {
      const assignMemberRoles = expectWrite(access.assignMemberRoles);
      renderAccessScreen("members");

      const selfRow = screen.getByTestId("access-member-row-mem-self");
      expect(
        within(selfRow).getByTestId("access-member-scope-mem-self"),
      ).toHaveTextContent("All warehouses (Org-wide)");
      expect(
        within(selfRow).getByRole("button", { name: "Manage roles" }),
      ).toBeDisabled();
      expect(
        within(selfRow).getByText("You cannot assign roles to yourself."),
      ).toBeVisible();

      const bobRow = screen.getByTestId("access-member-row-mem-bob");
      const bobScope = within(bobRow).getByTestId(
        "access-member-scope-mem-bob",
      );
      expect(bobScope).toHaveTextContent("BN · Bang Na");
      expect(bobScope).toHaveTextContent("RY · Rayong");
      expect(bobRow).toHaveTextContent(CUSTOM_ROLE.name);

      fireEvent.click(
        within(bobRow).getByRole("button", { name: "Manage roles" }),
      );
      const sheet = screen.getByTestId("access-member-roles-sheet");
      expect(sheet).toBeVisible();
      expect(sheet).toHaveTextContent("BN · Bang Na");

      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: ADMIN_LABEL }),
      );
      fireEvent.click(within(sheet).getByTestId("access-member-save-roles"));

      await waitFor(() =>
        expect(assignMemberRoles).toHaveBeenCalledWith({
          membershipId: "mem-bob",
          roleIds: [CUSTOM_ROLE._id, SEEDED_ROLE._id],
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-member-roles-sheet"),
        ).not.toBeInTheDocument(),
      );
      await expectBackLeavesAccess();
    });
  });

  describe("Members tab — sensitive role assignment (E6.1, Q4)", () => {
    const assignOrgAdminToBob = () => {
      fireEvent.click(
        within(screen.getByTestId("access-member-row-mem-bob")).getByRole(
          "button",
          { name: "Manage roles" },
        ),
      );
      const sheet = screen.getByTestId("access-member-roles-sheet");
      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: ADMIN_LABEL }),
      );
      return sheet;
    };

    it("shows the pending second-administrator banner when the assignment awaits approval", async () => {
      const assignMemberRoles = expectWrite(
        access.assignMemberRoles,
        pendingApproval,
      );
      renderAccessScreen("members");

      const sheet = assignOrgAdminToBob();
      fireEvent.click(within(sheet).getByTestId("access-member-save-roles"));

      expect(
        await screen.findByTestId("access-member-pending-approval-banner"),
      ).toHaveTextContent("second administrator approval");
      expect(assignMemberRoles).toHaveBeenCalledWith({
        membershipId: "mem-bob",
        roleIds: [CUSTOM_ROLE._id, SEEDED_ROLE._id],
        requestId: expect.any(String),
      });
    });

    it("requires the typed phrase before a single admin assigns a role holding Access administration", async () => {
      serve({ singleAdminOrg: true });
      const assignMemberRoles = expectWrite(access.assignMemberRoles);
      renderAccessScreen("members");

      const sheet = assignOrgAdminToBob();
      const save = within(sheet).getByTestId("access-member-save-roles");
      expect(save).toBeDisabled();
      fireEvent.change(within(sheet).getByLabelText(/Confirmation phrase/), {
        target: { value: "CONFIRM" },
      });
      expect(save).toBeEnabled();
      fireEvent.click(save);

      await waitFor(() =>
        expect(assignMemberRoles).toHaveBeenCalledWith({
          membershipId: "mem-bob",
          roleIds: [CUSTOM_ROLE._id, SEEDED_ROLE._id],
          confirmSingleAdmin: true,
          requestId: expect.any(String),
        }),
      );
    });
  });

  describe("Approvals tab — self-approval disabled & decision confirm dialog (E6.1)", () => {
    it("disables Approve when canApprove is false and confirms approval for another admin's request", async () => {
      const decideApproval = expectWrite(access.decideApproval);
      renderAccessScreen("approvals");

      const ownRequestRow = screen.getByTestId("access-approval-row-apr-1");
      expect(
        within(ownRequestRow).getByRole("button", { name: "Approve" }),
      ).toBeDisabled();
      expect(
        within(ownRequestRow).getByText(
          "Another administrator must approve your request.",
        ),
      ).toBeVisible();

      const otherRequestRow = screen.getByTestId("access-approval-row-apr-2");
      expect(otherRequestRow).toHaveTextContent("Clerk Bob");
      expect(otherRequestRow).toHaveTextContent(
        CODE.accessAdministration.update,
      );
      expect(otherRequestRow).toHaveTextContent("10 Dec 2026, 17:00");
      fireEvent.click(
        within(otherRequestRow).getByRole("button", { name: "Approve" }),
      );

      const dialog = screen.getByTestId("access-approval-decision-dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Approve change" }),
      );

      await waitFor(() =>
        expect(decideApproval).toHaveBeenCalledWith({
          approvalId: "apr-2",
          decision: "APPROVE",
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-approval-decision-dialog"),
        ).not.toBeInTheDocument(),
      );
      await expectBackLeavesAccess();
    });

    it("says why Approve is unavailable when the person who asked holds the role, and still offers Reject", () => {
      queries.set(
        getFunctionName(access.listPendingApprovals),
        ok({
          approvals: [
            {
              ...APPROVALS[1]!,
              kind: "ROLE_EDIT",
              targetMemberName: null,
              canApprove: false,
              blockedBy: "REQUESTER_HOLDS_ROLE",
            },
          ],
        }),
      );
      renderAccessScreen("approvals");
      const row = within(screen.getByTestId("access-approval-row-apr-2"));
      expect(row.getByRole("button", { name: "Approve" })).toBeDisabled();
      expect(row.getByRole("button", { name: "Reject" })).toBeEnabled();
      expect(
        row.getByText(/The administrator who asked now holds this role/),
      ).toBeVisible();
    });

    it("shows the self-approval refusal in the decision dialog", async () => {
      expectWrite(access.decideApproval, {
        ok: true,
        requestId: "req-self",
        value: { ok: false, code: "SELF_APPROVAL", field: "approvalId" },
      });
      renderAccessScreen("approvals");

      fireEvent.click(
        within(screen.getByTestId("access-approval-row-apr-2")).getByRole(
          "button",
          { name: "Reject" },
        ),
      );
      const dialog = screen.getByTestId("access-approval-decision-dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: /Reject/ }));

      expect(
        await within(dialog).findByText(
          "You can't approve a request you created or edited · req-self",
        ),
      ).toBeVisible();
    });
  });

  describe("History tab — chronological audit timeline (E4.2)", () => {
    it("labels a LINE actor in the access history", () => {
      queries.set(
        getFunctionName(access.listAccessHistory),
        ok({
          events: [{ ...HISTORY[0], channel: "LINE" }],
        }),
      );
      renderAccessScreen("history");
      expect(
        within(screen.getByTestId("access-history-timeline")).getAllByRole(
          "listitem",
        )[0]!,
      ).toHaveTextContent("Admin Brian via LINE");
    });

    it("says in words what HR settings changed and for whom, and shows a code it does not know", () => {
      queries.set(
        getFunctionName(access.listAccessHistory),
        ok({
          events: [
            {
              ...HISTORY[0],
              action: "hr.access.set",
              entityTable: "membershipRoles",
              memberName: "Clerk Bob",
            },
            { ...HISTORY[0], _id: "hist-2", action: "access.future.change" },
          ],
        }),
      );
      renderAccessScreen("history");
      const list = screen.getByTestId("access-history-timeline");
      expect(list).toHaveTextContent(
        "Changed HR access from HR settings · Clerk Bob",
      );
      expect(list).toHaveTextContent("access.future.change");
    });

    it("names who opened whose pay and when, under the history", () => {
      const views = (items: unknown[]) =>
        queries.set(
          getFunctionName(api.hr.payViews.list),
          ok({ ok: true, items, nextCursor: null }),
        );
      views([]);
      const { unmount } = renderAccessScreen("history");
      expect(screen.queryByTestId("access-pay-views")).not.toBeInTheDocument();
      unmount();
      views([
        {
          id: "view-1",
          viewer: "Admin Brian",
          employeeId: "employee-1",
          employeeCode: "E1",
          employeeName: "Clerk Bob",
          kind: "SALARY",
          at: Date.UTC(2026, 11, 8, 11, 30),
        },
      ]);
      renderAccessScreen("history");
      expect(screen.getByTestId("access-pay-views")).toHaveTextContent(
        "Admin Brian looked at Clerk BobSalary · 8 Dec 2026, 18:30",
      );
    });

    it("renders an ordered list of audit entries with before and after diffs", () => {
      renderAccessScreen("history");

      const list = screen.getByTestId("access-history-timeline");
      expect(list.tagName).toBe("OL");
      const item = within(
        screen.getByTestId("access-history-timeline"),
      ).getAllByRole("listitem")[0]!;
      expect(item.tagName).toBe("LI");
      expect(item).toHaveTextContent("Changed a role's permissions");
      expect(item).not.toHaveTextContent("access.role.update");
      expect(item).toHaveTextContent("Admin Brian");
      expect(item).not.toHaveTextContent("via LINE");
      expect(item).toHaveTextContent("R-HIST-001");
      expect(item).toHaveTextContent("8 Dec 2026, 18:30");
      expect(item).toHaveTextContent("finishedGoods.scanRecords.read");
      expect(item).toHaveTextContent("finishedGoods.scanRecords.create");
    });
  });

  describe("Back navigation & dirty draft guard", () => {
    it("dismisses the Members Sheet on browser Back before leaving /access", async () => {
      renderAccessScreen("members");

      fireEvent.click(
        within(screen.getByTestId("access-member-row-mem-bob")).getByRole(
          "button",
          { name: "Manage roles" },
        ),
      );
      expect(screen.getByTestId("access-member-roles-sheet")).toBeVisible();

      act(() => window.history.back());

      await waitFor(() =>
        expect(
          screen.queryByTestId("access-member-roles-sheet"),
        ).not.toBeInTheDocument(),
      );
      expect(window.location.pathname).toBe("/en/access");
    });

    it("cleans up history on ConfirmDialog Cancel so the next Back leaves /access", async () => {
      renderAccessScreen();

      fireEvent.click(screen.getByTestId("access-create-role"));
      const dialog = screen.getByTestId("access-create-role-dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-create-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      await expectBackLeavesAccess();
    });

    it("leaves /access on the next Back after a role is created", async () => {
      expectWrite(access.createRole, applied({ roleId: "role-new" }));
      renderAccessScreen();

      fireEvent.click(screen.getByTestId("access-create-role"));
      const dialog = screen.getByTestId("access-create-role-dialog");
      fireEvent.change(within(dialog).getByLabelText(/Role name/), {
        target: { value: "Sales Viewer" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Create role" }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-create-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      await expectBackLeavesAccess();
    });

    it("warns via NavigationGuardProvider before discarding unsaved role edits on tab switch", async () => {
      renderAccessScreen();

      editCustomRole();
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Create on Customers" }),
      );
      expect(screen.getByTestId("access-role-dirty-notice")).toBeVisible();

      // Attempt to switch to Members tab while edits are unsaved
      fireEvent.click(screen.getByRole("tab", { name: "Members" }));

      // NavigationGuardProvider intercepts and prompts the user
      expect(
        await screen.findByText("Discard unsaved role permission edits?"),
      ).toBeVisible();
      expect(
        screen.getByRole("tab", { name: "Roles", hidden: true }),
      ).toHaveAttribute("aria-selected", "true");

      // Keep editing keeps the Roles tab active with unsaved changes
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      await waitFor(() =>
        expect(
          screen.queryByText("Discard unsaved role permission edits?"),
        ).not.toBeInTheDocument(),
      );
      expect(screen.getByTestId("access-role-dirty-notice")).toBeVisible();

      // Trying again and discarding transitions cleanly to Members tab
      fireEvent.click(screen.getByRole("tab", { name: "Members" }));
      expect(
        await screen.findByText("Discard unsaved role permission edits?"),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

      await waitFor(() =>
        expect(screen.getByRole("tab", { name: "Members" })).toHaveAttribute(
          "aria-selected",
          "true",
        ),
      );
    });
  });
});
