import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { chooseOption } from "@tests/fixtures/select-control";

type Send = (args: Record<string, unknown>) => Promise<unknown>;
const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  preview: (() => undefined) as (csv: string) => unknown,
  permissions: new Set<string>(),
  identityKey: "",
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  type Reference = Parameters<typeof name>[0];
  return {
    useQuery: (reference: Reference, args: unknown) =>
      args === "skip" ? undefined : state.queries.get(name(reference)),
    useQueries: (requests: Record<string, { args: { csv: string } }>) =>
      Object.fromEntries(
        Object.entries(requests).map(([key, { args }]) => [
          key,
          state.preview(args.csv),
        ]),
      ),
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: [...state.permissions],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-12-29",
    identityKey: state.identityKey,
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
  }),
  useHrCan: (code: string) => state.permissions.has(code),
}));
vi.mock("@/lib/csv", async (original) => ({
  ...(await original<object>()),
  downloadCsv: vi.fn(),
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
  const navigate = (href: string, mode: "pushState" | "replaceState") => {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  };
  const router = {
    push: (href: string) => navigate(href, "pushState"),
    replace: (href: string) => navigate(href, "replaceState"),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
  };
  return {
    Link: ({
      prefetch,
      ...props
    }: ComponentProps<"a"> & { prefetch?: unknown }) => {
      void prefetch;
      return <a {...props} />;
    },
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import { downloadCsv } from "@/lib/csv";
import { HR_CODES } from "@/lib/navigation";
import { HrEmployeesScreen } from "../EmployeesScreen";

const EVERYTHING = [
  HR_CODES.peopleRead,
  HR_CODES.peopleManage,
  HR_CODES.privateRead,
  HR_CODES.privateManage,
];
const somsak = {
  id: "e7",
  version: 4,
  code: "EMP-007",
  displayName: "Somsak",
  status: "ACTIVE",
  siteId: "w1",
  siteCode: "HQ",
  linkedActive: true,
  departmentId: "d1",
  departmentName: "Sales",
};
const malee = { ...somsak, id: "e8", code: "EMP-008", displayName: "Malee" };
const listed = (people: readonly object[]) => ({
  ok: true,
  value: {
    ok: true,
    status: "ready",
    page: people,
    continueCursor: "",
    isDone: true,
  },
});
const saved = (value: unknown = {}) => ({
  ok: true,
  requestId: "r",
  value: { written: true, ...(value as object) },
});
const linesOf = (csv: string) => csv.trim().split(/\r?\n/).slice(1);
/** The server's answer when everybody is new, except the rows named wrong. */
const everybodyNew =
  (wrong: Readonly<Record<string, object>> = {}) =>
  (csv: string) => ({
    ok: true,
    value: {
      rows: linesOf(csv).map((line, index) => ({
        row: index + 2,
        code: line.split(",")[0]!,
        version: 0,
        action: "CREATE",
        fields: [],
      })),
      errors: linesOf(csv).flatMap((line, index) => {
        const problem = wrong[line.split(",")[0]!];
        return problem === undefined ? [] : [{ row: index + 2, ...problem }];
      }),
    },
  });

const savedPart = ({ csv }: Record<string, unknown>) =>
  saved({ created: linesOf(csv as string).length, updated: 0 });

let stopTracking: () => void;
let actor = 0;
let importPeople: ReturnType<typeof vi.fn<Send>>;
beforeEach(() => {
  state.identityKey = `org:user-${++actor}`;
  state.permissions = new Set(EVERYTHING);
  state.queries.clear();
  state.queries.set(
    getFunctionName(hrRefs.employeesPage),
    listed([somsak, malee]),
  );
  for (const list of [
    hrRefs.departmentOptions,
    hrRefs.positionOptions,
    hrRefs.levelOptions,
  ])
    state.queries.set(getFunctionName(list), {
      ok: true,
      value: {
        items: [
          { id: "d1", name: "Sales", status: "ACTIVE", version: 1 },
          { id: "d2", name: "Packing", status: "ACTIVE", version: 1 },
        ],
      },
    });
  state.preview = everybodyNew();
  importPeople = vi.fn<Send>((args) => Promise.resolve(savedPart(args)));
  registerTestMutation(hrRefs.importPeople, importPeople);
  vi.mocked(downloadCsv).mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});
afterEach(() => stopTracking());

const open = (search: string, locale: "en" | "th" = "en") => {
  window.history.pushState({}, "", `/${locale}/hr/employees${search}`);
  return renderWithIntl(
    <NavigationGuardProvider>
      <HrEmployeesScreen />
    </NavigationGuardProvider>,
    { locale, workspace: false, hrWorkflow: "employees" },
  );
};
const people = (count: number) =>
  [
    "employee_code,display_name,site_code,start_date",
    ...Array.from(
      { length: count },
      (_, index) => `P${index + 1},Person ${index + 1},HQ,2026-12-01`,
    ),
  ].join("\n");
async function choose(text: string, name = "people.csv") {
  const input = await screen.findByLabelText("Choose a file", {
    selector: "input",
  });
  const file = new File([new TextEncoder().encode(text)], name);
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("nothing can be saved while a row is wrong; the row, the column and the way out are named", async () => {
  state.preview = everybodyNew({
    P2: { code: "REFERENCE_NOT_FOUND", field: "department" },
    // The date of this row never reaches the server.
    P3: { code: "VALUE_REQUIRED", field: "start_date" },
  });
  open("?mode=file");
  await choose(
    [
      "Code,Name,Workplace,Start date,Department",
      "P1,Som,HQ,31/12/2569,Sales",
      "P2,Lek,HQ,1/1/2570,Paking",
      "P3,Nid,HQ,31/31/2569,Sales",
    ].join("\n"),
  );
  const wrong = await screen.findByRole("region", {
    name: "Correct these first",
  });
  expect(wrong).toHaveTextContent(
    "Row 3Department “Paking” is not in the list",
  );
  expect(wrong).toHaveTextContent(
    /Row 4Employment start “31\/31\/2569” is not a date/,
  );
  expect(wrong).not.toHaveTextContent("is empty");
  expect(screen.getByText(/2 dates read as day\/month\/year/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  expect(importPeople).not.toHaveBeenCalled();

  // Back is the same as choosing another file; the page itself stays.
  fireEvent.click(button("Choose another file"));
  await screen.findByLabelText("Choose a file", { selector: "input" });
  expect(window.location.search).toBe("?mode=file");

  state.preview = everybodyNew();
  await choose(people(1));
  fireEvent.click(await screen.findByRole("button", { name: "Save 1 person" }));
  await screen.findByText("1 person saved");
});

it("goes on after a dropped connection with the same request, and sends no part twice", async () => {
  let calls = 0;
  importPeople.mockImplementation((args) =>
    ++calls === 2
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(savedPart(args)),
  );
  open("?mode=file&q=Som");
  await choose(people(120));
  fireEvent.click(
    await screen.findByRole("button", { name: "Save 120 people" }),
  );
  expect(await screen.findByText("50 of 120 saved")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("nobody is saved twice");
  fireEvent.click(button("Go on"));
  expect(await screen.findByText("120 people saved")).toBeVisible();

  const sent = importPeople.mock.calls.map(([args]) => args);
  expect(sent).toHaveLength(4);
  expect(sent[2]).toEqual(sent[1]);
  expect(new Set(sent.map(({ requestId }) => requestId)).size).toBe(3);
  expect(
    [sent[0], sent[2], sent[3]].flatMap((args) => linesOf(args!.csv as string)),
  ).toHaveLength(120);

  fireEvent.click(button("See the list"));
  expect(await screen.findByRole("link", { name: /Somsak/ })).toBeVisible();
  expect(window.location.search).toBe("?q=Som");
});

it("a list that changed since the check is checked again before anything else is saved", async () => {
  importPeople.mockResolvedValue({
    ok: true,
    requestId: "r",
    value: { written: false, error: { code: "CSV_INVALID" } },
  });
  open("?mode=file");
  await choose(people(2));
  fireEvent.click(await screen.findByRole("button", { name: "Save 2 people" }));
  expect(await screen.findByText("0 of 2 saved")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Go on" })).toBeNull();
  fireEvent.click(button("Check again"));
  expect(
    await screen.findByRole("button", { name: "Save 2 people" }),
  ).toBeEnabled();
});

it("sends the versions the reader saw, and names who was changed since", async () => {
  state.preview = (csv) => ({
    ok: true,
    value: {
      errors: [],
      rows: linesOf(csv).map((line, index) => ({
        row: index + 2,
        code: line.split(",")[0]!,
        version: 4,
        profileVersion: 2,
        action: "UPDATE",
        fields: ["display_name"],
      })),
    },
  });
  importPeople.mockResolvedValueOnce({
    ok: true,
    requestId: "r",
    value: {
      written: false,
      error: { code: "EMPLOYEE_STALE", field: "seen", reason: "P2" },
    },
  });
  // The numbers at the end are the server's, not those of the preview.
  importPeople.mockResolvedValueOnce(saved({ created: 0, updated: 1 }));
  open("?mode=file");
  await choose(people(2));
  fireEvent.click(await screen.findByRole("button", { name: "Save 2 people" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Person 2 changed since the check. Check the file again",
  );
  expect(importPeople.mock.calls[0]![0]).toMatchObject({
    seen: [
      { code: "P1", version: 4, profileVersion: 2 },
      { code: "P2", version: 4, profileVersion: 2 },
    ],
  });
  fireEvent.click(button("Check again"));
  fireEvent.click(await screen.findByRole("button", { name: "Save 2 people" }));
  expect(await screen.findByText("1 person saved")).toBeVisible();
  expect(screen.getByText("0 new · 1 changed")).toBeVisible();
});

it("warns about a new LINE ID without its first zero and leaves it as it is", async () => {
  open("?mode=file");
  await choose(
    "code,name,site_code,start_date,line_id\nP1,Som,HQ,2026-12-01,812345678",
  );
  expect(
    await screen.findByText(/LINE ID 812345678: if yours begins with 0/),
  ).toBeVisible();
  fireEvent.click(button("Save 1 person"));
  await screen.findByText("1 person saved");
  expect(importPeople.mock.calls[0]![0].csv).toMatch(/,812345678$/);
});

it("says so when the browser cannot read the file, and takes another", async () => {
  open("?mode=file");
  const input = await screen.findByLabelText("Choose a file", {
    selector: "input",
  });
  const held = new File(["x"], "people.csv");
  held.arrayBuffer = () =>
    Promise.reject(new DOMException("held", "NotReadableError"));
  await act(async () => {
    fireEvent.change(input, { target: { files: [held] } });
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This file could not be read.",
  );
  expect(button("Choose a file")).toBeEnabled();
  await choose(people(1));
  expect(
    await screen.findByRole("button", { name: "Save 1 person" }),
  ).toBeEnabled();
});

it("Back leaves the preview for choosing a file, and asks before saving is left half done", async () => {
  importPeople
    .mockResolvedValueOnce(saved())
    .mockRejectedValue(new Error("offline"));
  open("?mode=file");
  await choose(people(60));
  await screen.findByRole("button", { name: "Save 60 people" });
  act(() => window.history.back());
  await screen.findByLabelText("Choose a file", { selector: "input" });
  expect(window.location.search).toBe("?mode=file");

  await choose(people(60));
  fireEvent.click(
    await screen.findByRole("button", { name: "Save 60 people" }),
  );
  await screen.findByText("50 of 60 saved");
  act(() => window.history.back());
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    "People who are not saved yet stay in your file only.",
  );
});

it("a workbook is explained and leaves the page as it was", async () => {
  open("?mode=file");
  await choose("PK\u0003\u0004\u0000\u0000", "people.xlsx");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "CSV UTF-8. Then choose that file here.",
  );
  expect(
    screen.getByLabelText("Choose a file", { selector: "input" }),
  ).toBeInTheDocument();
});

it("the template has personal columns only for those who may save them", async () => {
  const view = open("?mode=file", "th");
  fireEvent.click(await screen.findByRole("button", { name: "รับไฟล์เปล่า" }));
  expect(vi.mocked(downloadCsv).mock.calls[0]![1]).toContain("เลขบัตร");
  view.unmount();
  state.permissions.delete(HR_CODES.privateManage);
  open("?mode=file", "th");
  fireEvent.click(await screen.findByRole("button", { name: "รับไฟล์เปล่า" }));
  const text = vi.mocked(downloadCsv).mock.calls[1]![1];
  expect(text).toContain("รหัส");
  expect(text).not.toContain("เลขบัตร");
});

it("offers each person only what they may do", async () => {
  state.permissions = new Set([HR_CODES.peopleRead]);
  const exported = vi.fn<Send>((args) =>
    Promise.resolve(
      saved(
        args.cursor === undefined
          ? {
              content: "employee_code,display_name\r\nEMP-007,Somsak\r\n",
              nextCursor: "next",
            }
          : { content: "EMP-008,Malee\r\n", nextCursor: null },
      ),
    ),
  );
  registerTestMutation(hrRefs.exportPeople, exported);
  const view = open("");
  await screen.findByRole("link", { name: /Somsak/ });
  for (const name of ["From a file", "Add employee", "Select people"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  // No choice to make, so the button downloads at once, page after page.
  fireEvent.click(button("Download the list"));
  await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
  expect(exported.mock.calls.map(([args]) => args)).toMatchObject([
    { includePersonal: false },
    { includePersonal: false, cursor: "next" },
  ]);
  const text = vi.mocked(downloadCsv).mock.calls[0]![1];
  expect(text).toContain("Somsak");
  expect(text).toContain("Malee");
  view.unmount();

  open("?mode=file");
  await act(async () => {});
  expect(
    screen.queryByLabelText("Choose a file", { selector: "input" }),
  ).toBeNull();
});

it("changes ticked people together and leaves out who has it already", async () => {
  state.queries.set(
    getFunctionName(hrRefs.employeesPage),
    listed([
      somsak,
      { ...malee, departmentId: "d2", departmentName: "Packing" },
    ]),
  );
  const change = vi.fn<Send>(() => Promise.resolve(saved({ updated: 1 })));
  registerTestMutation(hrRefs.changePeople, change);
  open("");
  fireEvent.click(await screen.findByRole("button", { name: "Select people" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Somsak/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Select this page" }),
  );
  expect(screen.getByText("2 selected")).toBeVisible();
  fireEvent.click(button("Change"));
  await screen.findByRole("dialog", { name: "Change 2 people" });
  chooseOption("New value", "Packing");
  expect(screen.getByText("1 person has it already")).toBeVisible();
  fireEvent.click(button("Save"));
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
  expect(change.mock.calls[0]![0]).toMatchObject({
    employees: [{ id: "e7", expectedVersion: 4 }],
    action: { kind: "ASSIGN", departmentId: "d2" },
  });
  expect(await screen.findByText(/1 person changed/)).toBeVisible();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("says how many were changed when the first answer was lost", async () => {
  // The change was saved, so the list shows it before the answer is asked again.
  const change = vi
    .fn<Send>()
    .mockImplementationOnce(() => {
      state.queries.set(
        getFunctionName(hrRefs.employeesPage),
        listed([
          { ...somsak, version: 5, departmentId: "d2" },
          { ...malee, version: 5, departmentId: "d2" },
        ]),
      );
      return Promise.reject(new Error("offline"));
    })
    .mockResolvedValue(saved({ replayed: true, updated: 2 }));
  registerTestMutation(hrRefs.changePeople, change);
  open("");
  fireEvent.click(await screen.findByRole("button", { name: "Select people" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Select this page" }),
  );
  fireEvent.click(button("Change"));
  await screen.findByRole("dialog", { name: "Change 2 people" });
  chooseOption("New value", "Packing");
  fireEvent.click(button("Save"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Try again safely" }),
  );
  expect(await screen.findByText(/2 people changed/)).toBeVisible();
  expect(change.mock.calls[1]).toEqual(change.mock.calls[0]);
});
