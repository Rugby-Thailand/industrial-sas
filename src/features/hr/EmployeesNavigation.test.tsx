import { fireEvent, screen, waitFor, act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore } from "react";
import type { ComponentProps } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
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
    Link: (props: ComponentProps<"a">) => <a {...props} />,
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
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});

function renderRegistry() {
  return renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
}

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
  renderRegistry();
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

it("loads the editor alongside a pending direct employee read and keeps the form gated", async () => {
  state.queries.delete(getFunctionName(hrRefs.employee));
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/employees?employee=e7&mode=edit",
  );
  const pending = delayEditorImport();
  renderRegistry();
  expect(state.args.get(getFunctionName(hrRefs.employee))).toEqual({
    employeeId: "e7",
  });
  expect(loadEmployeeEditingContent).toHaveBeenCalledOnce();

  await act(pending.resolve);
  expect(screen.queryByTestId("hr-employee-form")).toBeNull();
});

it("a delayed direct editor focuses the schedule only after the editor mounts", async () => {
  const url =
    "/en/hr/employees?q=Som&employee=e7&mode=edit&focus=schedule#registry";
  window.history.replaceState({ appNavigationIndex: 0 }, "", url);
  const pending = delayEditorImport();
  renderRegistry();
  expect(screen.getByText("Loading")).toBeVisible();
  expect(document.getElementById("hr-focus-schedule")).toBeNull();
  expect(snapshot().url).toBe(url);

  await act(pending.resolve);
  expect(document.getElementById("hr-focus-schedule")).toHaveFocus();
  expect(screen.getByRole("textbox", { name: "Display name" })).toHaveValue(
    "Somsak",
  );
});

it("native Back during import ignores the stale result and Forward reopens the employee", async () => {
  const origin = "/en/hr/employees?q=Som#registry";
  window.history.pushState({}, "", origin);
  const pending = delayEditorImport();
  renderRegistry();
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  const editor = snapshot().url;
  expect(screen.getByText("Loading")).toBeVisible();
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe(origin));
  await act(pending.resolve);
  expect(screen.queryByTestId("hr-employee-form")).toBeNull();
  expect(screen.getByTestId("hr-employee-add")).toBeEnabled();

  act(() => window.history.forward());
  expect(
    await screen.findByRole("textbox", { name: "Display name" }),
  ).toHaveValue("Somsak");
  expect(snapshot().url).toBe(editor);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(snapshot().url).toBe(origin));
  act(() => window.history.back());
  await waitFor(() => expect(snapshot().url).toBe("/en/hr/today"));
});

it.each(["pending", "failed"])(
  "Back to employees closes a %s editor import and the next Back reaches the caller",
  async (status) => {
    const origin = "/en/hr/employees?q=Som#registry";
    window.history.pushState({}, "", origin);
    const pending = delayEditorImport();
    renderRegistry();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!,
    );
    if (status === "failed") {
      await act(async () => pending.reject());
      expect(
        screen.getByText("Something went wrong").closest("[role=alert]"),
      ).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: "Back to employees" }));
    await waitFor(() => expect(snapshot().url).toBe(origin));
    if (status === "pending") await act(pending.resolve);
    expect(screen.queryByTestId("hr-employee-form")).toBeNull();
    act(() => window.history.back());
    await waitFor(() => expect(snapshot().url).toBe("/en/hr/today"));
  },
);

it("an unavailable employee shows its error and can close without loading the editor", () => {
  state.queries.set(getFunctionName(hrRefs.employee), {
    ok: true,
    value: { ok: false, code: "NOT_FOUND" },
  });
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/employees?employee=e7&mode=edit#registry",
  );
  renderRegistry();
  expect(screen.getByTestId("hr-error")).toHaveTextContent(
    "Not found, or not in your scope",
  );
  expect(loadEmployeeEditingContent).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back to employees" }));
  expect(snapshot().url).toBe("/en/hr/employees#registry");
});

it("owned editor provenance survives a remount and Cancel consumes that entry", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  const page = () => (
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>
  );
  const view = renderWithIntl(page(), { locale: "en", workspace: false });
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  await screen.findByTestId("hr-employee-form");
  view.unmount();
  renderWithIntl(page(), { locale: "en", workspace: false });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/employees?q=Som#registry"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.pathname).toBe("/en/hr/today"));
});

it("Cancel on a direct editor link cleans owned parameters and retains unrelated query/hash", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/employees?q=Som&selection=e7&employee=e7&mode=edit&focus=schedule#registry",
  );
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/employees?q=Som&selection=e7#registry"),
  );
  expect(appHistoryIndex()).toBe(0);
});

it("an in-flight employee write disables Cancel and keeps Back guarded", async () => {
  state.save.mockImplementation(() => new Promise(() => {}));
  window.history.pushState({}, "", "/en/hr/employees");
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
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
afterEach(() => stopTracking());

it.each([false, true])(
  "employee open -> explicit Cancel -> next Back returns to caller (dirty=%s)",
  async (dirty) => {
    window.history.pushState({}, "", "/en/hr/employees");
    renderWithIntl(
      <NavigationGuardProvider>
        <main>
          <HrEmployeesScreen />
        </main>
      </NavigationGuardProvider>,
      { locale: "en", workspace: false },
    );
    const trace = [snapshot()];
    fireEvent.click(
      screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!,
    );
    expect(
      await screen.findByRole("textbox", { name: "Display name" }),
    ).toBeInTheDocument();
    trace.push(snapshot());
    if (dirty) {
      fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), {
        target: { value: "Edited" },
      });
      trace.push(snapshot());
    }
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    trace.push(snapshot());
    await act(async () => {
      const pop = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await pop;
    });
    trace.push(snapshot());
    expect(window.location.pathname).toBe("/en/hr/today");
  },
);

it("explicit Cancel restores original list query and hash", async () => {
  const original = "/en/hr/employees?q=Som&selection=e7#registry";
  window.history.pushState({}, "", original);
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull(),
  );
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(original),
  );
});

it("locale replacement retains editor ownership so Cancel and the next native Back consume no duplicate list", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  act(() => {
    const destination = new URL(window.location.href);
    destination.pathname = "/th/hr/employees";
    window.history.replaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["th"] },
      "",
      destination,
    );
    window.dispatchEvent(new Event("app-query-state"));
  });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/employees?q=Som#registry"),
  );
  expect(appHistoryIndex()).toBe(1);
  act(() => window.history.back());
  await waitFor(() => expect(window.location.pathname).toBe("/en/hr/today"));
});

it.each(["en", "th"] as const)(
  "successful employee save closes the editor with a %s receipt and HR access handoff, then the next Back returns to the caller",
  async (locale) => {
    const linked = {
      ...employee,
      linkedUserId: "u1",
      linkedName: "Nok",
      linkedActive: true,
      linkedSelfAccess: false,
      supervisorUserId: "u2",
      supervisorName: "Lead",
      supervisorReviewAccess: false,
    };
    const answer = (record: object) => ({
      ok: true,
      value: {
        ok: true,
        status: "ready",
        page: [record],
        continueCursor: "",
        isDone: true,
      },
    });
    state.queries.set(getFunctionName(hrRefs.employeesPage), answer(linked));
    state.queries.set(getFunctionName(hrRefs.employee), {
      ok: true,
      value: { ok: true, employee: linked },
    });
    state.save.mockResolvedValue({
      ok: true,
      value: { written: true, documentId: "e7", replayed: false },
    });
    const list = `/${locale}/hr/employees?q=Som#registry`;
    window.history.pushState({}, "", list);
    renderWithIntl(
      <NavigationGuardProvider>
        <main>
          <HrEmployeesScreen />
        </main>
      </NavigationGuardProvider>,
      { locale, workspace: false },
    );
    const copy =
      locale === "en"
        ? {
            edit: /Edit.*Somsak/,
            name: "Display name",
            save: "Save employee",
            saved: "Employee saved",
            noSelf: "No HR self-service access",
            noReview: "No HR review access",
            grantSelf: "Open HR access for Nok",
            grantReview: "Open HR access for Lead",
          }
        : {
            edit: /แก้ไข.*Somsak/,
            name: "ชื่อที่แสดง",
            save: "บันทึกพนักงาน",
            saved: "บันทึกพนักงานแล้ว",
            noSelf: "ยังไม่มีสิทธิ์ลงเวลาเอง",
            noReview: "ยังไม่มีสิทธิ์ตรวจทีม",
            grantSelf: "เปิดสิทธิ์ใช้งานฝ่ายบุคคลของ Nok",
            grantReview: "เปิดสิทธิ์ใช้งานฝ่ายบุคคลของ Lead",
          };
    // The registry itself shows which linked member still lacks HR access.
    expect(screen.getAllByText(copy.noSelf).length).toBeGreaterThan(0);
    expect(screen.getAllByText(copy.noReview).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: copy.edit })[0]!);
    const index = appHistoryIndex();
    fireEvent.change(await screen.findByRole("textbox", { name: copy.name }), {
      target: { value: "Somsak K." },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
    // The save consumes the owned editor entry and restores the list URL.
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(list),
    );
    expect(appHistoryIndex()).toBe(index! - 1);
    expect(screen.queryByRole("textbox", { name: copy.name })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    const receipt = await screen.findByTestId("hr-employee-saved");
    expect(receipt).toHaveTextContent(copy.saved);
    expect(receipt).toHaveTextContent("Somsak · EMP-007");
    expect(screen.getByText(copy.saved).closest("[role=status]")).toBeVisible();
    // A handoff to the existing Settings grant, never an automatic one.
    expect(screen.getByRole("link", { name: copy.grantSelf })).toHaveAttribute(
      "href",
      "/hr/settings?section=access&mq=Nok",
    );
    expect(
      screen.getByRole("link", { name: copy.grantReview }),
    ).toHaveAttribute("href", "/hr/settings?section=access&mq=Lead");
    expect(state.save).toHaveBeenCalledTimes(1);
    // The receipt adds no history entry: the next Back reaches the caller.
    await act(async () => {
      const pop = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.back();
      await pop;
    });
    expect(window.location.pathname).toBe("/en/hr/today");
  },
);

it("an employee save receipt gives way to the next editor and omits the handoff once access is granted", async () => {
  state.queries.set(getFunctionName(hrRefs.employee), {
    ok: true,
    value: {
      ok: true,
      employee: {
        ...employee,
        linkedUserId: "u1",
        linkedName: "Nok",
        linkedActive: true,
        linkedSelfAccess: true,
      },
    },
  });
  state.save.mockResolvedValue({
    ok: true,
    value: { written: true, documentId: "e7", replayed: false },
  });
  window.history.pushState({}, "", "/en/hr/employees");
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  fireEvent.click(await screen.findByRole("button", { name: "Save employee" }));
  expect(await screen.findByTestId("hr-employee-saved")).toBeVisible();
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(screen.queryByTestId("hr-employee-access-missing")).toBeNull();
  expect(screen.queryByRole("link", { name: /Open HR access/ })).toBeNull();
  // Opening another editor replaces the terminal receipt; Cancel does not
  // bring it back.
  fireEvent.click(screen.getAllByRole("button", { name: /Edit.*Somsak/ })[0]!);
  expect(screen.queryByTestId("hr-employee-saved")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(screen.queryByTestId("hr-employee-saved")).toBeNull();
});

it("filters employees by department through the URL and lists Department and Position", async () => {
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
  renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrEmployeesScreen />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  expect(
    screen.getAllByRole("columnheader").map((cell) => cell.textContent),
  ).toEqual(expect.arrayContaining(["Employee", "Position"]));
  expect(screen.getAllByText("General staff").length).toBeGreaterThan(0);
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
    renderWithIntl(
      <NavigationGuardProvider>
        <main>
          <HrEmployeesScreen />
        </main>
      </NavigationGuardProvider>,
      { locale: "en", workspace: false },
    );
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
  renderWithIntl(
    <NavigationGuardProvider>
      <HrEmployeesScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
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
  renderWithIntl(
    <NavigationGuardProvider>
      <HrEmployeesScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(
    screen.getByRole("radio", { name: "Active (incl. probation)" }),
  );
  await waitFor(() =>
    expect(snapshot().url).toBe(
      "/en/hr/employees?q=Som&status=ACTIVE#registry",
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Edit Active (incl. probation)" }),
  );
  const dialog = screen.getByRole("dialog");
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
  fireEvent.click(screen.getAllByRole("radio", { name: "Inactive" }).at(-1)!);
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(snapshot().url).toBe(
      "/en/hr/employees?q=Som&status=INACTIVE#registry",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Remove Inactive" }));
  await waitFor(() =>
    expect(snapshot().url).toBe("/en/hr/employees?q=Som#registry"),
  );
  expect(screen.getByLabelText("Search employees")).toHaveValue("Som");
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await waitFor(() => expect(snapshot().url).toBe("/en/hr/employees#registry"));
});

it("Employee search typing stays pending while the filter sheet owns the foreground", async () => {
  window.history.pushState({}, "", "/en/hr/employees?q=Som#registry");
  renderWithIntl(
    <NavigationGuardProvider>
      <HrEmployeesScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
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
