import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({ member: undefined as unknown }));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (_ref: unknown, args: unknown) =>
    args === "skip"
      ? undefined
      : { ok: true, requestId: "R-Q", value: { member: answers.member } },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/access",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrCan: () => false,
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";

import { api } from "../../../convex/_generated/api";
import { CODE } from "../../../convex/model/authorization/featureRegistry";
import type { Member, Role } from "./accessData";
import { MemberRolesSheet } from "./MemberRolesSheet";
import { RoleEditor } from "./RoleEditor";

const access = api.authorization.roles;
const refused = {
  ok: true,
  requestId: "R-CHANGED",
  value: { ok: false, code: "ACCESS_CHANGED" },
};
const applied = {
  ok: true,
  requestId: "R-OK",
  value: { ok: true, replayed: false, status: "APPLIED", approvalIds: [] },
};

const role = (
  id: string,
  name: string,
  permissionCodes: readonly string[],
): Role => ({
  _id: id as Role["_id"],
  key: id,
  name,
  description: null,
  status: "ACTIVE",
  seeded: false,
  memberCount: 1,
  permissionCodes: [...permissionCodes],
  pendingAddedCodes: [],
});

/** Renders with a way to change what the server says, as a live query does. */
function live<Value>(
  first: Value,
  render: (value: Value) => React.ReactElement,
) {
  let change: (value: Value) => void = () => undefined;
  function Live() {
    const [value, setValue] = useState(first);
    change = setValue;
    return <NavigationGuardProvider>{render(value)}</NavigationGuardProvider>;
  }
  renderWithIntl(<Live />, { locale: "en" });
  return (value: Value) => act(() => change(value));
}

const level = (part: string, name: "None" | "View" | "Edit") =>
  within(screen.getByRole("radiogroup", { name: part })).getByRole("radio", {
    name,
  });

describe("another administrator changes the role that is open", () => {
  const OPENED = [CODE.hrPeople.read, CODE.hrRequests.update];
  const open = (outcomes: readonly unknown[] = [applied]) => {
    const answers = [...outcomes];
    const save = vi.fn(async (_args: unknown) => answers.shift());
    registerTestMutation(access.updateRoleCells, save);
    const change = live(role("clerk", "Clerk", OPENED), (value) => (
      <RoleEditor
        role={value}
        staffLineEnabled={false}
        singleAdminOrg={false}
        canManage
        onCopy={() => undefined}
        onArchive={() => undefined}
      />
    ));
    return {
      save,
      change: (codes: readonly string[]) =>
        change(role("clerk", "Clerk", codes)),
    };
  };
  const press = () =>
    fireEvent.click(screen.getByTestId("access-save-role-cells"));
  const note = () => screen.queryByTestId("access-changed-meanwhile");

  it("shows what they changed, keeps one's own change and saves from what is there now", async () => {
    const { save, change } = open();
    fireEvent.click(level("Holidays", "View"));
    expect(note()).toBeNull();

    // The other took Requests away and gave Announcements.
    change([CODE.hrPeople.read, CODE.hrAnnouncements.update]);
    expect(note()).toHaveTextContent(/Somebody else just changed this role/u);
    expect(note()).toHaveTextContent(/AddedNews: /u);
    expect(note()).toHaveTextContent(/Taken away.*Requests/u);
    expect(level("Holidays", "View")).toBeChecked();

    press();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        requestId: expect.any(String),
        roleId: "clerk",
        permissionCodes: [
          CODE.hrPeople.read,
          CODE.hrAnnouncements.update,
          CODE.companyHolidays.read,
        ],
        fromCodes: [CODE.hrPeople.read, CODE.hrAnnouncements.update],
      }),
    );
    await waitFor(() => expect(note()).toBeNull());
  });

  it("keeps the change when the save is refused, says why, and saves the second time", async () => {
    const { save, change } = open([refused, applied]);
    fireEvent.click(level("Holidays", "View"));
    press();
    expect(
      await screen.findByText(/Somebody else changed this in the meantime/u),
    ).toBeVisible();
    expect(level("Holidays", "View")).toBeChecked();

    change([CODE.hrPeople.read]);
    press();
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith({
        requestId: expect.any(String),
        roleId: "clerk",
        permissionCodes: [CODE.hrPeople.read, CODE.companyHolidays.read],
        fromCodes: [CODE.hrPeople.read],
      }),
    );
    expect(await screen.findByText("Saved")).toBeVisible();
  });

  it("says nothing when one's own save comes back, or while nothing was changed", async () => {
    const { change } = open([new Promise(() => undefined)]);
    change([CODE.hrPeople.read]);
    expect(note()).toBeNull();
    fireEvent.click(level("Holidays", "View"));
    press();
    change([CODE.hrPeople.read, CODE.companyHolidays.read]);
    expect(note()).toBeNull();
  });
});

describe("another administrator changes the roles of the person that is open", () => {
  const ROLES = [
    role("one", "One", []),
    role("two", "Two", []),
    role("three", "Three", []),
  ];
  const person = (...roleIds: string[]): Member => ({
    membershipId: "mem-bob" as Member["membershipId"],
    displayName: "Clerk Bob",
    status: "ACTIVE",
    isSelf: false,
    scopeMode: "ORG_WIDE",
    warehouses: [],
    roleIds: roleIds as Member["roleIds"],
    pendingRoleIds: [],
  });

  const BOB = { membershipId: "mem-bob", displayName: "Clerk Bob" };

  it("shows what they changed and never puts back what they took away", async () => {
    const save = vi.fn(async (_args: unknown) => applied);
    registerTestMutation(access.assignMemberRoles, save);
    const change = live(person("one"), (member) => {
      answers.member = member;
      return (
        <MemberRolesSheet
          person={BOB}
          roles={ROLES}
          singleAdminOrg={false}
          canManage
          onClose={() => undefined}
          onAsked={() => undefined}
        />
      );
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Two" }));
    change(person("three"));
    const note = screen.getByTestId("access-changed-meanwhile");
    expect(note).toHaveTextContent(/Somebody else just changed these roles/u);
    expect(note).toHaveTextContent("AddedThree");
    expect(note).toHaveTextContent("Taken awayOne");
    expect(screen.getByRole("checkbox", { name: "One" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Two" })).toBeChecked();

    fireEvent.click(screen.getByTestId("access-member-save-roles"));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        requestId: expect.any(String),
        membershipId: "mem-bob",
        roleIds: ["three", "two"],
        fromRoleIds: ["three"],
      }),
    );
  });
});
