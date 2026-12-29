import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PeopleRoutes } from "@tests/fixtures/hr-people-routes";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";

// Component/caller tests of the real Employees list and person page with the
// Convex client mocked at the hook boundary. They are not browser or backend
// end-to-end tests; registered backend behavior is covered in
// tests/integration/hr-parity/03-employee-offboard.test.ts and
// tests/integration/hr-person-private.integration.test.ts.

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  args: new Map<string, unknown>(),
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
  identityKey: "org-a:user-a",
  // Another history write drops a router move that still waits for its page.
  slowRouter: false,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      state.args.set(name(reference), args);
      return state.queries.get(name(reference));
    },
    useMutation: (reference: Parameters<typeof name>[0]) => {
      const key = name(reference);
      if (!state.mutations.has(key)) state.mutations.set(key, vi.fn());
      return state.mutations.get(key);
    },
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: [
      "hr.people.read",
      "hr.people.manage",
      "hr.private.read",
      "hr.private.manage",
      "access.basicRoles.assign",
    ],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-20",
    identityKey: state.identityKey,
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
  }),
  useHrCan: () => true,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const query = useSyncExternalStore(
      (listener) => {
        window.addEventListener("app-query-state", listener);
        window.addEventListener("popstate", listener);
        return () => {
          window.removeEventListener("app-query-state", listener);
          window.removeEventListener("popstate", listener);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(query);
  },
}));
vi.mock("@/i18n/navigation", () => {
  function navigate(href: string, mode: "pushState" | "replaceState") {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  }
  const router = {
    push: (href: string) => navigate(href, "pushState"),
    replace: (href: string) => {
      if (!state.slowRouter) navigate(href, "replaceState");
    },
    back: () => window.history.back(),
    forward: () => window.history.forward(),
  };
  return {
    Link: ({
      href = "",
      onClick,
      ...props
    }: ComponentProps<"a"> & { prefetch?: unknown }) => {
      delete props.prefetch;
      return (
        <a
          {...props}
          href={`/en${href}`}
          onClick={(event) => {
            onClick?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            router.push(href);
          }}
        />
      );
    },
    useRouter: () => router,
    usePathname: () => window.location.pathname.replace(/^\/en/, ""),
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrEmployeesScreen } from "@/features/hr/EmployeesScreen";
import { HrPersonScreen } from "@/features/hr/person/PersonScreen";

const employee = {
  id: "e7",
  code: "EMP-007",
  displayName: "Somsak",
  status: "ACTIVE",
  employmentState: "ACTIVE",
  siteId: "w1",
  siteCode: "HQ",
  linkedActive: false,
  employmentStartDate: "2026-01-05",
  version: 4,
};
const former = {
  ...employee,
  id: "e8",
  code: "EMP-008",
  displayName: "Malee",
  status: "INACTIVE",
  employmentState: "RESIGNED",
  employmentEndDate: "2026-09-30",
  separation: { type: "RESIGNATION", lastWorkingDate: "2026-09-30" },
};
const query = (value: unknown) => ({ ok: true, requestId: "q", value });
const page = (rows: unknown[]) =>
  query({
    ok: true,
    status: "ready",
    page: rows,
    continueCursor: "",
    isDone: true,
  });
const saved = (documentId: string) => ({
  ok: true,
  value: { written: true, documentId, replayed: false },
});
const mutation = (reference: Parameters<typeof getFunctionName>[0]) => {
  const key = getFunctionName(reference);
  if (!state.mutations.has(key)) state.mutations.set(key, vi.fn());
  return state.mutations.get(key)!;
};
const lifecycle = (overrides: Record<string, unknown> = {}) =>
  query({
    ok: true,
    today: "2026-10-20",
    state: "ACTIVE",
    version: 4,
    employmentStartDate: "2026-01-05",
    complete: true,
    events: [],
    ...overrides,
  });

let stopTracking: () => void;
let actor = 0;
beforeEach(() => {
  state.identityKey = `org-a:user-${++actor}`;
  state.slowRouter = false;
  state.queries.clear();
  state.args.clear();
  state.mutations.clear();
  window.sessionStorage.clear();
  state.queries.set(getFunctionName(hrRefs.employeesPage), page([employee]));
  state.queries.set(
    getFunctionName(hrRefs.employee),
    query({ ok: true, employee }),
  );
  state.queries.set(getFunctionName(hrRefs.memberOptionsPage), page([]));
  state.queries.set(
    getFunctionName(hrRefs.employeeProfile),
    query({
      ok: true,
      version: 2,
      profile: { firstName: "Somsak", emergencyName: "••••" },
      masked: ["emergencyName"],
    }),
  );
  state.queries.set(
    getFunctionName(hrRefs.employeePayment),
    query({
      ok: true,
      version: 1,
      payment: {
        method: "BANK",
        bankName: "Example Bank",
        accountNumber: "•••• 7890",
      },
      masked: ["accountNumber"],
    }),
  );
  state.queries.set(getFunctionName(hrRefs.employeeLifecycle), lifecycle());
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});
afterEach(() => stopTracking());

const here = () =>
  window.location.pathname + window.location.search + window.location.hash;
const LIST = "/en/hr/employees?status=ALL#registry";
function screenAt(url = LIST) {
  window.history.pushState({}, "", url);
  const tree = () => (
    <NavigationGuardProvider>
      <PeopleRoutes List={HrEmployeesScreen} Person={HrPersonScreen} />
    </NavigationGuardProvider>
  );
  return {
    view: renderWithIntl(tree(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    }),
    tree,
  };
}
const panel = () => screen.getByRole("tabpanel");
function getButton(name: string, root = panel()) {
  return within(root).getByRole("button", { name });
}
function findButton(name: string) {
  return waitFor(() => getButton(name));
}
function queryButton(name: string, root: HTMLElement) {
  return within(root).queryByRole("button", { name });
}
function queryDialog(name?: string) {
  return screen.queryByRole("dialog", name === undefined ? {} : { name });
}
function getDialog(name?: string) {
  return screen.getByRole("dialog", name === undefined ? {} : { name });
}
function findDialog(name: string) {
  return screen.findByRole("dialog", { name });
}
function pageBack() {
  const header = screen.getByRole("main").querySelector("header");
  if (!header) throw new Error("Employee page header not found");
  return getButton("Back", header);
}
async function traverse(delta: "back" | "forward") {
  await act(async () => {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.removeEventListener("popstate", onPop);
        setTimeout(resolve, 0);
      };
      const onPop = () => finish();
      window.addEventListener("popstate", onPop, { once: true });
      setTimeout(finish, 20);
      window.history[delta]();
    });
  });
}
async function openPerson(name = "Somsak", tab?: string) {
  fireEvent.click(await screen.findByRole("link", { name: new RegExp(name) }));
  await screen.findByRole("tablist");
  if (tab !== undefined)
    fireEvent.click(screen.getByRole("tab", { name: tab }));
}
const openPrivate = () => openPerson("Somsak", "Private");
const leavePrompt = () => findDialog("Discard changes?");

it("personal details Edit -> explicit Cancel -> next Back leaves the person for the filtered list", async () => {
  screenAt();
  await openPrivate();
  const editorUrl = here();
  expect(editorUrl).toBe("/en/hr/employees/e7?tab=private");
  expect(screen.getByText("•••• 7890")).toBeVisible();
  fireEvent.click(getButton("Edit personal details"));
  const dialog = await findDialog("Personal details");
  expect(within(dialog).getByLabelText("First name")).toHaveValue("Somsak");
  fireEvent.click(getButton("Cancel", dialog));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(editorUrl));
  // The next Back leaves the person for the list with its query and hash.
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
  await waitFor(() =>
    expect(screen.queryByTestId("hr-employee-profile")).toBeNull(),
  );
  expect(mutation(hrRefs.saveEmployeeProfile)).not.toHaveBeenCalled();
});

it("a part opened on a slow connection is in the address before its form opens, and stays there after it", async () => {
  screenAt();
  await openPerson();
  state.slowRouter = true;
  fireEvent.click(screen.getByRole("tab", { name: "Private" }));
  const partUrl = "/en/hr/employees/e7?tab=private";
  expect(here()).toBe(partUrl);
  fireEvent.click(getButton("Edit personal details"));
  const dialog = await findDialog("Personal details");
  expect(new URLSearchParams(window.location.search).get("tab")).toBe(
    "private",
  );
  fireEvent.click(getButton("Cancel", dialog));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(partUrl));
  fireEvent.click(screen.getByRole("tab", { name: "Job" }));
  expect(here()).toBe("/en/hr/employees/e7");
});

it("a dirty personal-details draft asks before Cancel or native Back discard it, and Keep editing retains it", async () => {
  screenAt();
  await openPrivate();
  const editorUrl = here();
  fireEvent.click(getButton("Edit personal details"));
  const dialog = await findDialog("Personal details");
  fireEvent.change(within(dialog).getByLabelText("Nickname"), {
    target: { value: "Sak" },
  });
  await traverse("back");
  fireEvent.click(getButton("Keep editing", await leavePrompt()));
  await waitFor(() => expect(queryDialog("Discard changes?")).toBeNull());
  expect(screen.getByLabelText("Nickname")).toHaveValue("Sak");
  fireEvent.click(getButton("Cancel", getDialog("Personal details")));
  fireEvent.click(getButton("Discard changes", await leavePrompt()));
  await waitFor(() => expect(queryDialog()).toBeNull());
  // The person page underneath stays on the same tab.
  await waitFor(() => expect(here()).toBe(editorUrl));
  expect(screen.getByTestId("hr-employee-profile")).toBeVisible();
  expect(mutation(hrRefs.saveEmployeeProfile)).not.toHaveBeenCalled();
});

it("a pending contact save blocks Cancel and native Back, then the saved dialog consumes its entry before the next Back", async () => {
  let resolve: (value: unknown) => void = () => undefined;
  const save = mutation(hrRefs.saveEmployeeProfile);
  save.mockReturnValue(new Promise((done) => (resolve = done)));
  screenAt();
  await openPrivate();
  const editorUrl = here();
  fireEvent.click(getButton("Edit contact details"));
  const dialog = await findDialog("Contact and emergency contact");
  fireEvent.change(within(dialog).getByLabelText("Email"), {
    target: { value: "somsak@example.com" },
  });
  fireEvent.click(getButton("Save", dialog));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  // Only the field somebody changed is sent; the server keeps the others.
  expect(save.mock.calls[0]![0]).toEqual({
    requestId: expect.any(String),
    employeeId: "e7",
    expectedVersion: 2,
    email: "somsak@example.com",
  });
  expect(getButton("Cancel", dialog)).toBeDisabled();
  await traverse("back");
  expect(getDialog("Contact and emergency contact")).toBeVisible();
  await act(async () => resolve(saved("p1")));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(editorUrl));
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
});

it("native Back closes a clean payment editor and Forward reopens it", async () => {
  screenAt();
  await openPrivate();
  const editorUrl = here();
  fireEvent.click(getButton("Edit payment details"));
  const dialog = await findDialog("Payment details");
  // The stored number stays dots in the form too, until somebody replaces it.
  expect(within(dialog).queryByLabelText("Account number")).toBeNull();
  expect(within(dialog).getByText("•••• 7890")).toBeVisible();
  await traverse("back");
  await waitFor(() => expect(queryDialog()).toBeNull());
  expect(here()).toBe(editorUrl);
  await traverse("forward");
  expect(await findDialog("Payment details")).toBeVisible();
  fireEvent.click(getButton("Cancel", getDialog("Payment details")));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
});

const effects = (overrides: Record<string, unknown> = {}) =>
  query({
    ok: true,
    access: { ends: true, stays: 0, until: "2026-10-31" },
    team: { people: [], more: false },
    requests: { count: 0, more: false },
    answers: { count: 0, more: false },
    shifts: { count: 0, more: false },
    ...overrides,
  });
const person = (overrides: Record<string, unknown>) =>
  state.queries.set(
    getFunctionName(hrRefs.employee),
    query({ ok: true, employee: { ...employee, ...overrides } }),
  );
const LEAVING = {
  id: "plan-1",
  version: 1,
  type: "RESIGNATION",
  lastDay: "2026-10-31",
  failed: false,
};

it("enters a last day, today or ahead, after showing what happens, and consumes its dialog", async () => {
  const record = mutation(hrRefs.recordEmploymentEvent);
  record.mockResolvedValue(saved("e7"));
  state.queries.set(
    getFunctionName(hrRefs.leavingPreview),
    effects({
      team: { people: [{ id: "e8", version: 2, name: "Malee" }], more: false },
      requests: { count: 2, more: false },
      shifts: { count: 50, more: true },
    }),
  );
  screenAt();
  await openPerson();
  const editorUrl = here();
  fireEvent.click(getButton("Last day"));
  const dialog = await findDialog("Last day");
  // Today is the usual answer, and it is a working day still.
  const date = within(dialog).getByLabelText("Last working day");
  expect(date).toHaveValue("2026-10-20");
  expect(within(dialog).getByTestId("hr-leaving")).toHaveTextContent(
    "App access ends after 31 October 2026" +
      "1 person needs a new team lead" +
      "2 of their own requests have no answer yet" +
      "50+ planned shifts after that day no longer count",
  );
  fireEvent.click(getButton("Save", dialog));
  expect(
    await within(dialog).findByText("Enter a reason of 3–500 characters."),
  ).toBeVisible();
  fireEvent.change(date, { target: { value: "2028-10-20" } });
  fireEvent.change(within(dialog).getByLabelText(/Reason/), {
    target: { value: "Moved away" },
  });
  fireEvent.click(getButton("Save", dialog));
  expect(
    await within(dialog).findByText("Choose a day within a year"),
  ).toBeVisible();
  expect(record).not.toHaveBeenCalled();
  fireEvent.change(date, { target: { value: "2026-10-31" } });
  fireEvent.click(within(dialog).getByRole("radio", { name: "Termination" }));
  fireEvent.click(getButton("Save", dialog));
  await waitFor(() => expect(record).toHaveBeenCalledOnce());
  expect(record.mock.calls[0]![0]).toMatchObject({
    employeeId: "e7",
    expectedVersion: 4,
    kind: "OFFBOARD",
    separationType: "TERMINATION",
    effectiveDate: "2026-10-31",
    reason: "Moved away",
  });
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(editorUrl));
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
});

it("shows a planned last day in the list and on the page, and takes it back", async () => {
  const cancel = mutation(hrRefs.cancelPlannedChange);
  cancel.mockResolvedValue(saved("plan-1"));
  person({ leaving: LEAVING });
  state.queries.set(
    getFunctionName(hrRefs.employeesPage),
    page([{ ...employee, leaving: LEAVING }]),
  );
  state.queries.set(getFunctionName(hrRefs.leavingPreview), effects());
  screenAt();
  expect(await screen.findByText(/^Leaves 31 Oct/)).toBeVisible();
  await openPerson();
  const origin = here();
  const notice = await screen.findByTestId("hr-planned-leaving");
  expect(notice).toHaveTextContent("Last day 31 October 2026Resignation");
  // It is changed or taken back there, not entered a second time.
  expect(queryButton("Last day", panel())).toBeNull();
  fireEvent.click(getButton("Change the last day", notice));
  expect(
    within(await findDialog("Last day")).getByLabelText("Last working day"),
  ).toHaveValue("2026-10-31");
  await traverse("back");
  await waitFor(() => expect(queryDialog()).toBeNull());
  expect(here()).toBe(origin);
  fireEvent.click(getButton("Take back the last day", notice));
  const ask = await findDialog("Somsak stays?");
  fireEvent.click(getButton("They stay", ask));
  await waitFor(() =>
    expect(cancel).toHaveBeenCalledWith({
      requestId: expect.any(String),
      scheduleId: "plan-1",
      expectedVersion: 1,
    }),
  );
  await waitFor(() => expect(queryDialog()).toBeNull());
  expect(here()).toBe(origin);
});

it("says beside the date why it cannot be saved, and on the page once leave stands in the way", async () => {
  const blocked = "EMPLOYMENT_EXCLUDES_LEAVE";
  const words =
    "There is approved leave after this day. Cancel that leave first.";
  state.queries.set(
    getFunctionName(hrRefs.leavingPreview),
    effects({ blocked }),
  );
  const { view } = screenAt();
  await openPerson();
  fireEvent.click(getButton("Last day"));
  const dialog = await findDialog("Last day");
  expect(within(dialog).getByText(words)).toBeVisible();
  expect(within(dialog).getByLabelText("Last working day")).toBeInvalid();
  view.unmount();

  person({ leaving: { ...LEAVING, problem: blocked, blocked: true } });
  screenAt();
  await openPerson();
  const notice = await screen.findByTestId("hr-planned-leaving");
  expect(notice).toHaveTextContent("Last day 31 October 2026");
  expect(notice).toHaveTextContent(words);
});

it.each([
  [undefined, "The last day is taken away and nothing changes for them.", ""],
  [true, "The last day is taken away and they can use the app again.", ""],
  [
    false,
    "The last day is taken away. Their app access has ended already: give it again under Access.",
    "?tab=access",
  ],
])(
  "says what staying means for their access, and opens it when it has to be given again (%s)",
  async (accessReturns, words, tab) => {
    const cancel = mutation(hrRefs.cancelPlannedChange);
    cancel.mockImplementation(() => {
      // The page hears that it is gone before the answer is here.
      person({});
      return Promise.resolve(saved("plan-1"));
    });
    person({
      leaving: {
        ...LEAVING,
        failed: true,
        problem: "HR_PERIOD_CLOSING",
        ...(accessReturns === undefined
          ? {}
          : { accessEnded: true, accessReturns }),
      },
    });
    state.queries.set(getFunctionName(hrRefs.leavingPreview), effects());
    screenAt();
    await openPerson();
    const origin = here();
    fireEvent.click(getButton("Take back the last day"));
    const ask = await findDialog("Somsak stays?");
    expect(within(ask).getByText(words)).toBeVisible();
    fireEvent.click(getButton("They stay", ask));
    await waitFor(() => expect(queryDialog()).toBeNull());
    await waitFor(() => expect(here()).toBe(`${origin}${tab}`));
    await traverse("back");
    await waitFor(() => expect(here()).toBe(LIST));
  },
);

it("says when a last day could not be saved, and what a leader leaves behind", async () => {
  const change = mutation(hrRefs.changePeople);
  change.mockResolvedValue(saved("e8"));
  person({
    leaving: {
      ...LEAVING,
      failed: true,
      problem: "SCHEDULE_PLANNER_UNAVAILABLE",
    },
  });
  const team = {
    people: [
      { id: "e8", version: 2, name: "Malee", userId: "u8" },
      { id: "e9", version: 5, name: "Anan" },
    ],
    more: false,
  };
  state.queries.set(getFunctionName(hrRefs.leavingPreview), effects({ team }));
  state.queries.set(
    getFunctionName(hrRefs.memberOptionsPage),
    page([
      { userId: "u7", displayName: "Somsak" },
      { userId: "u8", displayName: "Malee" },
    ]),
  );
  screenAt();
  await openPerson();
  const notice = await screen.findByTestId("hr-planned-leaving");
  expect(notice).toHaveTextContent(
    "The last day 31 October 2026 was not saved",
  );
  expect(notice).toHaveTextContent("Enter it again");
  fireEvent.click(getButton("New team lead", notice));
  const dialog = await findDialog("New team lead");
  expect(getButton("Save", dialog)).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: "Malee" }));
  fireEvent.click(getButton("Save", dialog));
  // Malee takes over the others; nobody leads themselves.
  await waitFor(() => expect(change).toHaveBeenCalledOnce());
  expect(change.mock.calls[0]![0]).toMatchObject({
    employees: [{ id: "e9", expectedVersion: 5 }],
    action: { kind: "ASSIGN", supervisorUserId: "u8" },
  });
  await waitFor(() => expect(queryDialog()).toBeNull());
});

it("says that an end date alone leaves the app open", async () => {
  person({
    employmentEndDate: "2026-10-01",
    linkedActive: true,
    linkedSelfAccess: true,
  });
  screenAt();
  await openPerson();
  expect(await screen.findByText("They can still open the app")).toBeVisible();
  fireEvent.click(getButton("Enter the last day"));
  expect(
    within(await findDialog("Last day")).getByLabelText("Last working day"),
  ).toHaveValue("2026-10-01");
});

it("an offboarded employee shows its history, offers reinstatement and no second resignation", async () => {
  state.queries.set(getFunctionName(hrRefs.employeesPage), page([former]));
  state.queries.set(
    getFunctionName(hrRefs.employee),
    query({ ok: true, employee: former }),
  );
  state.queries.set(
    getFunctionName(hrRefs.employeeLifecycle),
    lifecycle({
      state: "RESIGNED",
      separation: {
        type: "RESIGNATION",
        lastWorkingDate: "2026-09-30",
        reason: "Moved away",
      },
      events: [
        {
          id: "ev1",
          type: "RESIGNED",
          effectiveDate: "2026-09-30",
          reason: "Moved away",
          recordedAt: Date.UTC(2026, 9, 1, 3),
          recordedByName: "HR Admin",
        },
      ],
    }),
  );
  screenAt();
  expect((await screen.findAllByText("Resigned")).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Last day/).length).toBeGreaterThan(0);
  await openPerson("Malee");
  const section = await screen.findByTestId("hr-employee-lifecycle");
  fireEvent.click(within(section).getByText("Lifecycle history"));
  expect(
    within(screen.getByTestId("hr-lifecycle-history")).getByText("Moved away"),
  ).toBeVisible();
  expect(queryButton("Last day", section)).toBeNull();
  fireEvent.click(getButton("Reinstate", section));
  const dialog = await findDialog("Reinstate");
  fireEvent.change(within(dialog).getByLabelText("Reinstatement date"), {
    target: { value: "2026-09-30" },
  });
  fireEvent.change(within(dialog).getByLabelText(/Reason/), {
    target: { value: "Rehired" },
  });
  fireEvent.click(getButton("Save", dialog));
  expect(await within(dialog).findByText(/Choose .* or later/)).toBeVisible();
  expect(mutation(hrRefs.recordEmploymentEvent)).not.toHaveBeenCalled();
});

it("the registry defaults to current employees and filters former employees through the URL", async () => {
  screenAt("/en/hr/employees#registry");
  await screen.findAllByText("Somsak");
  expect(
    state.args.get(getFunctionName(hrRefs.employeesPage)),
  ).not.toHaveProperty("status");
  const toolbar = screen.getByRole("group", { name: "Employee filters" });
  fireEvent.click(getButton("Employee filters", toolbar));
  const dialog = await findDialog("Employee filters");
  fireEvent.click(
    within(dialog).getByRole("radio", {
      name: "Former (resigned or terminated)",
    }),
  );
  fireEvent.click(getButton("Apply filters", dialog));
  await waitFor(() =>
    expect(state.args.get(getFunctionName(hrRefs.employeesPage))).toMatchObject(
      { status: "FORMER" },
    ),
  );
  expect(here()).toContain("status=FORMER");
  expect(here()).toContain("#registry");
});

it("a remounted person page shows the saved profile again from the server", async () => {
  const { view, tree } = screenAt();
  await openPrivate();
  const editorUrl = here();
  view.unmount();
  renderWithIntl(tree(), { locale: "en", workspace: false });
  const personal = await screen.findByTestId("hr-employee-personal");
  expect(within(personal).getByText("Somsak")).toBeVisible();
  expect(here()).toBe(editorUrl);
});

it("hardening U1 keeps dirty profile draft when another editor updates server version", async () => {
  const { view, tree } = screenAt();
  await openPrivate();
  fireEvent.click(getButton("Edit personal details"));
  const dialog = await findDialog("Personal details");
  fireEvent.change(within(dialog).getByLabelText("Nickname"), {
    target: { value: "Unsaved nickname" },
  });
  state.queries.set(
    getFunctionName(hrRefs.employeeProfile),
    query({
      ok: true,
      version: 3,
      profile: { firstName: "Somsak", email: "changed-elsewhere@example.com" },
      masked: [],
    }),
  );
  view.rerender(tree());
  expect(screen.getByLabelText("Nickname")).toHaveValue("Unsaved nickname");
});

it("hardening U2 completes original save after live query version refresh", async () => {
  let resolve: (value: unknown) => void = () => undefined;
  const save = mutation(hrRefs.saveEmployeeProfile);
  save.mockReturnValue(new Promise((done) => (resolve = done)));
  const { view, tree } = screenAt();
  await openPrivate();
  const editorUrl = here();
  fireEvent.click(getButton("Edit contact details"));
  const dialog = await findDialog("Contact and emergency contact");
  fireEvent.change(within(dialog).getByLabelText("Email"), {
    target: { value: "saved@example.com" },
  });
  fireEvent.click(getButton("Save", dialog));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  state.queries.set(
    getFunctionName(hrRefs.employeeProfile),
    query({
      ok: true,
      version: 3,
      profile: { email: "saved@example.com" },
      masked: [],
    }),
  );
  view.rerender(tree());
  await act(async () => resolve(saved("p1")));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(editorUrl));
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
});

it("hardening U3 loaded ID-only request offers status recovery with no original callback", async () => {
  screenAt();
  await openPrivate();
  // This is the exact storage record useHrWrite leaves when a response is lost;
  // a new document has no in-memory owner.command callback.
  window.sessionStorage.setItem(
    `hr-request:${state.identityKey}|employee-profile:e7:personal`,
    JSON.stringify({ version: 1, requestId: "reload-request-0001" }),
  );
  fireEvent.click(getButton("Edit personal details"));
  const dialog = await findDialog("Personal details");
  expect(getButton("Save", dialog)).toBeDisabled();
  expect(
    within(dialog).queryByText(/saved request reference could not be read/i),
  ).toBeNull();
});

const editors = [
  {
    name: "personal",
    tab: "Private",
    action: "Edit personal details",
    title: "Personal details",
    field: "Nickname",
    value: "Retained personal draft",
    ref: hrRefs.saveEmployeeProfile,
    queryRef: hrRefs.employeeProfile,
    expectedVersion: 2,
    refresh: () =>
      query({
        ok: true,
        version: 3,
        profile: { nickname: "Other editor" },
        masked: [],
      }),
  },
  {
    name: "contact",
    tab: "Private",
    action: "Edit contact details",
    title: "Contact and emergency contact",
    field: "Email",
    value: "private@example.com",
    ref: hrRefs.saveEmployeeProfile,
    queryRef: hrRefs.employeeProfile,
    expectedVersion: 2,
    refresh: () =>
      query({
        ok: true,
        version: 3,
        profile: { email: "other@example.com" },
        masked: [],
      }),
  },
  {
    name: "payment",
    tab: "Private",
    action: "Edit payment details",
    title: "Payment details",
    field: /^Bank ?\*/,
    value: "Retained private bank",
    ref: hrRefs.saveEmployeePayment,
    queryRef: hrRefs.employeePayment,
    expectedVersion: 1,
    refresh: () =>
      query({ ok: true, version: 2, payment: { method: "CASH" }, masked: [] }),
  },
  {
    name: "lifecycle",
    tab: "Job",
    action: "Last day",
    title: "Last day",
    field: /Reason/,
    value: "Retained departure reason",
    ref: hrRefs.recordEmploymentEvent,
    queryRef: hrRefs.employeeLifecycle,
    expectedVersion: 4,
    refresh: () => lifecycle({ version: 5, state: "INACTIVE" }),
  },
];

it.each(editors)(
  "$name session keeps its pending owner through query refresh, blocks Cancel/header/native Back, then consumes completion to the query/hash origin",
  async (editor) => {
    let resolve: (value: unknown) => void = () => undefined;
    const save = mutation(editor.ref);
    save.mockReturnValue(new Promise((done) => (resolve = done)));
    const { view, tree } = screenAt();
    await openPerson("Somsak", editor.tab);
    const origin = here();
    // Capture the actual page-header control before the modal hides its underlay.
    const headerBack = pageBack();
    fireEvent.click(getButton(editor.action));
    const dialog = await findDialog(editor.title);
    fireEvent.change(within(dialog).getByLabelText(editor.field), {
      target: { value: editor.value },
    });
    if (editor.name === "lifecycle")
      fireEvent.change(within(dialog).getByLabelText("Last working day"), {
        target: { value: "2026-10-19" },
      });
    fireEvent.click(getButton("Save", dialog));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    state.queries.set(getFunctionName(editor.queryRef), editor.refresh());
    if (editor.name === "lifecycle")
      state.queries.set(
        getFunctionName(hrRefs.employee),
        query({
          ok: true,
          employee: {
            ...employee,
            version: 5,
            status: "INACTIVE",
            employmentState: "RESIGNED",
            employmentEndDate: "2026-10-19",
            separation: { type: "RESIGNATION", lastWorkingDate: "2026-10-19" },
          },
        }),
      );
    view.rerender(tree());
    expect(screen.getByLabelText(editor.field)).toHaveValue(editor.value);
    expect(within(dialog).getByText(/Your draft is retained/)).toBeVisible();
    expect(getButton("Cancel", dialog)).toBeDisabled();
    fireEvent.click(getButton("Cancel", dialog));
    fireEvent.click(headerBack);
    await traverse("back");
    expect(getDialog(editor.title)).toBeVisible();
    expect(queryDialog("Discard changes?")).toBeNull();
    expect(save.mock.calls[0]![0]).toMatchObject({
      expectedVersion: editor.expectedVersion,
    });
    // Persist only identity/operation, never the private draft.
    const stored =
      Object.values(window.sessionStorage).join(" ") +
      Object.values(window.localStorage).join(" ");
    expect(stored).not.toContain(editor.value);
    expect(stored).not.toContain("1234567890");
    await act(async () => resolve(saved("e7")));
    await waitFor(() => expect(queryDialog()).toBeNull());
    await waitFor(() => expect(here()).toBe(origin));
    await traverse("back");
    await waitFor(() => expect(here()).toBe(LIST));
    await traverse("forward");
    await waitFor(() => expect(here()).toBe(origin));
    expect(queryDialog()).toBeNull();
  },
);

it("a refreshed dirty personal session survives loading and header Back, then explicit discard consumes the entry before the next Back", async () => {
  const { view, tree } = screenAt();
  await openPrivate();
  const origin = here();
  const headerBack = pageBack();
  fireEvent.click(getButton("Edit personal details"));
  fireEvent.change(screen.getByLabelText("Nickname"), {
    target: { value: "Keep this draft" },
  });
  state.queries.set(getFunctionName(hrRefs.employeeProfile), undefined);
  view.rerender(tree());
  expect(screen.getByLabelText("Nickname")).toHaveValue("Keep this draft");
  state.queries.set(
    getFunctionName(hrRefs.employeeProfile),
    query({
      ok: true,
      version: 8,
      profile: { nickname: "Another editor" },
      masked: [],
    }),
  );
  view.rerender(tree());
  fireEvent.click(headerBack);
  fireEvent.click(getButton("Keep editing", await leavePrompt()));
  await waitFor(() => expect(queryDialog("Discard changes?")).toBeNull());
  expect(screen.getByLabelText("Nickname")).toHaveValue("Keep this draft");
  fireEvent.click(getButton("Cancel", getDialog("Personal details")));
  fireEvent.click(getButton("Discard changes", await leavePrompt()));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(origin));
  await traverse("back");
  await waitFor(() => expect(here()).toBe(LIST));
});

it("Forward opens a fresh payment session after Back while a remount reads current server values", async () => {
  const { view, tree } = screenAt();
  await openPrivate();
  fireEvent.click(getButton("Edit payment details"));
  await findDialog("Payment details");
  await traverse("back");
  await waitFor(() => expect(queryDialog()).toBeNull());
  state.queries.set(
    getFunctionName(hrRefs.employeePayment),
    query({
      ok: true,
      version: 2,
      payment: {
        method: "BANK",
        bankName: "Current bank",
        accountNumber: "•••• 3210",
      },
      masked: ["accountNumber"],
    }),
  );
  view.rerender(tree());
  await traverse("forward");
  await findDialog("Payment details");
  expect(screen.getByLabelText(/^Bank ?\*/)).toHaveValue("Current bank");
  fireEvent.click(getButton("Cancel", getDialog()));
  await waitFor(() => expect(queryDialog()).toBeNull());
  view.unmount();
  renderWithIntl(tree(), { locale: "en", workspace: false });
  fireEvent.click(await findButton("Edit payment details"));
  await findDialog("Payment details");
  expect(getDialog("Payment details")).toHaveTextContent("•••• 3210");
});

it.each(["org-a:other-actor", "org-b:other-actor"])(
  "identity change to %s invalidates private sessions and an old pending result cannot close the new actor's dialog",
  async (identity) => {
    let resolve: (value: unknown) => void = () => undefined;
    mutation(hrRefs.saveEmployeeProfile).mockReturnValue(
      new Promise((done) => (resolve = done)),
    );
    const { view, tree } = screenAt();
    await openPrivate();
    fireEvent.click(getButton("Edit personal details"));
    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Old actor private draft" },
    });
    fireEvent.click(getButton("Save", getDialog()));
    await waitFor(() =>
      expect(mutation(hrRefs.saveEmployeeProfile)).toHaveBeenCalledOnce(),
    );
    state.identityKey = identity;
    state.queries.set(
      getFunctionName(hrRefs.employeeProfile),
      query({
        ok: true,
        version: 2,
        profile: { nickname: "New actor data" },
        masked: [],
      }),
    );
    view.rerender(tree());
    await waitFor(() => expect(queryDialog()).toBeNull());
    fireEvent.click(getButton("Edit personal details"));
    await findDialog("Personal details");
    expect(screen.getByLabelText("Nickname")).toHaveValue("New actor data");
    await act(async () => resolve(saved("e7")));
    expect(getDialog("Personal details")).toBeVisible();
    expect(screen.getByLabelText("Nickname")).toHaveValue("New actor data");
    expect(getButton("Cancel", getDialog())).toBeEnabled();
  },
);

const recoveryEditors = [
  {
    tab: "Private",
    action: "Edit personal details",
    title: "Personal details",
    intent: "employee-profile:e7:personal",
    operation: "hr.employee.profile.save",
  },
  {
    tab: "Private",
    action: "Edit payment details",
    title: "Payment details",
    intent: "employee-payment:e7",
    operation: "hr.employee.payment.save",
  },
  {
    tab: "Job",
    action: "Last day",
    title: "Last day",
    intent: "employee-lifecycle:e7",
    operation: "hr.employee.lifecycle",
  },
];
for (const status of ["COMMITTED", "FENCED"] as const) {
  it.each(recoveryEditors)(
    `$operation ID-only reload recovery handles ${status} with no original callback and no private payload replay`,
    async (editor) => {
      const recover = mutation(hrRefs.reconcileRequest);
      recover.mockResolvedValue({
        ok: true,
        value: { resolved: true, status },
      });
      // New document representation: only the serialized ID, no owner.command
      // ever existed for this actor/intent in this test's module lifetime.
      window.sessionStorage.setItem(
        `hr-request:${state.identityKey}|${editor.intent}`,
        JSON.stringify({
          version: 1,
          requestId: "employee-reload-request-0001",
        }),
      );
      screenAt();
      await openPerson("Somsak", editor.tab);
      fireEvent.click(getButton(editor.action));
      const dialog = await findDialog(editor.title);
      expect(getButton("Save", dialog)).toBeDisabled();
      fireEvent.click(getButton("Check", dialog));
      await waitFor(() =>
        expect(recover).toHaveBeenCalledWith({
          operation: editor.operation,
          requestId: "employee-reload-request-0001",
        }),
      );
      expect(
        await within(dialog).findByText(
          status === "COMMITTED"
            ? "It was saved last time"
            : "We do not know whether it was saved last time",
        ),
      ).toBeVisible();
      expect(getButton("Save", dialog)).toBeEnabled();
      for (const ref of [
        hrRefs.saveEmployeeProfile,
        hrRefs.saveEmployeePayment,
        hrRefs.recordEmploymentEvent,
      ])
        expect(mutation(ref)).not.toHaveBeenCalled();
      expect(
        window.sessionStorage.getItem(
          `hr-request:${state.identityKey}|${editor.intent}`,
        ),
      ).toBeNull();
      fireEvent.click(getButton("Cancel", dialog));
      await waitFor(() => expect(queryDialog()).toBeNull());
      await traverse("back");
      await waitFor(() => expect(here()).toBe(LIST));
    },
  );
}

it.each([
  {
    action: "Edit personal details",
    title: "Personal details",
    field: "Nickname",
    value: "Retained stale nickname",
    ref: hrRefs.saveEmployeeProfile,
    queryRef: hrRefs.employeeProfile,
    version: 2,
    code: "PROFILE_STALE",
    refresh: query({
      ok: true,
      version: 3,
      profile: { nickname: "Newer server value" },
      masked: [],
    }),
  },
  {
    action: "Edit payment details",
    title: "Payment details",
    field: "Account name",
    value: "Retained stale account holder",
    ref: hrRefs.saveEmployeePayment,
    queryRef: hrRefs.employeePayment,
    version: 1,
    code: "PAYMENT_STALE",
    refresh: query({
      ok: true,
      version: 2,
      payment: { method: "CASH" },
      masked: [],
    }),
  },
])(
  "independent $code response retains the pinned draft after loading and version advance without overwriting the newer snapshot",
  async (editor) => {
    let resolve: (value: unknown) => void = () => undefined;
    const save = mutation(editor.ref);
    save.mockReturnValue(new Promise((done) => (resolve = done)));
    const { view, tree } = screenAt();
    await openPrivate();
    fireEvent.click(getButton(editor.action));
    const dialog = await findDialog(editor.title);
    fireEvent.change(within(dialog).getByLabelText(editor.field), {
      target: { value: editor.value },
    });
    fireEvent.click(getButton("Save", dialog));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    state.queries.set(getFunctionName(editor.queryRef), undefined);
    view.rerender(tree());
    expect(within(dialog).getByLabelText(editor.field)).toHaveValue(
      editor.value,
    );
    expect(getButton("Cancel", dialog)).toBeDisabled();
    state.queries.set(getFunctionName(editor.queryRef), editor.refresh);
    view.rerender(tree());
    await act(async () =>
      resolve({
        ok: true,
        value: { written: false, error: { code: editor.code } },
      }),
    );
    await waitFor(() =>
      expect(within(dialog).getByTestId("hr-write-refused")).toBeVisible(),
    );
    expect(within(dialog).getByLabelText(editor.field)).toHaveValue(
      editor.value,
    );
    expect(save.mock.calls[0]![0]).toMatchObject({
      expectedVersion: editor.version,
    });
    expect(save).toHaveBeenCalledOnce();
    expect(getButton("Cancel", dialog)).toBeEnabled();
  },
);

it("independent reinstatement refusal can return to inactive employment assignment editing", async () => {
  const separated = {
    ...employee,
    status: "INACTIVE",
    employmentState: "RESIGNED",
    employmentEndDate: "2026-09-30",
    separation: { type: "RESIGNATION", lastWorkingDate: "2026-09-30" },
  };
  state.queries.set(
    getFunctionName(hrRefs.employee),
    query({ ok: true, employee: separated }),
  );
  state.queries.set(
    getFunctionName(hrRefs.employeeLifecycle),
    lifecycle({
      state: "RESIGNED",
      separation: {
        type: "RESIGNATION",
        lastWorkingDate: "2026-09-30",
        reason: "Earlier departure",
      },
    }),
  );
  state.queries.set(
    getFunctionName(hrRefs.departmentOptions),
    query({ items: [{ id: "d1", name: "Sales", status: "ACTIVE" }] }),
  );
  state.queries.set(
    getFunctionName(hrRefs.positionOptions),
    query({ items: [{ id: "p1", name: "Staff", status: "ACTIVE" }] }),
  );
  mutation(hrRefs.recordEmploymentEvent).mockResolvedValue({
    ok: true,
    value: {
      written: false,
      error: { code: "DEPARTMENT_REQUIRED", field: "departmentId" },
    },
  });
  screenAt();
  await openPerson();
  const editorUrl = here();
  fireEvent.click(getButton("Reinstate"));
  const dialog = await findDialog("Reinstate");
  expect(
    within(dialog).getByText(/set it in the job details first/),
  ).toBeVisible();
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
    target: { value: "Returning employee" },
  });
  fireEvent.click(getButton("Save", dialog));
  await waitFor(() =>
    expect(within(dialog).getByText("Choose a department")).toBeVisible(),
  );
  fireEvent.click(getButton("Cancel", dialog));
  const confirm = await findDialog("Discard changes?");
  fireEvent.click(getButton("Discard changes", confirm));
  await waitFor(() => expect(queryDialog()).toBeNull());
  await waitFor(() => expect(here()).toBe(editorUrl));
  fireEvent.click(getButton("Edit job", screen.getByRole("main")));
  await screen.findByTestId("hr-employee-form");
  chooseOption("Department", "Sales");
  chooseOption("Position", "Staff");
  const save = mutation(hrRefs.saveEmployee);
  save.mockResolvedValue({
    ok: true,
    value: { written: false, error: { code: "EMPLOYEE_STALE" } },
  });
  fireEvent.submit(screen.getByTestId("hr-employee-form"));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]![0]).toMatchObject({
    status: "INACTIVE",
    employmentEndDate: "2026-09-30",
    departmentId: "d1",
    positionId: "p1",
    replaceOrgFields: true,
  });
});

// Durable recovery from the actual caller: the first command's response is
// lost, then a reload starts a new module lifetime (no in-memory owner or
// callback) while the server version has advanced. The ID-only record must
// stay reachable for the same actor/tenant/employee/operation without ever
// storing the private draft or replaying it.
const lostResponseEditors = [
  {
    name: "personal",
    tab: "Private",
    action: "Edit personal details",
    reopen: "Edit personal details",
    title: "Personal details",
    reopenTitle: "Personal details",
    field: "Nickname",
    value: "Private nickname draft",
    ref: hrRefs.saveEmployeeProfile,
    queryRef: hrRefs.employeeProfile,
    operation: "hr.employee.profile.save",
    opened: 2,
    advanced: () =>
      query({
        ok: true,
        version: 3,
        profile: { nickname: "Server value" },
        masked: [],
      }),
  },
  {
    name: "payment",
    tab: "Private",
    action: "Edit payment details",
    reopen: "Edit payment details",
    title: "Payment details",
    reopenTitle: "Payment details",
    field: "Account name",
    value: "Private account holder",
    ref: hrRefs.saveEmployeePayment,
    queryRef: hrRefs.employeePayment,
    operation: "hr.employee.payment.save",
    opened: 1,
    advanced: () =>
      query({ ok: true, version: 2, payment: { method: "CASH" }, masked: [] }),
  },
  {
    name: "lifecycle",
    tab: "Job",
    action: "Last day",
    reopen: "Last day",
    title: "Last day",
    reopenTitle: "Last day",
    field: /Reason/,
    value: "Private departure reason",
    ref: hrRefs.recordEmploymentEvent,
    queryRef: hrRefs.employeeLifecycle,
    operation: "hr.employee.lifecycle",
    opened: 4,
    advanced: () => lifecycle({ version: 5 }),
  },
];
async function loseFirstResponse(editor: (typeof lostResponseEditors)[number]) {
  const save = mutation(editor.ref);
  save.mockRejectedValue(new Error("connection lost"));
  const { view } = screenAt();
  await openPerson("Somsak", editor.tab);
  const origin = here();
  fireEvent.click(getButton(editor.action));
  const dialog = await findDialog(editor.title);
  fireEvent.change(within(dialog).getByLabelText(editor.field), {
    target: { value: editor.value },
  });
  if (editor.name === "lifecycle")
    fireEvent.change(within(dialog).getByLabelText("Last working day"), {
      target: { value: "2026-10-19" },
    });
  fireEvent.click(getButton("Save", dialog));
  await within(dialog).findByTestId("hr-write-uncertain");
  expect(save).toHaveBeenCalledOnce();
  const sent = save.mock.calls[0]![0] as {
    requestId: string;
    expectedVersion: number;
  };
  expect(sent.expectedVersion).toBe(editor.opened);
  return { save, sent, view, origin };
}
const storedText = () =>
  Object.values(window.sessionStorage).join(" ") +
  Object.values(window.localStorage).join(" ");
/** A real reload: new module instances, so no owner/callback survives. */
async function reloadAt(url: string) {
  stopTracking();
  vi.resetModules();
  const [intl, guard, history, employees, person] = await Promise.all([
    import("@tests/fixtures/intl-render"),
    import("@/components/navigation/NavigationGuardProvider"),
    import("@/lib/browser/appHistory"),
    import("@/features/hr/EmployeesScreen"),
    import("@/features/hr/person/PersonScreen"),
  ]);
  window.history.replaceState({ appNavigationIndex: 0 }, "", url);
  stopTracking = history.trackAppHistory();
  return intl.renderWithIntl(
    <guard.NavigationGuardProvider>
      <PeopleRoutes
        List={employees.HrEmployeesScreen}
        Person={person.HrPersonScreen}
      />
    </guard.NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
}

it.each(
  lostResponseEditors.flatMap((editor) =>
    (["COMMITTED", "FENCED"] as const).map((status) => ({ ...editor, status })),
  ),
)(
  "durable $name recovery survives reload after the version advances and resolves $status without replay or private storage",
  async ({ status, ...editor }) => {
    // An unrelated employee's uncertain write must stay untouched.
    const unrelated = `hr-request:${state.identityKey}|employee-payment:e9`;
    window.sessionStorage.setItem(
      unrelated,
      JSON.stringify({ version: 1, requestId: "unrelated-request-0001" }),
    );
    const { save, sent, view, origin } = await loseFirstResponse(editor);
    expect(storedText()).not.toContain(editor.value);
    expect(storedText()).not.toContain("1234567890");
    expect(storedText()).toContain(sent.requestId);
    // Only identity/operation and the captured command revision persist.
    const record = Object.entries(window.sessionStorage).find(([, value]) =>
      value.includes(sent.requestId),
    )!;
    expect(record[0]).not.toMatch(/:\d+$/);
    expect(Object.keys(JSON.parse(record[1])).sort()).toEqual([
      "operation",
      "requestId",
      "revision",
      "version",
    ]);
    expect(JSON.parse(record[1])).toMatchObject({
      operation: editor.operation,
      revision: editor.opened,
    });
    view.unmount();
    // COMMITTED advanced the version with this write; FENCED with another
    // editor's write. Either way the reopened session sees a new version.
    state.queries.set(getFunctionName(editor.queryRef), editor.advanced());
    const recover = mutation(hrRefs.reconcileRequest);
    recover.mockResolvedValue({ ok: true, value: { resolved: true, status } });
    await reloadAt(origin);
    fireEvent.click(await findButton(editor.reopen));
    const dialog = await findDialog(editor.reopenTitle);
    expect(getButton("Save", dialog)).toBeDisabled();
    fireEvent.click(getButton("Check", dialog));
    await waitFor(() =>
      expect(recover).toHaveBeenCalledWith({
        operation: editor.operation,
        requestId: sent.requestId,
      }),
    );
    expect(
      await within(dialog).findByText(
        status === "COMMITTED"
          ? "It was saved last time"
          : "We do not know whether it was saved last time",
      ),
    ).toBeVisible();
    expect(getButton("Save", dialog)).toBeEnabled();
    // The lost command was never resent and no private value was restored.
    expect(save).toHaveBeenCalledOnce();
    expect(storedText()).not.toContain(sent.requestId);
    expect(window.sessionStorage.getItem(unrelated)).toContain(
      "unrelated-request-0001",
    );
    fireEvent.click(getButton("Cancel", dialog));
    await waitFor(() => expect(queryDialog()).toBeNull());
    await waitFor(() => expect(here()).toBe(origin));
  },
);

it("durable payment recovery is private to its actor: another actor after reload sees no receipt and the owner still can check it", async () => {
  const owner = state.identityKey;
  const { sent, view, origin } = await loseFirstResponse(
    lostResponseEditors[1]!,
  );
  view.unmount();
  state.queries.set(
    getFunctionName(hrRefs.employeePayment),
    lostResponseEditors[1]!.advanced(),
  );
  const recover = mutation(hrRefs.reconcileRequest);
  recover.mockResolvedValue({
    ok: true,
    value: { resolved: true, status: "COMMITTED" },
  });
  state.identityKey = "org-a:someone-else";
  const other = await reloadAt(origin);
  fireEvent.click(await findButton("Edit payment details"));
  const dialog = await findDialog("Payment details");
  expect(queryButton("Check", dialog)).toBeNull();
  expect(within(dialog).queryByTestId("hr-write-uncertain")).toBeNull();
  expect(getButton("Save", dialog)).toBeEnabled();
  expect(recover).not.toHaveBeenCalled();
  other.unmount();
  state.identityKey = owner;
  await reloadAt(origin);
  fireEvent.click(await findButton("Edit payment details"));
  const own = await findDialog("Payment details");
  fireEvent.click(getButton("Check", own));
  await waitFor(() =>
    expect(recover).toHaveBeenCalledWith({
      operation: "hr.employee.payment.save",
      requestId: sent.requestId,
    }),
  );
});

it("a lost payment response retried after query refresh resends its captured revision and request instead of a new command", async () => {
  const { save, sent, view } = await loseFirstResponse(lostResponseEditors[1]!);
  const tree = () => (
    <NavigationGuardProvider>
      <PeopleRoutes List={HrEmployeesScreen} Person={HrPersonScreen} />
    </NavigationGuardProvider>
  );
  // The live query advances while the same document is still open.
  state.queries.set(
    getFunctionName(hrRefs.employeePayment),
    lostResponseEditors[1]!.advanced(),
  );
  view.rerender(tree());
  save.mockReset();
  save.mockResolvedValue(saved("e7"));
  const dialog = getDialog("Payment details");
  fireEvent.click(getButton("Try again safely", dialog));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]![0]).toMatchObject({
    requestId: sent.requestId,
    expectedVersion: 1,
    accountName: "Private account holder",
  });
  await waitFor(() => expect(queryDialog()).toBeNull());
  expect(storedText()).not.toContain(sent.requestId);
});
