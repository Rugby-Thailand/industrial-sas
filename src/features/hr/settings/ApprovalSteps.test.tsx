import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  flows: {} as Record<string, unknown[]>,
  save: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: { kind?: string } | "skip",
  ) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "hr/approvalFlows:flows")
      return {
        ok: true,
        requestId: "q",
        value: state.flows[args.kind!] ?? [],
      };
    return {
      ok: true,
      requestId: "q",
      value: {
        ok: true,
        items:
          name === "hr/org:departmentOptions"
            ? [{ id: "d1", name: "Warehouse", status: "ACTIVE" }]
            : name === "hr/org:levelOptions"
              ? [{ id: "l1", name: "Manager", status: "ACTIVE" }]
              : name === "hr/setup:memberOptions"
                ? [{ userId: "u1", displayName: "Kanya" }]
                : [],
      },
    };
  },
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    permissions: ["hr.admin.manage"],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { ApprovalSteps } from "./ApprovalSteps";

const saved = { ok: true, value: { written: true, documentId: "f1" } };
const flow = (
  departmentKey: string,
  nodes: readonly object[],
  more: object = {},
) => ({ departmentKey, nodes, active: true, version: 3, ...more });
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <ApprovalSteps />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
const radio = (name: string) => screen.getByRole("radio", { name });
const saveButton = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveApprovalFlow, state.save);
  sessionStorage.clear();
  state.flows = {};
  state.save.mockResolvedValue(saved);
  window.history.replaceState(null, "", "/en/hr/settings?section=approvals");
});

it("shows all eight kinds, and the team lead where nothing was set", () => {
  state.flows = {
    EXPENSE: [flow("*", [{ type: "SUPERVISOR" }, { type: "HR" }])],
  };
  show();
  expect(
    screen.getAllByRole("rowheader").map((cell) => cell.textContent),
  ).toEqual([
    "Leave",
    "OT",
    "Off-site",
    "Swap shift",
    "Change shift",
    "Move holiday",
    "Expense",
    "Advance",
  ]);
  expect(radio("OT: Team lead")).toBeChecked();
  expect(radio("Expense: Lead, then HR")).toBeChecked();
  expect(saveButton()).toBeDisabled();
});

it("sends one save for each changed row and none for the rest", async () => {
  state.flows = { EXPENSE: [flow("*", [{ type: "HR" }])] };
  show();
  fireEvent.click(radio("OT: Lead, then HR"));
  fireEvent.click(radio("Expense: Team lead"));
  fireEvent.click(radio("Leave: HR"));
  fireEvent.click(radio("Leave: Team lead"));
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
  expect(
    state.save.mock.calls.map(([args]) => {
      const { requestId: _id, ...rest } = args as Record<string, unknown>;
      return rest;
    }),
  ).toEqual([
    {
      kind: "OVERTIME",
      nodes: [{ type: "SUPERVISOR" }, { type: "HR" }],
      active: true,
      expectedVersion: 0,
    },
    {
      kind: "EXPENSE",
      nodes: [{ type: "SUPERVISOR" }],
      active: true,
      expectedVersion: 3,
    },
  ]);
  expect(await screen.findByText("Saved")).toBeVisible();
});

it("shows other steps as Custom, chooses no column for them and never sends them back changed", async () => {
  const own = [
    { type: "DEPARTMENT_MANAGER" },
    { type: "LEVEL", levelId: "l1" },
    { type: "HR" },
  ];
  state.flows = { OVERTIME: [flow("*", own)] };
  show();
  const row = screen.getAllByRole("row")[2]!;
  expect(row).toHaveTextContent("OTCustom");
  for (const item of within(row).getAllByRole("radio"))
    expect(item).not.toBeChecked();
  fireEvent.click(radio("Leave: HR"));
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({ kind: "LEAVE" });
});

it("builds longer steps in order, and keeps one for leave", async () => {
  show();
  fireEvent.click(
    screen.getByRole("button", { name: "Leave: set your own steps" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Leave" });
  expect(
    within(dialog).getByRole("button", { name: "Remove step 1" }),
  ).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Add a step" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Add a step" }));
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Remove step 1" }),
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    kind: "LEAVE",
    nodes: [{ type: "HR" }, { type: "HR" }],
  });
});

it("lets one department differ, and follow everybody again", async () => {
  state.flows = {
    OVERTIME: [
      flow("*", [{ type: "HR" }]),
      flow("d1", [{ type: "SUPERVISOR" }], { version: 7 }),
    ],
    LEAVE: [flow("*", [{ type: "HR" }])],
  };
  show();
  fireEvent.click(screen.getByRole("tab", { name: "Warehouse" }));
  expect(radio("OT: Team lead")).toBeChecked();
  // Not set here: the general answer, said as such.
  expect(radio("Leave: HR, same as all departments")).toBeChecked();
  fireEvent.click(radio("Leave: Team lead"));
  fireEvent.click(
    screen.getByRole("button", { name: "OT: same as all departments" }),
  );
  expect(radio("OT: HR, same as all departments")).toBeChecked();
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
  const sent = state.save.mock.calls.map(
    ([args]) => args as Record<string, unknown>,
  );
  expect(sent[0]).toMatchObject({
    kind: "LEAVE",
    departmentId: "d1",
    nodes: [{ type: "SUPERVISOR" }],
    active: true,
    expectedVersion: 0,
  });
  expect(sent[1]).toMatchObject({
    kind: "OVERTIME",
    departmentId: "d1",
    active: false,
    expectedVersion: 7,
  });
});

it("asks before unsaved steps are left for another department", async () => {
  show();
  fireEvent.click(radio("OT: HR"));
  act(() => {
    fireEvent.click(screen.getByRole("tab", { name: "Warehouse" }));
  });
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("tab", { name: "All departments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(radio("OT: HR")).toBeChecked();
});

it("keeps a refused row and its reason, and saves over the newer version next", async () => {
  state.flows = { OVERTIME: [flow("*", [{ type: "HR" }])] };
  state.save.mockResolvedValueOnce({
    ok: true,
    value: { written: false, error: { code: "VERSION_CONFLICT" } },
  });
  show();
  fireEvent.click(radio("OT: Team lead"));
  state.flows = {
    OVERTIME: [flow("*", [{ type: "HR" }], { version: 4 })],
  };
  fireEvent.click(saveButton());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This changed while you were editing",
  );
  // The reason shows a moment before the row lets go of the old version.
  await act(async () => {});
  expect(radio("OT: Team lead")).toBeChecked();
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
  expect(
    state.save.mock.calls.map(
      ([args]) => (args as { expectedVersion: number }).expectedVersion,
    ),
  ).toEqual([3, 4]);
});
