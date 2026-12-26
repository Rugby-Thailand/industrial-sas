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
import { useReducer, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => new Map<string, unknown>());
const auth = vi.hoisted(() => ({ isLoading: false, isAuthenticated: true }));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useConvexAuth: () => ({ ...auth }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    // What the server does with a read that carries no sign-in token.
    if (!auth.isAuthenticated) throw new Error("UNAUTHENTICATED");
    const answer = queries.get(getFunctionName(ref));
    return typeof answer === "function" ? answer(args) : answer;
  },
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

const hr = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrCan: (code: string) => hr.permissions.includes(code),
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
const reach = api.authorization.reach;
const people = api.authorization.members;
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
        from: "finishedGoods.scanRecords.read,hr.payroll.read",
        to: "finishedGoods.scanRecords.create,finishedGoods.scanRecords.read",
      },
    ],
  },
];

const holderOf = (
  { membershipId, displayName, isSelf }: (typeof MEMBERS)[number],
  role: { _id: string; key: string; name: string; seeded: boolean },
  partly: "payslipFiles" | "bankFile" | null = null,
) => ({ membershipId, displayName, isSelf, partly, roles: [role] });

const [ALICE, BOB] = MEMBERS as [
  (typeof MEMBERS)[number],
  (typeof MEMBERS)[number],
];

const AREAS = [
  {
    area: "salaries",
    holders: [holderOf(ALICE, SEEDED_ROLE, "payslipFiles")],
    basicRolesOnly: [],
  },
  {
    area: "private",
    holders: [holderOf(ALICE, SEEDED_ROLE), holderOf(BOB, CUSTOM_ROLE)],
    basicRolesOnly: [],
  },
  { area: "warnings", holders: [], basicRolesOnly: [] },
  {
    area: "access",
    holders: [holderOf(ALICE, SEEDED_ROLE)],
    basicRolesOnly: [holderOf(BOB, CUSTOM_ROLE)],
  },
];

/** The list of everybody, and each of them on their own. */
function serveMembers(members: readonly (typeof MEMBERS)[number][]) {
  queries.set(
    getFunctionName(people.membersPage),
    ok({ status: "ready", page: members, isDone: true, continueCursor: "" }),
  );
  queries.set(
    getFunctionName(people.member),
    ({ membershipId }: { membershipId: string }) =>
      ok({
        member:
          members.find((one) => one.membershipId === membershipId) ?? null,
      }),
  );
}

function serve({ singleAdminOrg = false } = {}) {
  queries.set(getFunctionName(reach.sensitiveHolders), ok({ areas: AREAS }));
  queries.set(
    getFunctionName(reach.leaversWithRoles),
    ok({ checked: true, leavers: [] }),
  );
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
  serveMembers(MEMBERS);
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
  Object.assign(auth, { isLoading: false, isAuthenticated: true });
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
  initialTab: "who" | "roles" | "members" | "approvals" | "history" = "roles",
) {
  return renderWithIntl(
    <NavigationGuardProvider>
      <AccessScreen initialTab={initialTab} />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
}

const roleRow = (id: string) => screen.getByTestId(`access-role-row-${id}`);
const openRole = (role: { readonly _id: string }) =>
  fireEvent.click(roleRow(role._id));
/** The parts that are not HR keep the grid, behind one closed row. */
const openOtherParts = () => {
  const others = screen.getByRole("button", { name: /^Everything else/ });
  if (others.getAttribute("aria-expanded") === "false") fireEvent.click(others);
};
const editCustomRole = () => {
  openRole(CUSTOM_ROLE);
  openOtherParts();
};
const openMember = (membershipId: string) => {
  fireEvent.click(screen.getByTestId(`access-member-row-${membershipId}`));
  return screen.getByTestId("access-member-roles-sheet");
};
const level = (part: string, name: "None" | "View" | "Edit") =>
  within(screen.getByRole("radiogroup", { name: part })).getByRole("radio", {
    name,
  });

async function expectBackLeavesAccess() {
  act(() => window.history.back());
  await waitFor(() => expect(window.location.pathname).toBe("/en/dashboard"));
}

describe("AccessScreen", () => {
  it.each(["who", "members", "roles", "approvals"] as const)(
    "names a built-in role in Thai on the %s tab, never by its stored name",
    (tab) => {
      renderWithIntl(
        <NavigationGuardProvider>
          <AccessScreen initialTab={tab} />
        </NavigationGuardProvider>,
        { locale: "th" },
      );
      if (tab === "who")
        fireEvent.click(
          screen.getByRole("button", { name: /^ข้อมูลส่วนตัว/u }),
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
    queries.set(
      getFunctionName(access.listRoles),
      ok({ roles: [CUSTOM_ROLE, approver], singleAdminOrg: false }),
    );
    serveMembers([
      ALICE,
      BOB,
      {
        ...BOB,
        membershipId: "mem-all",
        scopeMode: "ORG_WIDE",
        warehouses: [],
      },
    ]);
    renderAccessScreen("members");
    const give = (membershipId: string) => {
      const sheet = openMember(membershipId);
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
    expect(some.queryByText(/Opens/u)).toBeNull();
    // It warns; the administrator may still widen the workplaces afterwards.
    expect(some.getByTestId("access-member-save-roles")).toBeEnabled();
    fireEvent.click(some.getByRole("button", { name: "Cancel" }));
    const all = give("mem-all");
    expect(all.queryByTestId("access-member-payroll-scope")).toBeNull();
    expect(all.getByText(/Opens/u)).toBeVisible();
  });

  it("marks on a person only what their workplaces let their roles open", () => {
    const officer = {
      ...SEEDED_ROLE,
      _id: "role-officer",
      key: "PAYROLL_OFFICER",
      permissionCodes: [CODE.hrPayroll.read, CODE.hrPrivate.read],
    };
    const holding = (membershipId: string, more: object) => ({
      ...BOB,
      membershipId,
      roleIds: [officer._id],
      ...more,
    });
    queries.set(
      getFunctionName(access.listRoles),
      ok({ roles: [officer], singleAdminOrg: false }),
    );
    serveMembers([
      holding("mem-all", { scopeMode: "ORG_WIDE", warehouses: [] }),
      holding("mem-some", {}),
      holding("mem-none", { warehouses: [] }),
    ]);
    renderAccessScreen("members");
    const marks = (membershipId: string) =>
      within(screen.getByTestId(`access-member-row-${membershipId}`))
        .queryAllByRole("img")
        .map((mark) => mark.getAttribute("aria-label"));
    expect(marks("mem-all")).toEqual(["Salaries", "Private details"]);
    expect(marks("mem-some")).toEqual(["Private details"]);
    expect(marks("mem-none")).toEqual([]);
  });

  it("keeps Chat and Staff LINE hidden without the entitlement", () => {
    renderAccessScreen();
    editCustomRole();
    expect(screen.queryByRole("columnheader", { name: "Chat" })).toBeNull();
    expect(screen.queryByText("Staff LINE")).toBeNull();
    expect(screen.queryByText("Chat")).toBeNull();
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
    openRole(SEEDED_ROLE);
    expect(
      within(screen.getByTestId("access-hr-area-hrTeamReview")).getByText(
        "Ask and do",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    openOtherParts();
    expect(screen.getByRole("columnheader", { name: "Chat" })).toBeVisible();
    expect(screen.getByText("Staff LINE")).toBeVisible();
    expect(
      within(screen.getByTestId("role-grid-row-customers")).getByText(
        "Not in chat",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
    editCustomRole();
    const label = "Chat on Their team's time and leave";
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
    expect(screen.getByRole("button", { name: "Archive" })).toBeDisabled();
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

  it("asks for nothing before sign-in is ready after a hard load, then shows the page", () => {
    Object.assign(auth, { isLoading: true, isAuthenticated: false });
    let authChanged!: () => void;
    function Page() {
      const [, again] = useReducer((count: number) => count + 1, 0);
      authChanged = again;
      return <AccessScreen />;
    }
    // A read sent now would throw and replace the page with its error.
    renderWithIntl(
      <NavigationGuardProvider>
        <Page />
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    expect(screen.getByTestId("access-screen-loading")).toBeVisible();
    // Convex has settled but still has no token: the same wait.
    auth.isLoading = false;
    act(authChanged);
    expect(screen.getByTestId("access-screen-loading")).toBeVisible();
    auth.isAuthenticated = true;
    act(authChanged);
    expect(screen.getByTestId("access-area-salaries")).toBeVisible();
  });

  describe("Roles tab — built-in vs custom lifecycle (E2.1, E2.2)", () => {
    it("offers only Copy and change on a built-in role, and the choices, Copy and Archive on a custom one", async () => {
      renderAccessScreen();

      expect(roleRow(CUSTOM_ROLE._id)).toHaveTextContent("3 members");
      expect(
        within(roleRow(SEEDED_ROLE._id)).getByRole("img", {
          name: "Giving access",
        }),
      ).toBeVisible();
      expect(within(roleRow(CUSTOM_ROLE._id)).queryByRole("img")).toBeNull();

      openRole(SEEDED_ROLE);
      expect(screen.getByRole("heading", { name: ADMIN_LABEL })).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Copy and change" }),
      ).toBeVisible();
      expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
      expect(screen.queryByTestId("access-save-role-cells")).toBeNull();
      openOtherParts();
      expect(screen.queryByRole("radio")).toBeNull();
      for (const box of screen.getAllByRole("checkbox"))
        expect(box).toBeDisabled();

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
      editCustomRole();
      expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Archive" })).toBeVisible();
      expect(screen.getByTestId("access-save-role-cells")).toBeDisabled();
    });

    it("supports Create, Copy and change, Edit cells, and Archive showing affected member count", async () => {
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

      // The new role opens to be filled in; Back leads to the list.
      expect(await screen.findByText("Opening the role...")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(roleRow(SEEDED_ROLE._id)).toBeVisible());

      // 2. Copy a built-in role
      openRole(SEEDED_ROLE);
      fireEvent.click(screen.getByRole("button", { name: "Copy and change" }));
      const dupDialog = screen.getByTestId("access-duplicate-role-dialog");
      expect(within(dupDialog).getByLabelText(/Role name/)).toHaveValue(
        `${ADMIN_LABEL} (copy)`,
      );
      // The copy gives access too, which a second administrator agrees to.
      expect(
        within(dupDialog).getByTestId("access-opens-note"),
      ).toHaveTextContent(
        "Can give access to others.A second admin must agree.",
      );
      fireEvent.change(within(dupDialog).getByLabelText(/Role name/), {
        target: { value: "Custom Admin Copy" },
      });
      fireEvent.click(within(dupDialog).getByRole("button", { name: "Copy" }));
      await waitFor(() =>
        expect(duplicateRole).toHaveBeenCalledWith({
          sourceRoleId: SEEDED_ROLE._id,
          name: "Custom Admin Copy",
          // Not the stored description, which is English for everybody.
          description: "",
          requestId: expect.any(String),
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-duplicate-role-dialog"),
        ).not.toBeInTheDocument(),
      );

      // 3. Edit custom role cells
      expect(await screen.findByText("Opening the role...")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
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
          fromCodes: CUSTOM_ROLE.permissionCodes,
        }),
      );

      expect(await screen.findByText("Saved")).toBeVisible();

      // 4. Archive custom role showing affected member count (3 members)
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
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
      // The list is back, and one more Back leaves the page.
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
      await expectBackLeavesAccess();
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

      openRole(CUSTOM_ROLE);
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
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

    it("asks a second administrator when adding Permanent Delete, and says so before and after", async () => {
      const updateRoleCells = expectWrite(
        access.updateRoleCells,
        pendingApproval,
      );
      renderAccessScreen();

      editCustomRole();
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Delete on Scanned records" }),
      );
      expect(screen.getByTestId("access-opens-note")).toHaveTextContent(
        "A second admin must agree.",
      );
      const ask = screen.getByTestId("access-save-role-cells");
      expect(ask).toHaveTextContent("Ask");
      fireEvent.click(ask);

      expect(
        await screen.findByText("Sent. A second admin has 48 hours to agree."),
      ).toBeVisible();
      expect(updateRoleCells).toHaveBeenCalledWith({
        roleId: CUSTOM_ROLE._id,
        permissionCodes: expect.arrayContaining([CODE.scanRecords.delete]),
        requestId: expect.any(String),
        fromCodes: CUSTOM_ROLE.permissionCodes,
      });
    });

    it("requires explicit typed confirmation before passing confirmSingleAdmin in a single-admin org (Q4)", async () => {
      serve({ singleAdminOrg: true });
      const updateRoleCells = expectWrite(access.updateRoleCells);
      renderAccessScreen();

      editCustomRole();
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Delete on Scanned records" }),
      );
      // Nobody else can agree, so it is not called asking.
      const save = screen.getByTestId("access-save-role-cells");
      expect(save).toHaveTextContent("Save");
      fireEvent.click(save);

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
          fromCodes: CUSTOM_ROLE.permissionCodes,
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-single-admin-confirm-dialog"),
        ).not.toBeInTheDocument(),
      );
      act(() => window.history.back());
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
      await expectBackLeavesAccess();
    });

    it("lets a single admin copy a role with sensitive permissions by typing the word", async () => {
      serve({ singleAdminOrg: true });
      const duplicateRole = expectWrite(
        access.duplicateRole,
        applied({ roleId: "role-copy" }),
      );
      renderAccessScreen();
      openRole(SEEDED_ROLE);
      fireEvent.click(screen.getByRole("button", { name: "Copy and change" }));
      const dialog = within(screen.getByTestId("access-duplicate-role-dialog"));
      const copy = dialog.getByRole("button", { name: "Copy" });
      expect(copy).toBeDisabled();
      fireEvent.change(dialog.getByLabelText(/Confirmation phrase/), {
        target: { value: "CONFIRM" },
      });
      fireEvent.click(copy);
      await waitFor(() =>
        expect(duplicateRole).toHaveBeenCalledWith(
          expect.objectContaining({ confirmSingleAdmin: true }),
        ),
      );
    });
  });

  describe("HR parts of a role — None, View, Edit", () => {
    it("says that a role opens every salary before it is saved, and asks", async () => {
      const updateRoleCells = expectWrite(
        access.updateRoleCells,
        pendingApproval,
      );
      renderAccessScreen();
      openRole(CUSTOM_ROLE);
      const save = screen.getByTestId("access-save-role-cells");
      expect(level("Salaries", "None")).toBeChecked();
      expect(save).toHaveTextContent("Save");

      fireEvent.click(level("Salaries", "View"));
      expect(screen.getByTestId("access-opens-note")).toHaveTextContent(
        "Opens every salary.A second admin must agree.",
      );
      expect(save).toHaveTextContent("Ask");

      // Going back to what is saved takes the warning away.
      fireEvent.click(level("Salaries", "None"));
      expect(save).toHaveTextContent("Save");
      expect(save).toBeDisabled();

      fireEvent.click(level("Salaries", "Edit"));
      fireEvent.click(save);
      await waitFor(() =>
        expect(updateRoleCells).toHaveBeenCalledWith({
          roleId: CUSTOM_ROLE._id,
          permissionCodes: [
            ...CUSTOM_ROLE.permissionCodes,
            CODE.hrPayroll.read,
            CODE.hrPayroll.update,
          ],
          requestId: expect.any(String),
          fromCodes: CUSTOM_ROLE.permissionCodes,
        }),
      );
    });

    it("says that payslip files show pay, which needs no second administrator", () => {
      renderAccessScreen();
      openRole(CUSTOM_ROLE);
      fireEvent.click(level("Payslip files", "Edit"));
      const note = screen.getByTestId("access-opens-note");
      expect(note).toHaveTextContent("Opens payslip files, which show pay.");
      expect(note).not.toHaveTextContent("second admin");
      expect(screen.getByTestId("access-save-role-cells")).toHaveTextContent(
        "Save",
      );
    });

    it("offers only the choices the part has, and ticks for the rest", () => {
      renderAccessScreen();
      openRole(CUSTOM_ROLE);
      const names = (part: string) =>
        within(screen.getByRole("radiogroup", { name: part }))
          .getAllByRole("radio")
          .map((radio) => radio.getAttribute("aria-label"));
      expect(names("Own HR page")).toEqual(["None", "View"]);
      expect(names("Warnings")).toEqual(["None", "Edit"]);
      expect(names("Private details")).toEqual(["None", "View", "Edit"]);
      expect(
        screen.queryByRole("radiogroup", { name: "Month end" }),
      ).toBeNull();

      // Approving pay needs seeing it.
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Approve on Salaries" }),
      );
      expect(level("Salaries", "View")).toBeChecked();
      // None takes everything of the row away, the tick too.
      fireEvent.click(level("Salaries", "None"));
      expect(
        screen.getByRole("checkbox", { name: "Approve on Salaries" }),
      ).not.toBeChecked();
    });

    it("shows on a built-in role only what it opens", () => {
      queries.set(
        getFunctionName(access.listRoles),
        ok({
          roles: [
            {
              ...SEEDED_ROLE,
              key: "PAYROLL_APPROVER",
              permissionCodes: [
                CODE.hrSelfService.read,
                CODE.hrPayroll.read,
                CODE.hrPayroll.approve,
              ],
            },
          ],
          singleAdminOrg: false,
        }),
      );
      renderAccessScreen();
      openRole(SEEDED_ROLE);
      expect(
        screen.getAllByTestId(/^access-hr-area-/).map((row) => row.textContent),
      ).toEqual(["Own HR pageView", "SalariesViewApprove"]);
    });
  });

  describe("Who can see — the first tab", () => {
    const area = (key: string) => screen.getByTestId(`access-area-${key}`);

    it("opens first and answers the four questions at a glance", () => {
      renderAccessScreen("who");
      expect(screen.getByRole("tab", { name: "Who can see" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(area("salaries")).toHaveTextContent(
        "SalariesYou (payslip files)1 person",
      );
      expect(area("private")).toHaveTextContent(
        "Private detailsYou · Clerk B.2 people",
      );
      expect(area("warnings")).toHaveTextContent("WarningsNobody0 people");
      // Whoever gives only Staff and Team lead is not counted here.
      expect(area("access")).toHaveTextContent("Giving accessYou1 person");
      expect(within(area("warnings")).getByRole("button")).toBeDisabled();
    });

    it("is the tab the page opens on", () => {
      renderWithIntl(
        <NavigationGuardProvider>
          <AccessScreen />
        </NavigationGuardProvider>,
        { locale: "en" },
      );
      expect(area("salaries")).toBeVisible();
    });

    it("opens a line to the people, the roles behind it and their roles", async () => {
      renderAccessScreen("who");
      const line = within(area("access")).getByRole("button");
      expect(line).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(line);
      expect(line).toHaveAttribute("aria-expanded", "true");
      const bob = within(area("access")).getByRole("button", {
        name: /^Clerk Bob/,
      });
      expect(bob).toHaveTextContent(
        "Staff and Team lead only · Warehouse Clerk",
      );
      fireEvent.click(bob);
      const sheet = screen.getByTestId("access-member-roles-sheet");
      expect(
        within(sheet).getByRole("checkbox", { name: CUSTOM_ROLE.name }),
      ).toBeChecked();
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-member-roles-sheet"),
        ).not.toBeInTheDocument(),
      );
      await expectBackLeavesAccess();
    });

    const LEAVER = {
      membershipId: "mem-suda",
      displayName: "Suda Meechai",
      isSelf: false,
      lastWorkingDate: "2026-12-15",
      roles: [CUSTOM_ROLE],
      keptRoleIds: ["role-staff"],
    };

    it("says of the people who left whether it is still looking, was refused, could not compare, or found nobody", () => {
      const said = (answer: unknown) => {
        queries.set(getFunctionName(reach.leaversWithRoles), answer);
        const { unmount } = renderAccessScreen("who");
        // The four areas never wait for this list.
        expect(area("salaries")).toBeVisible();
        const text = screen.getByTestId("access-leavers").textContent;
        unmount();
        return text;
      };
      expect(said(undefined)).toBe("Looking for people who left...");
      expect(said(ok({ checked: true, leavers: [] }))).toBe(
        "Nobody who left still has access",
      );
      expect(said(ok({ checked: false, leavers: [] }))).toBe(
        "Cannot tell who has left: the organization's time zone is not supported",
      );
      const refused = said({
        ok: false,
        requestId: "R-LEAVERS-1",
        denial: { reason: "PERMISSION_DENIED" },
      });
      expect(refused).toMatch(/^People who left cannot be shown/u);
      expect(refused).toContain("R-LEAVERS-1");
    });

    it("asks once, with the role and the name, before it takes a leaver's role away", async () => {
      queries.set(
        getFunctionName(reach.leaversWithRoles),
        ok({ leavers: [LEAVER] }),
      );
      const assign = expectWrite(access.assignMemberRoles);
      renderAccessScreen("who");
      const row = screen.getByTestId("access-leaver-mem-suda");
      expect(row).toHaveTextContent("Suda M. Last day 15 Dec 2026");
      expect(row).toHaveTextContent("Warehouse Clerk must be removed by hand");

      fireEvent.click(
        within(row).getByRole("button", {
          name: "Remove access from Suda Meechai",
        }),
      );
      const ask = screen.getByRole("group", {
        name: "Remove Warehouse Clerk from Suda M.?",
      });
      // The safe answer has the focus, and it brings the first button back.
      const cancel = within(ask).getByRole("button", { name: "Cancel" });
      expect(cancel).toHaveFocus();
      fireEvent.click(cancel);
      expect(assign).not.toHaveBeenCalled();
      const first = within(row).getByRole("button", {
        name: "Remove access from Suda Meechai",
      });
      expect(first).toHaveFocus();

      fireEvent.click(first);
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      expect(await screen.findByText("Access removed")).toBeVisible();
      // What HR takes away by itself stays.
      expect(assign).toHaveBeenCalledExactlyOnceWith({
        membershipId: "mem-suda",
        roleIds: ["role-staff"],
        fromRoleIds: [CUSTOM_ROLE._id, "role-staff"],
        requestId: expect.any(String),
      });
      await expectBackLeavesAccess();
    });

    it("keeps the question open with the refusal, and offers no removal on oneself", async () => {
      queries.set(
        getFunctionName(reach.leaversWithRoles),
        ok({
          leavers: [
            LEAVER,
            { ...LEAVER, membershipId: "mem-self", isSelf: true },
          ],
        }),
      );
      expectWrite(access.assignMemberRoles, {
        ok: true,
        requestId: "req-last",
        value: {
          ok: false,
          code: "LAST_ACCESS_ADMINISTRATOR",
          field: "roleIds",
        },
      });
      renderAccessScreen("who");
      const own = screen.getByTestId("access-leaver-mem-self");
      expect(within(own).queryByRole("button")).toBeNull();
      expect(own).toHaveTextContent("Another administrator must remove it.");

      const row = screen.getByTestId("access-leaver-mem-suda");
      fireEvent.click(within(row).getByRole("button"));
      fireEvent.click(within(row).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(row).toHaveTextContent("req-last"));
      expect(within(row).getByRole("button", { name: "Remove" })).toBeVisible();
    });

    it("only shows the answer to somebody who may not change access", () => {
      queries.set(
        getFunctionName(access.getMyEffectiveGrants),
        ok({
          grantedCodes: [CODE.accessAdministration.read],
          canManageAccess: false,
        }),
      );
      queries.set(
        getFunctionName(reach.leaversWithRoles),
        ok({ leavers: [LEAVER] }),
      );
      renderAccessScreen("who");
      const row = screen.getByTestId("access-leaver-mem-suda");
      expect(within(row).queryByRole("button")).toBeNull();
      fireEvent.click(within(area("private")).getByRole("button"));
      fireEvent.click(
        within(area("private")).getByRole("button", { name: /^Clerk Bob/ }),
      );
      const sheet = within(screen.getByTestId("access-member-roles-sheet"));
      expect(sheet.queryByRole("checkbox")).toBeNull();
      expect(sheet.queryByTestId("access-member-save-roles")).toBeNull();
      expect(sheet.getByText(CUSTOM_ROLE.name)).toBeVisible();
    });
  });

  describe("Members tab — warehouse scope alongside roles & self-assignment block (E2.3, Q3, Q6)", () => {
    it("displays warehouse scope alongside roles, blocks self-assignment, and saves role assignments via Sheet", async () => {
      const assignMemberRoles = expectWrite(access.assignMemberRoles);
      renderAccessScreen("members");

      // Every workplace is the usual case, so only fewer are listed.
      expect(screen.queryByTestId("access-member-scope-mem-self")).toBeNull();
      const bobRow = screen.getByTestId("access-member-row-mem-bob");
      expect(
        within(bobRow).getByTestId("access-member-scope-mem-bob"),
      ).toHaveTextContent("BN · RY");
      expect(bobRow).toHaveTextContent(CUSTOM_ROLE.name);
      expect(
        within(screen.getByTestId("access-member-row-mem-self")).getByRole(
          "img",
          { name: "Giving access" },
        ),
      ).toBeVisible();

      // One's own roles are shown, and only another administrator changes them.
      const own = openMember("mem-self");
      expect(own).toHaveTextContent(
        "Another administrator changes your roles.",
      );
      expect(within(own).getByText(ADMIN_LABEL)).toBeVisible();
      expect(within(own).queryByRole("checkbox")).toBeNull();
      expect(within(own).queryByTestId("access-member-save-roles")).toBeNull();
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          screen.queryByTestId("access-member-roles-sheet"),
        ).not.toBeInTheDocument(),
      );

      const sheet = openMember("mem-bob");
      expect(sheet).toBeVisible();
      expect(sheet).toHaveTextContent("BN Bang Na · RY Rayong");
      expect(
        within(sheet).getByTestId("access-member-save-roles"),
      ).toBeDisabled();

      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: ADMIN_LABEL }),
      );
      fireEvent.click(within(sheet).getByTestId("access-member-save-roles"));

      await waitFor(() =>
        expect(assignMemberRoles).toHaveBeenCalledWith({
          membershipId: "mem-bob",
          roleIds: [CUSTOM_ROLE._id, SEEDED_ROLE._id],
          requestId: expect.any(String),
          fromRoleIds: [CUSTOM_ROLE._id],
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
      const sheet = openMember("mem-bob");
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
      expect(within(sheet).getByTestId("access-opens-note")).toHaveTextContent(
        "Can give access to others.A second admin must agree.",
      );
      const ask = within(sheet).getByTestId("access-member-save-roles");
      expect(ask).toHaveTextContent("Ask");
      fireEvent.click(ask);

      expect(
        await screen.findByTestId("access-member-pending-approval-banner"),
      ).toHaveTextContent("A second admin has 48 hours to agree.");
      expect(assignMemberRoles).toHaveBeenCalledWith({
        membershipId: "mem-bob",
        roleIds: [CUSTOM_ROLE._id, SEEDED_ROLE._id],
        requestId: expect.any(String),
        fromRoleIds: [CUSTOM_ROLE._id],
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
          fromRoleIds: [CUSTOM_ROLE._id],
        }),
      );
    });
  });

  it("leads whoever has HR to everything that waits for them", () => {
    const link = () =>
      screen.queryByRole("link", {
        name: "See everything that waits for you",
      });
    const first = renderAccessScreen("approvals");
    expect(link()).toBeNull();
    first.unmount();
    hr.permissions = ["hr.self.access"];
    renderAccessScreen("approvals");
    expect(link()).toHaveAttribute("href", "/hr/approvals");
    hr.permissions = [];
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
      // What agreeing opens, in words and never as a code.
      expect(otherRequestRow).toHaveTextContent(
        "Can give access to others.Access administration: Update",
      );
      expect(otherRequestRow).not.toHaveTextContent(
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

    it("renders an ordered list of audit entries and says in words what a role gained and lost", () => {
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
      expect(item).toHaveTextContent("AddedScanned records: Create");
      expect(item).toHaveTextContent("Taken awaySalaries: Read");
      expect(item).not.toHaveTextContent("scanRecords");
    });
  });

  describe("Back navigation & dirty draft guard", () => {
    it("dismisses the Members Sheet on browser Back before leaving /access", async () => {
      renderAccessScreen("members");

      expect(openMember("mem-bob")).toBeVisible();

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

    it("opens a new role over the list, so Back leads there and the next leaves /access", async () => {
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
      expect(await screen.findByText("Opening the role...")).toBeVisible();
      act(() => window.history.back());
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
      expect(window.location.pathname).toBe("/en/access");

      await expectBackLeavesAccess();
    });

    it("leads Back from a role to the list, by the header and by the browser", async () => {
      renderAccessScreen();
      for (const back of [
        () => fireEvent.click(screen.getByRole("button", { name: "Back" })),
        () => act(() => window.history.back()),
      ]) {
        openRole(CUSTOM_ROLE);
        expect(
          screen.getByRole("heading", { name: CUSTOM_ROLE.name }),
        ).toBeVisible();
        back();
        await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
        expect(window.location.pathname).toBe("/en/access");
        expect(screen.getByRole("tab", { name: "Roles" })).toHaveAttribute(
          "aria-selected",
          "true",
        );
      }
      await expectBackLeavesAccess();
    });

    it("asks before Back discards unsaved choices, and keeps them when told to", async () => {
      renderAccessScreen();
      openRole(CUSTOM_ROLE);
      fireEvent.click(level("Shifts", "Edit"));
      const prompt = "Discard unsaved role permission edits?";

      for (const back of [
        () => fireEvent.click(screen.getByRole("button", { name: "Back" })),
        () => act(() => window.history.back()),
      ]) {
        back();
        expect(await screen.findByText(prompt)).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
        await waitFor(() =>
          expect(screen.queryByText(prompt)).not.toBeInTheDocument(),
        );
        expect(level("Shifts", "Edit")).toBeChecked();
      }

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await screen.findByText(prompt);
      const buttons = screen.getAllByRole("button", {
        name: "Discard changes",
      });
      fireEvent.click(buttons.at(-1)!);
      await waitFor(() => expect(roleRow(CUSTOM_ROLE._id)).toBeVisible());
      openRole(CUSTOM_ROLE);
      expect(level("Shifts", "None")).toBeChecked();
    });
  });
});
