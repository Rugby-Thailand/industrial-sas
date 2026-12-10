import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import {
  ACCESS_PERMISSION,
  CUSTOMER_RECORD_PERMISSION,
  NAVIGATION_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

import { AccessScreen } from "./AccessScreen";
import type {
  AccessDataSource,
  AccessHistoryEntry,
  AccessMemberSummary,
  AccessPendingApproval,
  AccessRoleSummary,
} from "./accessTypes";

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

const SEEDED_ROLE: AccessRoleSummary = {
  id: "role-org-admin",
  key: "ORG_ADMIN",
  name: "Organization Admin",
  description: "Built-in administrator template",
  status: "ACTIVE",
  seeded: true,
  memberCount: 2,
  permissionCodes: [
    NAVIGATION_PERMISSION.customers,
    NAVIGATION_PERMISSION.customerManage,
    ACCESS_PERMISSION.rolesRead,
    ACCESS_PERMISSION.rolesManage,
  ],
};

const CUSTOM_ROLE: AccessRoleSummary = {
  id: "role-clerk",
  key: "CUSTOM_CLERK",
  name: "Warehouse Clerk",
  description: "Reads and scans without permanent delete",
  status: "ACTIVE",
  seeded: false,
  memberCount: 3,
  permissionCodes: [
    NAVIGATION_PERMISSION.customers,
    SCAN_RECORDS_PERMISSION.read,
    SCAN_RECORDS_PERMISSION.create,
  ],
};

const MEMBERS: readonly AccessMemberSummary[] = [
  {
    membershipId: "mem-self",
    userId: "user-admin-a",
    displayName: "Admin Alice",
    status: "ACTIVE",
    scopeMode: "ORG_WIDE",
    warehouses: [],
    roles: [{ id: SEEDED_ROLE.id, name: SEEDED_ROLE.name, seeded: true }],
    isSelf: true,
  },
  {
    membershipId: "mem-bob",
    userId: "user-bob",
    displayName: "Clerk Bob",
    status: "ACTIVE",
    scopeMode: "WAREHOUSE_SCOPED",
    warehouses: [
      { id: "wh-bn", code: "BN", name: "Bang Na" },
      { id: "wh-ry", code: "RY", name: "Rayong" },
    ],
    roles: [{ id: CUSTOM_ROLE.id, name: CUSTOM_ROLE.name, seeded: false }],
    pendingRoleIds: [],
    isSelf: false,
  },
];

const APPROVALS: readonly AccessPendingApproval[] = [
  {
    id: "apr-1",
    kind: "ROLE_EDIT",
    roleId: CUSTOM_ROLE.id,
    roleName: CUSTOM_ROLE.name,
    requestedByUserId: "user-admin-a",
    requestedByName: "Admin Alice",
    requestedAt: Date.UTC(2026, 11, 8, 9, 0),
    expiresAt: Date.UTC(2026, 11, 10, 9, 0),
    status: "PENDING",
    addedCodes: [SCAN_RECORDS_PERMISSION.delete],
    canApprove: false,
  },
  {
    id: "apr-2",
    kind: "ROLE_ASSIGNMENT",
    roleId: SEEDED_ROLE.id,
    roleName: SEEDED_ROLE.name,
    targetMembershipId: "mem-bob",
    targetDisplayName: "Clerk Bob",
    requestedByUserId: "user-admin-b",
    requestedByName: "Admin Brian",
    requestedAt: Date.UTC(2026, 11, 8, 10, 0),
    expiresAt: Date.UTC(2026, 11, 10, 10, 0),
    status: "PENDING",
    addedCodes: [ACCESS_PERMISSION.rolesManage],
    canApprove: true,
  },
];

const HISTORY: readonly AccessHistoryEntry[] = [
  {
    id: "hist-1",
    occurredAt: Date.UTC(2026, 11, 8, 11, 30),
    actorName: "Admin Brian",
    action: "roles.updateCells",
    entityTable: "roles",
    entityId: CUSTOM_ROLE.id,
    outcome: "ALLOWED",
    requestId: "R-HIST-001",
    changes: [
      {
        field: "permissionCodes",
        from: "finishedGoods.scanRecords.read",
        to: "finishedGoods.scanRecords.read, finishedGoods.scanRecords.create",
      },
    ],
  },
];

function createMockDataSource(
  overrides: Partial<AccessDataSource> = {},
): AccessDataSource {
  return {
    effectiveGrants: {
      permissionMode: "granular",
      grantedCodes: [
        ACCESS_PERMISSION.rolesRead,
        ACCESS_PERMISSION.rolesManage,
      ],
      switchedOffKeys: [],
      singleAdminOrg: false,
      currentUserId: "user-admin-a",
      currentMembershipId: "mem-self",
    },
    roles: [SEEDED_ROLE, CUSTOM_ROLE],
    members: MEMBERS,
    pendingApprovals: APPROVALS,
    history: HISTORY,
    loading: false,
    denied: null,
    timezone: "Asia/Bangkok",
    createRole: vi.fn(async () => ({
      ok: true as const,
      value: { roleId: "role-new" },
    })),
    duplicateRole: vi.fn(async () => ({
      ok: true as const,
      value: { roleId: "role-copy" },
    })),
    updateRoleCells: vi.fn(async () => ({
      ok: true as const,
      value: { roleId: CUSTOM_ROLE.id, pendingApproval: false },
    })),
    archiveRole: vi.fn(async () => ({
      ok: true as const,
      value: { roleId: CUSTOM_ROLE.id },
    })),
    assignMemberRoles: vi.fn(async () => ({
      ok: true as const,
      value: { membershipId: "mem-bob", pendingApproval: false },
    })),
    decideApproval: vi.fn(async ({ approvalId, decision }) => ({
      ok: true as const,
      value: { approvalId, status: decision },
    })),
    ...overrides,
  };
}

let stopHistory: () => void;

beforeEach(() => {
  router.back.mockClear();
  router.push.mockClear();
  router.replace.mockClear();
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/dashboard");
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", "/en/access");
});

afterEach(() => {
  stopHistory();
});

function renderAccessScreen(
  dataSource: AccessDataSource,
  initialTab?: "roles" | "members" | "approvals" | "history",
) {
  return renderWithIntl(
    <NavigationGuardProvider>
      <AccessScreen dataSource={dataSource} initialTab={initialTab} />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
}

describe("AccessScreen", () => {
  describe("Roles tab — built-in vs custom lifecycle (E2.1, E2.2)", () => {
    it("shows built-in role as read-only with Duplicate only, and custom role with Edit, Duplicate and Archive", () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds);

      const seededRow = screen.getByTestId(`access-role-row-${SEEDED_ROLE.id}`);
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

      const customRow = screen.getByTestId(`access-role-row-${CUSTOM_ROLE.id}`);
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
      const ds = createMockDataSource();
      renderAccessScreen(ds);

      // 1. Create role
      fireEvent.click(screen.getByTestId("access-create-role"));
      const createDialog = screen.getByTestId("access-create-role-dialog");
      fireEvent.change(within(createDialog).getByLabelText(/Role name/), {
        target: { value: "Sales Viewer" },
      });
      fireEvent.click(
        within(createDialog).getByRole("button", { name: "Create role" }),
      );
      await waitFor(() =>
        expect(ds.createRole).toHaveBeenCalledWith({
          name: "Sales Viewer",
          permissionCodes: [],
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-create-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      // 2. Duplicate built-in role
      const seededRow = screen.getByTestId(`access-role-row-${SEEDED_ROLE.id}`);
      fireEvent.click(
        within(seededRow).getByRole("button", { name: "Duplicate" }),
      );
      const dupDialog = screen.getByTestId("access-duplicate-role-dialog");
      fireEvent.change(within(dupDialog).getByLabelText(/Role name/), {
        target: { value: "Custom Admin Copy" },
      });
      fireEvent.click(
        within(dupDialog).getByRole("button", { name: "Duplicate role" }),
      );
      await waitFor(() =>
        expect(ds.duplicateRole).toHaveBeenCalledWith({
          sourceRoleId: SEEDED_ROLE.id,
          name: "Custom Admin Copy",
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-duplicate-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      // 3. Edit custom role cells
      const customRow = screen.getByTestId(`access-role-row-${CUSTOM_ROLE.id}`);
      fireEvent.click(
        within(customRow).getByRole("button", { name: "Edit permissions" }),
      );
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Create on Customers" }),
      );
      fireEvent.click(screen.getByTestId("access-save-role-cells"));
      await waitFor(() =>
        expect(ds.updateRoleCells).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE.id,
          permissionCodes: expect.arrayContaining([
            CUSTOMER_RECORD_PERMISSION.create,
          ]),
        }),
      );

      // 4. Archive custom role showing affected member count (3 members)
      fireEvent.click(
        within(customRow).getByRole("button", { name: "Archive" }),
      );
      const archiveDialog = screen.getByTestId("access-archive-role-dialog");
      expect(archiveDialog).toHaveTextContent("3 members");
      fireEvent.click(
        within(archiveDialog).getByRole("button", { name: "Archive role" }),
      );
      await waitFor(() =>
        expect(ds.archiveRole).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE.id,
        }),
      );
    });

    it("shows pending 48h dual-admin approval banner in multi-admin org when adding Permanent Delete", async () => {
      const ds = createMockDataSource({
        updateRoleCells: vi.fn(async () => ({
          ok: true as const,
          value: {
            roleId: CUSTOM_ROLE.id,
            pendingApproval: true,
            pendingApprovalId: "apr-new",
          },
        })),
      });
      renderAccessScreen(ds);

      const customRow = screen.getByTestId(`access-role-row-${CUSTOM_ROLE.id}`);
      fireEvent.click(
        within(customRow).getByRole("button", { name: "Edit permissions" }),
      );
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Delete on Scanned records" }),
      );
      fireEvent.click(screen.getByTestId("access-save-role-cells"));

      await waitFor(() =>
        expect(
          screen.getByTestId("access-role-pending-approval-banner"),
        ).toBeVisible(),
      );
      expect(
        screen.getByTestId("access-role-pending-approval-banner"),
      ).toHaveTextContent("48h");
      expect(ds.updateRoleCells).toHaveBeenCalledWith({
        roleId: CUSTOM_ROLE.id,
        permissionCodes: expect.arrayContaining([
          SCAN_RECORDS_PERMISSION.delete,
        ]),
      });
    });

    it("requires explicit typed confirmation before passing confirmSingleAdmin in a single-admin org (Q4)", async () => {
      const ds = createMockDataSource({
        effectiveGrants: {
          permissionMode: "granular",
          grantedCodes: [
            ACCESS_PERMISSION.rolesRead,
            ACCESS_PERMISSION.rolesManage,
          ],
          switchedOffKeys: [],
          singleAdminOrg: true,
        },
      });
      renderAccessScreen(ds);

      const customRow = screen.getByTestId(`access-role-row-${CUSTOM_ROLE.id}`);
      fireEvent.click(
        within(customRow).getByRole("button", { name: "Edit permissions" }),
      );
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
      expect(ds.updateRoleCells).not.toHaveBeenCalled();

      fireEvent.change(
        within(confirmDialog).getByLabelText(/Confirmation phrase/),
        { target: { value: "CONFIRM" } },
      );
      expect(confirmButton).toBeEnabled();
      fireEvent.click(confirmButton);

      await waitFor(() =>
        expect(ds.updateRoleCells).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE.id,
          permissionCodes: expect.arrayContaining([
            SCAN_RECORDS_PERMISSION.delete,
          ]),
          confirmSingleAdmin: true,
        }),
      );
    });
  });

  describe("Members tab — warehouse scope alongside roles & self-assignment block (E2.3, Q3, Q6)", () => {
    it("displays warehouse scope alongside roles, blocks self-assignment, and saves role assignments via Sheet", async () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds, "members");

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

      fireEvent.click(
        within(bobRow).getByRole("button", { name: "Manage roles" }),
      );
      const sheet = screen.getByTestId("access-member-roles-sheet");
      expect(sheet).toBeVisible();
      expect(sheet).toHaveTextContent("BN · Bang Na");

      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: SEEDED_ROLE.name }),
      );
      fireEvent.click(within(sheet).getByTestId("access-member-save-roles"));

      await waitFor(() =>
        expect(ds.assignMemberRoles).toHaveBeenCalledWith({
          membershipId: "mem-bob",
          roleIds: [CUSTOM_ROLE.id, SEEDED_ROLE.id],
        }),
      );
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
        within(sheet).getByRole("checkbox", { name: SEEDED_ROLE.name }),
      );
      return sheet;
    };

    it("shows the pending second-administrator banner when the assignment awaits approval", async () => {
      const ds = createMockDataSource({
        assignMemberRoles: vi.fn(async () => ({
          ok: true as const,
          value: { membershipId: "mem-bob", pendingApproval: true },
        })),
      });
      renderAccessScreen(ds, "members");

      const sheet = assignOrgAdminToBob();
      fireEvent.click(within(sheet).getByTestId("access-member-save-roles"));

      expect(
        await screen.findByTestId("access-member-pending-approval-banner"),
      ).toHaveTextContent("second administrator approval");
      expect(ds.assignMemberRoles).toHaveBeenCalledWith({
        membershipId: "mem-bob",
        roleIds: [CUSTOM_ROLE.id, SEEDED_ROLE.id],
      });
    });

    it("requires the typed phrase before a single admin assigns a role holding Access administration", async () => {
      const ds = createMockDataSource({
        effectiveGrants: {
          permissionMode: "granular",
          grantedCodes: [
            ACCESS_PERMISSION.rolesRead,
            ACCESS_PERMISSION.rolesManage,
          ],
          switchedOffKeys: [],
          singleAdminOrg: true,
          currentUserId: "user-admin-a",
          currentMembershipId: "mem-self",
        },
      });
      renderAccessScreen(ds, "members");

      const sheet = assignOrgAdminToBob();
      const save = within(sheet).getByTestId("access-member-save-roles");
      expect(save).toBeDisabled();
      fireEvent.change(within(sheet).getByLabelText(/Confirmation phrase/), {
        target: { value: "CONFIRM" },
      });
      expect(save).toBeEnabled();
      fireEvent.click(save);

      await waitFor(() =>
        expect(ds.assignMemberRoles).toHaveBeenCalledWith({
          membershipId: "mem-bob",
          roleIds: [CUSTOM_ROLE.id, SEEDED_ROLE.id],
          confirmSingleAdmin: true,
        }),
      );
    });
  });

  describe("Approvals tab — self-approval disabled & decision confirm dialog (E6.1)", () => {
    it("disables Approve when canApprove is false and confirms approval for another admin's request", async () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds, "approvals");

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
      expect(otherRequestRow).toHaveTextContent(ACCESS_PERMISSION.rolesManage);
      fireEvent.click(
        within(otherRequestRow).getByRole("button", { name: "Approve" }),
      );

      const dialog = screen.getByTestId("access-approval-decision-dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Approve change" }),
      );

      await waitFor(() =>
        expect(ds.decideApproval).toHaveBeenCalledWith({
          approvalId: "apr-2",
          decision: "APPROVED",
        }),
      );
    });
  });

  describe("History tab — chronological audit timeline (E4.2)", () => {
    it("renders an ordered list of audit entries with before and after diffs", () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds, "history");

      const list = screen.getByTestId("access-history-timeline");
      expect(list.tagName).toBe("OL");
      const item = screen.getByTestId("access-history-item-hist-1");
      expect(item.tagName).toBe("LI");
      expect(item).toHaveTextContent("roles.updateCells");
      expect(item).toHaveTextContent("Admin Brian");
      expect(item).toHaveTextContent("R-HIST-001");
      expect(item).toHaveTextContent("finishedGoods.scanRecords.read");
      expect(item).toHaveTextContent("finishedGoods.scanRecords.create");
    });
  });

  describe("Back navigation & dirty draft guard", () => {
    it("dismisses the Members Sheet on browser Back before leaving /access", async () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds, "members");

      const bobRow = screen.getByTestId("access-member-row-mem-bob");
      fireEvent.click(
        within(bobRow).getByRole("button", { name: "Manage roles" }),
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
      const ds = createMockDataSource();
      renderAccessScreen(ds);

      fireEvent.click(screen.getByTestId("access-create-role"));
      const dialog = screen.getByTestId("access-create-role-dialog");
      expect(dialog).toBeVisible();

      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-create-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      act(() => window.history.back());
      await waitFor(() =>
        expect(window.location.pathname).toBe("/en/dashboard"),
      );
    });

    it("warns via NavigationGuardProvider before discarding unsaved role edits on tab switch", async () => {
      const ds = createMockDataSource();
      renderAccessScreen(ds);

      const customRow = screen.getByTestId(`access-role-row-${CUSTOM_ROLE.id}`);
      fireEvent.click(
        within(customRow).getByRole("button", { name: "Edit permissions" }),
      );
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
