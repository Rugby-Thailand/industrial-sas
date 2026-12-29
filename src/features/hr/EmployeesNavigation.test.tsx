import { fireEvent, screen, waitFor, act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore } from "react";
import type { ComponentProps } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { PeopleRoutes } from "@tests/fixtures/hr-people-routes";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  args: new Map<string, unknown>(),
  save: vi.fn(),
  identityKey: "audit-org:audit-user",
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      state.args.set(name(reference), args);
      return state.queries.get(name(reference));
    },
    useMutation: () => state.save,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.people.read", "hr.people.manage"],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-09",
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
    replace: (href: string) => navigate(href, "replaceState"),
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
          href={href}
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
  };
});
vi.mock("./loadEmployeeEditingContent", async (importOriginal) => {
  const actual = await importOriginal<{
    loadEmployeeEditingContent: typeof loadEmployeeEditingContent;
  }>();
  return {
    loadEmployeeEditingContent: vi.fn(actual.loadEmployeeEditingContent),
  };
});
import { loadEmployeeEditingContent } from "./loadEmployeeEditingContent";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { trackAppHistory, appHistoryIndex } from "@/lib/browser/appHistory";
import { HrEmployeesScreen } from "@/features/hr/EmployeesScreen";
import { HrPersonScreen } from "@/features/hr/person/PersonScreen";

const employee = {
  id: "e7",
  code: "EMP-007",
  displayName: "Somsak",
  status: "ACTIVE",
  siteId: "w1",
  siteCode: "HQ",
  linkedActive: false,
  employmentStartDate: "2026-01-05",
  version: 4,
};
let stopTracking: () => void;
let testActor = 0;
const snapshot = () => ({
  url: window.location.pathname + window.location.search + window.location.hash,
  index: appHistoryIndex(),
  guard: !!window.history.state?.__storageWorkspaceGuard,
});
beforeEach(() => {
  // Each case starts a new actor; pending commands deliberately survive a
  // form unmount, so the preceding case's unresolved save must stay isolated.
  state.identityKey = `audit-org:audit-user-${++testActor}`;
  state.save.mockReset();
  vi.mocked(loadEmployeeEditingContent).mockReset();
  window.sessionStorage.clear();
  state.queries.set(getFunctionName(hrRefs.employeesPage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      page: [employee],
      continueCursor: "",
      isDone: true,
    },
  });
  state.queries.set(getFunctionName(hrRefs.employee), {
    ok: true,
    value: { ok: true, employee },
  });
  state.queries.set(getFunctionName(hrRefs.memberOptionsPage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      page: [],
      continueCursor: "",
      isDone: true,
    },
  });
  state.queries.set(getFunctionName(hrRefs.shifts), {
    ok: true,
    value: { ok: true, items: [] },
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});

/** Lets a traversal that is still under way land before the next step. */
const landed = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
afterEach(() => stopTracking());

const people = () => (
  <NavigationGuardProvider>
    <PeopleRoutes List={HrEmployeesScreen} Person={HrPersonScreen} />
  </NavigationGuardProvider>
);
function renderPeople(locale: "en" | "th" = "en") {
  return renderWithIntl(people(), { locale, workspace: false });
}
const PERSON = "/en/hr/employees/e7";
/** From the list to one person, and from there into the job details. */
async function openForm(edit = "Edit job") {
  fireEvent.click(await screen.findByRole("link", { name: /Somsak/ }));
  fireEvent.click(await screen.findByRole("button", { name: edit }));
}
const nameField = () => screen.findByRole("textbox", { name: "Display name" });

function delayEditorImport() {
  type Content = Awaited<ReturnType<typeof loadEmployeeEditingContent>>;
  let resolve!: (content: Content) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<Content>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  vi.mocked(loadEmployeeEditingContent).mockReturnValueOnce(promise);
  return {
    resolve: async () => {
      resolve(await import("./EmployeeEditingContent"));
    },
    reject: () => reject(new Error("Editor chunk failed")),
  };
}

it("the cold directory loads editing code only on first Add and retains its filters", async () => {
  const origin = "/en/hr/employees?q=Som#registry";
  window.history.pushState({}, "", origin);
  const pending = delayEditorImport();
  renderPeople();
  expect(screen.getAllByText("Somsak").length).toBeGreaterThan(0);
  expect(loadEmployeeEditingContent).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("hr-employee-add"));
  expect(loadEmployeeEditingContent).toHaveBeenCalledOnce();
  expect(screen.queryByTestId("hr-employee-form")).toBeNull();
  expect(screen.getByText("Loading")).toHaveAttribute("role", "status");
  expect(screen.getByLabelText("Search employees")).toHaveValue("Som");

  await act(pending.resolve);
  expect(
    await screen.findByRole("textbox", { name: "Display name" }),
  ).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(snapshot().url).toBe(origin));
});

it("a person's page loads editing code only when somebody edits", async () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", PERSON);
  const pending = delayEditorImport();
  renderPeople();
  expect(screen.getByTestId("hr-person-job")).toBeVisible();
  expect(loadEmployeeEditingContent).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Edit job" }));
  expect(loadEmployeeEditingContent).toHaveBeenCalledOnce();
  expect(screen.getByText("Loading")).toHaveAttribute("role", "status");
  expect(screen.queryByTestId("hr-employee-form")).toBeNull();

  await act(pending.resolve);
  expect(await nameField()).toHaveValue("Somsak");
});

it("Edit shift goes to the schedule once the form is there", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `${PERSON}?tab=shift`,
  );
  const pending = delayEditorImport();
  renderPeople();
  fireEvent.click(screen.getByRole("button", { name: "Edit shift" }));
  expect(screen.getByText("Loading")).toBeVisible();
  expect(document.getElementById("hr-focus-schedule")).toBeNull();

  await act(pending.resolve);
  expect(document.getElementById("hr-focus-schedule")).toHaveFocus();
  expect(await nameField()).toHaveValue("Somsak");
});

it("native Back during import ignores the stale result, and Forward leaves no half-open form", async () => {
  const origin = "/en/hr/employees?q=Som#registry";
  window.history.pushState({}, "", origin);
  const pending = delayEditorImport();
  renderPeople();
  await openForm();
  expect(screen.getByText("Loading")).toBeVisible();
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe(PERSON));
  await act(pending.resolve);
  expect(screen.queryByTestId("hr-employee-form")).toBeNull();
  expect(screen.getByRole("button", { name: "Edit job" })).toBeEnabled();

  act(() => window.history.forward());
  await landed();
  await waitFor(() => expect(snapshot().url).toBe(PERSON));
  expect(screen.getByTestId("hr-person-job")).toBeVisible();
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe(origin));
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe("/en/hr/today"));
});

it.each(["pending", "failed"])(
  "Cancel closes a %s form import and the next Back reaches the list",
  async (status) => {
    const origin = "/en/hr/employees?q=Som#registry";
    window.history.pushState({}, "", origin);
    const pending = delayEditorImport();
    renderPeople();
    await openForm();
    if (status === "failed") {
      await act(async () => pending.reject());
      expect(
        screen.getByText("Something went wrong").closest("[role=alert]"),
      ).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(snapshot().url).toBe(PERSON));
    if (status === "pending") await act(pending.resolve);
    expect(screen.queryByTestId("hr-employee-form")).toBeNull();
    act(() => window.history.back());
    await waitFor(() => expect(snapshot().url).toBe(origin));
  },
);

it("an unavailable employee shows its error, no part of the page and a way back to the list", async () => {
  state.queries.set(getFunctionName(hrRefs.employee), {
    ok: true,
    value: { ok: false, code: "NOT_FOUND" },
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", PERSON);
  renderPeople();
  expect(screen.getByTestId("hr-error")).toHaveTextContent(
    "Not found, or not in your scope",
  );
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit job" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(snapshot().url).toBe("/en/hr/employees"));
});

it("a reload inside the form opens the person's page, and Back leads to the list", async () => {
  const origin = "/en/hr/employees?q=Som#registry";
  window.history.pushState({}, "", origin);
  const view = renderPeople();
  await openForm();
  await screen.findByTestId("hr-employee-form");
  view.unmount();
  renderPeople();
  expect(await screen.findByTestId("hr-person-job")).toBeVisible();
  await waitFor(() => expect(snapshot().url).toBe(PERSON));
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(snapshot().url).toBe(origin));
});

it("an in-flight employee write disables Cancel and keeps Back guarded", async () => {
  state.save.mockImplementation(() => new Promise(() => {}));
  window.history.pushState({}, "", "/en/hr/employees");
  renderPeople();
  await openForm();
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Display name" }),
    {
      target: { value: "Edited" },
    },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Save employee" }));
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Display name" })).toHaveValue(
    "Edited",
  );
});

it.each([false, true])(
  "list -> person -> form -> Cancel -> Back -> Back retraces the way in (dirty=%s)",
  async (dirty) => {
    const origin = "/en/hr/employees?q=Som&selection=e7#registry";
    window.history.pushState({}, "", origin);
    renderPeople();
    await openForm();
    fireEvent.change(await nameField(), {
      target: { value: dirty ? "Edited" : "Somsak" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(snapshot().url).toBe(PERSON));
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(snapshot().url).toBe(origin));
    expect(screen.getByLabelText("Search employees")).toHaveValue("Som");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(window.location.pathname).toBe("/en/hr/today"));
  },
);

it("changing tabs adds no step: the next Back still leads to the list", async () => {
  const origin = "/en/hr/employees?q=Som#registry";
  window.history.pushState({}, "", origin);
  renderPeople();
  fireEvent.click(await screen.findByRole("link", { name: /Somsak/ }));
  fireEvent.click(await screen.findByRole("tab", { name: "Shift" }));
  await waitFor(() => expect(snapshot().url).toBe(`${PERSON}?tab=shift`));
  fireEvent.click(screen.getByRole("tab", { name: "Job" }));
  await waitFor(() => expect(snapshot().url).toBe(PERSON));
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe(origin));
});

it("a changed language keeps the form's own step, so Cancel and the next Back repeat nothing", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderPeople();
  await openForm();
  await screen.findByTestId("hr-employee-form");
  act(() => {
    const destination = new URL(window.location.href);
    destination.pathname = "/th/hr/employees/e7";
    window.history.replaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["th"] },
      "",
      destination,
    );
    window.dispatchEvent(new Event("app-query-state"));
  });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(snapshot().url).toBe(PERSON));
  expect(appHistoryIndex()).toBe(2);
  act(() => window.history.back());
  await waitFor(() =>
    expect(snapshot().url).toBe("/en/hr/employees?q=Som#registry"),
  );
});

const LINKED = {
  ...employee,
  linkedUserId: "u1",
  linkedName: "Nok",
  linkedActive: true,
  linkedSelfAccess: false,
  supervisorUserId: "u2",
  supervisorName: "Lead",
  supervisorEmployeeId: "e2",
  supervisorReviewAccess: false,
};
const oneEmployee = (record: object) =>
  state.queries.set(getFunctionName(hrRefs.employee), {
    ok: true,
    value: { ok: true, employee: record },
  });
const SAVED = {
  ok: true,
  value: { written: true, documentId: "e7", replayed: false },
};

it.each(["en", "th"] as const)(
  "a saved change closes the form, says so and says who still lacks HR access (%s)",
  async (locale) => {
    oneEmployee(LINKED);
    state.queries.set(getFunctionName(hrRefs.employeesPage), {
      ok: true,
      value: {
        ok: true,
        status: "ready",
        page: [LINKED],
        continueCursor: "",
        isDone: true,
      },
    });
    state.save.mockResolvedValue(SAVED);
    const list = `/${locale}/hr/employees?q=Som#registry`;
    window.history.pushState({}, "", list);
    renderPeople(locale);
    const copy =
      locale === "en"
        ? {
            edit: "Edit job",
            name: "Display name",
            save: "Save employee",
            saved: "Saved",
            noSelf: "No HR self-service access",
            noReview: "No HR review access",
          }
        : {
            edit: "แก้ไขข้อมูลงาน",
            name: "ชื่อที่แสดง",
            save: "บันทึกพนักงาน",
            saved: "บันทึกแล้ว",
            noSelf: "ยังไม่มีสิทธิ์ลงเวลาเอง",
            noReview: "ยังไม่มีสิทธิ์ตรวจทีม",
          };
    // The list itself shows which linked member still lacks HR access.
    expect(screen.getByText(copy.noSelf)).toBeVisible();
    expect(screen.getByText(`Lead · ${copy.noReview}`)).toBeVisible();
    await openForm(copy.edit);
    const index = appHistoryIndex();
    fireEvent.change(await screen.findByRole("textbox", { name: copy.name }), {
      target: { value: "Somsak K." },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
    // The save uses up the form's own step.
    expect(await screen.findByText(copy.saved)).toHaveAttribute(
      "role",
      "status",
    );
    await waitFor(() => expect(appHistoryIndex()).toBe(index! - 1));
    expect(window.location.search).toBe("");
    expect(screen.queryByRole("textbox", { name: copy.name })).toBeNull();
    const job = screen.getByTestId("hr-person-job");
    expect(job).toHaveTextContent(copy.noSelf);
    expect(job).toHaveTextContent(copy.noReview);
    act(() => window.history.back());
    // The mocked router knows one language; the list is what matters here.
    await waitFor(() => expect(snapshot().url).toBe(list));
  },
);

it("a new employee's receipt leads to the switch each person still needs, and gives way to the next form", async () => {
  oneEmployee(LINKED);
  state.save.mockResolvedValue(SAVED);
  window.history.pushState({}, "", "/en/hr/employees");
  renderPeople();
  const add = () => fireEvent.click(screen.getByTestId("hr-employee-add"));
  add();
  fireEvent.change(await nameField(), { target: { value: "Somsak" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Employee code" }), {
    target: { value: "EMP-007" },
  });
  fireEvent.submit(screen.getByTestId("hr-employee-form"));
  const receipt = await screen.findByTestId("hr-employee-saved");
  expect(receipt).toHaveTextContent("Somsak · EMP-007");
  // A way to the switch, never an automatic grant.
  for (const [name, id] of [
    ["Nok", "e7"],
    ["Lead", "e2"],
  ])
    expect(
      screen.getByRole("link", { name: `Open ${name}’s access` }),
    ).toHaveAttribute("href", `/hr/employees/${id}?tab=access`);
  expect(state.save).toHaveBeenCalledOnce();
  await waitFor(() => expect(window.location.search).toBe(""));
  add();
  expect(screen.queryByTestId("hr-employee-saved")).toBeNull();
  await screen.findByTestId("hr-employee-form");
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(screen.queryByTestId("hr-employee-saved")).toBeNull();
});

it("a receipt says nothing about access that is already there", async () => {
  oneEmployee({
    ...LINKED,
    linkedSelfAccess: true,
    supervisorReviewAccess: true,
  });
  state.save.mockResolvedValue(SAVED);
  window.history.pushState({}, "", "/en/hr/employees");
  renderPeople();
  fireEvent.click(screen.getByTestId("hr-employee-add"));
  fireEvent.change(await nameField(), { target: { value: "Somsak" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Employee code" }), {
    target: { value: "EMP-007" },
  });
  fireEvent.submit(screen.getByTestId("hr-employee-form"));
  expect(await screen.findByTestId("hr-employee-saved")).toBeVisible();
  expect(screen.queryByTestId("hr-employee-access-missing")).toBeNull();
});

it("filters employees by department through the URL and shows the position on the row", async () => {
  state.queries.set(getFunctionName(hrRefs.departmentOptions), {
    ok: true,
    value: {
      items: [
        { id: "d1", name: "Sales", status: "ACTIVE", version: 1 },
        { id: "d2", name: "Recruitment", status: "INACTIVE", version: 1 },
      ],
    },
  });
  state.queries.set(getFunctionName(hrRefs.employeesPage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      page: [
        { ...employee, departmentName: "Sales", positionName: "General staff" },
      ],
      continueCursor: "",
      isDone: true,
    },
  });
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderPeople();
  // One workplace, so its code would only repeat on every row.
  expect(screen.getByRole("link", { name: /Somsak/ })).toHaveTextContent(
    "EMP-007 · General staff · Sales · No account",
  );
  fireEvent.click(screen.getByRole("button", { name: "Employee filters" }));
  chooseOption("Department", "Recruitment (inactive)");
  expect(new URLSearchParams(window.location.search).get("q")).toBe("Som");
  expect(new URLSearchParams(window.location.search).has("dept")).toBe(false);
  expect(new URLSearchParams(window.location.search).has("status")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(new URLSearchParams(window.location.search).get("dept")).toBe("d2"),
  );
  expect(window.location.hash).toBe("#registry");
  await waitFor(() =>
    expect(state.args.get(getFunctionName(hrRefs.employeesPage))).toMatchObject(
      { search: "Som", departmentId: "d2" },
    ),
  );
});

it.each(["loading", "unknown", "refused"] as const)(
  "a department filter in the URL holds the list while departments are %s instead of showing unfiltered rows",
  (departments) => {
    state.queries.set(
      getFunctionName(hrRefs.departmentOptions),
      departments === "loading"
        ? undefined
        : departments === "refused"
          ? { ok: false, requestId: "q", denial: {} }
          : {
              ok: true,
              value: { items: [{ id: "d1", name: "Sales", status: "ACTIVE" }] },
            },
    );
    state.args.delete(getFunctionName(hrRefs.employeesPage));
    window.history.pushState({}, "", "/en/hr/employees?dept=edited");
    renderPeople();
    expect(state.args.has(getFunctionName(hrRefs.employeesPage))).toBe(false);
    expect(screen.queryByText("Somsak")).toBeNull();
    if (departments === "loading")
      expect(screen.queryByTestId("hr-error")).toBeNull();
    else
      expect(screen.getByTestId("hr-error")).toHaveTextContent(
        "Not found, or not in your scope",
      );
  },
);

it("Employee filter Cancel consumes the sheet entry before Back returns to the localized origin", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderPeople();
  fireEvent.click(screen.getByRole("button", { name: "Employee filters" }));
  fireEvent.click(screen.getAllByRole("radio", { name: "Inactive" }).at(-1)!);
  expect(new URLSearchParams(window.location.search).get("q")).toBe("Som");
  expect(new URLSearchParams(window.location.search).has("dept")).toBe(false);
  expect(new URLSearchParams(window.location.search).has("status")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    screen.getByRole("radio", { name: "Current employees" }),
  ).toBeChecked();
  await waitFor(() =>
    expect(snapshot().url).toBe("/en/hr/employees?q=Som#registry"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.pathname).toBe("/en/hr/today"));
});

it("Employee status chips edit and remove their own condition without clearing search", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderPeople();
  fireEvent.click(screen.getByRole("radio", { name: "Inactive" }));
  await waitFor(() =>
    expect(snapshot().url).toBe(
      "/en/hr/employees?q=Som&status=INACTIVE#registry",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit Inactive" }));
  const dialog = screen.getByRole("dialog");
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
  fireEvent.click(
    screen.getByRole("radio", { name: "Active (incl. probation)" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(snapshot().url).toBe(
      "/en/hr/employees?q=Som&status=ACTIVE#registry",
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Active (incl. probation)" }),
  );
  await waitFor(() =>
    expect(snapshot().url).toBe("/en/hr/employees?q=Som#registry"),
  );
  expect(screen.getByLabelText("Search employees")).toHaveValue("Som");
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await waitFor(() => expect(snapshot().url).toBe("/en/hr/employees#registry"));
});

it("Employee search typing stays pending while the filter sheet owns the foreground", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderPeople();
  fireEvent.change(screen.getByLabelText("Search employees"), {
    target: { value: "EMP-007" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Employee filters" }));
  await act(async () => {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 300));
  });
  expect(new URLSearchParams(window.location.search).get("q")).toBe("Som");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(snapshot().url).toBe("/en/hr/employees?q=EMP-007#registry"),
  );
  expect(screen.getByLabelText("Search employees")).toHaveValue("EMP-007");
});
