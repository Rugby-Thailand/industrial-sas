import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = (args: Record<string, unknown>) => unknown;
const server = vi.hoisted(() => new Map<string, unknown>());
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : (server.get(getFunctionName(ref)) as Answer | undefined)?.(
          args as Record<string, unknown>,
        ),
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
import { clearCursorPositions } from "@/hooks/useCursorPagination";

import { api } from "../../../convex/_generated/api";
import { AccessScreen } from "./AccessScreen";

const { roles, reach, members } = api.authorization;
const ok = (value: unknown) => ({ ok: true, requestId: "R-Q", value });
const answer = (
  reference: Parameters<typeof getFunctionName>[0],
  from: Answer,
) => server.set(getFunctionName(reference), from);

const ROLE = {
  _id: "role-clerk",
  key: "clerk",
  name: "Clerk",
  description: null,
  status: "ACTIVE",
  seeded: false,
  memberCount: 1,
  permissionCodes: [],
  pendingAddedCodes: [],
};
/** 130 people, as the server orders them: by name. */
const PEOPLE = Array.from({ length: 130 }, (_, index) => ({
  membershipId: `mem-${index + 1}`,
  displayName: `Person ${String(index + 1).padStart(3, "0")}`,
  status: "ACTIVE",
  isSelf: false,
  scopeMode: "ORG_WIDE",
  warehouses: [],
  roleIds: [ROLE._id],
  pendingRoleIds: [],
}));
const LAST = PEOPLE.at(-1)!;

/** Pages of 50, and a search over everybody, as the server answers. */
const page: Answer = ({ search = "", cursor = "0" }) => {
  const found = PEOPLE.filter(({ displayName }) =>
    displayName.toLowerCase().includes(String(search).toLowerCase()),
  );
  const start = Number(cursor);
  return ok({
    status: "ready",
    page: found.slice(start, start + 50),
    isDone: found.length <= start + 50,
    continueCursor: String(start + 50),
  });
};

beforeEach(() => {
  server.clear();
  clearCursorPositions();
  answer(roles.getMyEffectiveGrants, () =>
    ok({ grantedCodes: [], canManageAccess: true }),
  );
  answer(roles.listRoles, () => ok({ roles: [ROLE], singleAdminOrg: false }));
  answer(roles.listPendingApprovals, () => ok({ approvals: [] }));
  answer(reach.sensitiveHolders, () =>
    ok({
      areas: [
        {
          area: "salaries",
          holders: [
            {
              membershipId: LAST.membershipId,
              displayName: LAST.displayName,
              isSelf: false,
              partly: null,
              roles: [ROLE],
            },
          ],
          basicRolesOnly: [],
        },
      ],
    }),
  );
  answer(reach.leaversWithRoles, () => ok({ checked: true, leavers: [] }));
  answer(members.membersPage, page);
  answer(members.member, ({ membershipId }) =>
    ok({
      member: PEOPLE.find((one) => one.membershipId === membershipId) ?? null,
    }),
  );
});

const open = (initialTab: "who" | "members") =>
  renderWithIntl(
    <NavigationGuardProvider>
      <AccessScreen initialTab={initialTab} />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
const names = () =>
  screen
    .queryAllByTestId(/^access-member-row-/u)
    .map((row) => /Person \d+/u.exec(row.textContent)?.[0]);
const search = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a person" }), {
    target: { value: text },
  });

describe("more people than a page holds", () => {
  it("leads through everybody, a page at a time", async () => {
    open("members");
    expect(names()).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()[0]).toBe("Person 051"));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(names()).toHaveLength(30));
    expect(names().at(-1)).toBe(LAST.displayName);
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(names()[0]).toBe("Person 051"));
  });

  it("finds somebody past the first page on the server, from any page", async () => {
    open("members");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    search("person 130");
    await waitFor(() => expect(names()).toEqual([LAST.displayName]));
    search("nobody");
    expect(await screen.findByText("Nobody by that name")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    await waitFor(() => expect(names()).toHaveLength(50));
    expect(names()[0]).toBe("Person 001");
  });

  it("goes on by itself while the server is still looking", async () => {
    answer(members.membersPage, (args) =>
      args.scanCursor === "further"
        ? page(args)
        : ok({
            status: "scanning",
            page: [],
            isDone: false,
            continueCursor: "",
            scanCursor: "further",
          }),
    );
    open("members");
    await waitFor(() => expect(names()).toHaveLength(50));
  });

  it("says that the list was refused, with the request", () => {
    answer(members.membersPage, () => ({
      ok: false,
      requestId: "R-LIST",
      denial: { reason: "NO_PERMISSION" },
    }));
    open("members");
    expect(screen.getByTestId("access-screen-denied")).toHaveTextContent(
      "R-LIST",
    );
  });

  it("shows no search and no pages for a handful of people", () => {
    answer(members.membersPage, () =>
      ok({
        status: "ready",
        page: PEOPLE.slice(0, 3),
        isDone: true,
        continueCursor: "",
      }),
    );
    open("members");
    expect(names()).toHaveLength(3);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });
});

describe("a person opened from who can see what", () => {
  const openLast = () => {
    open("who");
    fireEvent.click(
      within(screen.getByTestId("access-area-salaries")).getByRole("button"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(`^${LAST.displayName}`) }),
    );
    return within(screen.getByTestId("access-member-roles-sheet"));
  };

  it("loads on their own, wherever they are in the list", () => {
    // The first page of everybody is not even asked for.
    answer(members.membersPage, () => {
      throw new Error("Not needed here");
    });
    const sheet = openLast();
    expect(sheet.getByText(LAST.displayName)).toBeVisible();
    expect(sheet.getByRole("checkbox", { name: "Clerk" })).toBeChecked();
  });

  it("opens at once with the name while the rest loads", () => {
    answer(members.member, () => undefined);
    const sheet = openLast();
    expect(sheet.getByText(LAST.displayName)).toBeVisible();
    expect(sheet.getByText("Loading access data...")).toBeVisible();
    expect(sheet.queryByRole("checkbox")).toBeNull();
  });

  it("says when they are no longer a member", () => {
    answer(members.member, () => ok({ member: null }));
    expect(
      openLast().getByText("This person is no longer a member"),
    ).toBeVisible();
  });
});
