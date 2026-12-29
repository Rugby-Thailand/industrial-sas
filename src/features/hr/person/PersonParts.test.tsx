import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

// The parts of the person page, with the server mocked at the hook boundary.
// What the server itself refuses and records is covered in
// tests/integration/hr-person-private.integration.test.ts.

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  asked: new Set<string>(),
  permissions: [] as string[],
  opensAccess: true,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      state.asked.add(name(reference));
      return state.queries.get(name(reference));
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: state.permissions,
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-20",
    identityKey: "org-a:user-a",
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => state.opensAccess }));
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
  const go = (mode: "pushState" | "replaceState") => (href: string) => {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  };
  const router = {
    push: go("pushState"),
    replace: go("replaceState"),
    back: () => window.history.back(),
  };
  return {
    Link: ({ ...props }: ComponentProps<"a"> & { prefetch?: unknown }) => {
      delete props.prefetch;
      return <a {...props} />;
    },
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { HrPersonScreen } from "./PersonScreen";

const EVERYTHING = [
  HR_CODES.peopleRead,
  HR_CODES.peopleManage,
  HR_CODES.privateRead,
  HR_CODES.privateManage,
  HR_CODES.warnings,
  HR_CODES.basicRoles,
];
const NATIONAL_ID = "1101700230708";
const PHONE = "0812345678";

const person = {
  id: "e7",
  code: "EMP-007",
  displayName: "Somsak",
  status: "ACTIVE",
  employmentState: "ACTIVE",
  siteId: "w1",
  siteCode: "HQ",
  siteName: "Head office",
  linkedUserId: "u7",
  linkedName: "Somsak",
  linkedActive: true,
  employmentStartDate: "2026-01-05",
  reports: { count: 2, more: false },
  version: 4,
};
type Reference = Parameters<typeof getFunctionName>[0];
const answers = (reference: Reference, value: unknown) =>
  state.queries.set(getFunctionName(reference), {
    ok: true,
    requestId: "q",
    value,
  });
const written = (value: object = {}) => ({
  ok: true,
  value: { written: true, documentId: "d1", replayed: false, ...value },
});
const refusedWith = (code: string) => ({
  ok: true,
  value: { written: false, error: { code } },
});

let stopTracking: () => void;
beforeEach(() => {
  state.queries.clear();
  state.asked.clear();
  state.permissions = EVERYTHING;
  state.opensAccess = true;
  window.sessionStorage.clear();
  answers(hrRefs.employee, { ok: true, employee: person });
  answers(hrRefs.employeeProfile, {
    ok: true,
    version: 2,
    profile: {
      firstName: "Somsak",
      nickname: "Sak",
      nationalId: "•-••••-•••••-••-8",
      phone: "08•-•••-••78",
      province: "Rayong",
    },
    masked: ["nationalId", "phone"],
  });
  answers(hrRefs.employeePayment, {
    ok: true,
    version: 0,
    payment: null,
    masked: [],
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});
afterEach(() => {
  stopTracking();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function openTab(tab: string) {
  window.history.pushState({}, "", `/en/hr/employees/e7?tab=${tab}`);
  return renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <HrPersonScreen employeeId="e7" />
      </main>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false, hrWorkflow: "person" },
  );
}
const button = (name: string | RegExp, root: HTMLElement = document.body) =>
  within(root).getByRole("button", { name });
const click = (name: string | RegExp, root?: HTMLElement) =>
  fireEvent.click(button(name, root));
const flush = () => act(async () => {});
const everything = () =>
  document.documentElement.outerHTML +
  JSON.stringify({ ...window.sessionStorage, ...window.localStorage });

describe("a private value", () => {
  const looks: { requestId: string; employeeId: string; field: string }[] = [];
  beforeEach(() => {
    looks.length = 0;
    registerTestMutation(
      hrRefs.revealPrivate,
      (args: (typeof looks)[number]) => {
        looks.push(args);
        return Promise.resolve(
          written({ value: args.field === "phone" ? PHONE : NATIONAL_ID }),
        );
      },
    );
  });

  it("stays dots until somebody asks, and the page then says the look was recorded", async () => {
    openTab("private");
    expect(screen.getByText("•-••••-•••••-••-8")).toBeVisible();
    expect(looks).toEqual([]);
    click("Show National ID and record it");
    expect(await screen.findByText(NATIONAL_ID)).toBeVisible();
    expect(screen.getByText(/^Recorded at \d\d:\d\d/)).toHaveAttribute(
      "role",
      "status",
    );
    expect(looks).toEqual([
      { requestId: expect.any(String), employeeId: "e7", field: "nationalId" },
    ]);
    // Only the value somebody asked for.
    expect(screen.getByText("08•-•••-••78")).toBeVisible();
    click("Hide National ID");
    expect(everything()).not.toContain(NATIONAL_ID);
    // Looking again is another look, with a request ID of its own.
    click("Show National ID and record it");
    await screen.findByText(NATIONAL_ID);
    expect(looks).toHaveLength(2);
    expect(looks[1]!.requestId).not.toBe(looks[0]!.requestId);
  });

  it("goes away after a minute", async () => {
    vi.useFakeTimers();
    openTab("private");
    click("Show National ID and record it");
    await flush();
    act(() => void vi.advanceTimersByTime(30_000));
    click("Show Phone and record it");
    await flush();
    expect(screen.getByText(NATIONAL_ID)).toBeVisible();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(screen.queryByText(NATIONAL_ID)).toBeNull();
    // Each value has its own minute.
    expect(screen.getByText(PHONE)).toBeVisible();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(everything()).not.toContain(PHONE);
    expect(looks).toHaveLength(2);
  });

  it("goes away when the window is hidden and when the tab is left", async () => {
    openTab("private");
    click("Show National ID and record it");
    await screen.findByText(NATIONAL_ID);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    visibility.mockRestore();
    expect(screen.queryByText(NATIONAL_ID)).toBeNull();
    click("Show National ID and record it");
    await screen.findByText(NATIONAL_ID);
    fireEvent.click(screen.getByRole("tab", { name: "Shift" }));
    await waitFor(() =>
      expect(screen.queryByTestId("hr-employee-profile")).toBeNull(),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Private" }));
    expect(await screen.findByText("•-••••-•••••-••-8")).toBeVisible();
    expect(everything()).not.toContain(NATIONAL_ID);
  });

  it("is dropped when it arrives after the window was hidden", async () => {
    let arrive: (value: unknown) => void = () => undefined;
    registerTestMutation(
      hrRefs.revealPrivate,
      () => new Promise((resolve) => (arrive = resolve)),
    );
    openTab("private");
    click("Show National ID and record it");
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    visibility.mockRestore();
    await act(async () => arrive(written({ value: NATIONAL_ID })));
    expect(everything()).not.toContain(NATIONAL_ID);
    expect(button("Show National ID and record it")).toBeEnabled();
  });

  it.each([
    ["is refused", () => Promise.resolve(refusedWith("NOT_FOUND"))],
    ["gets no answer", () => Promise.reject(new Error("offline"))],
  ])("stays dots and says so when a look %s", async (_, answer) => {
    registerTestMutation(hrRefs.revealPrivate, answer);
    openTab("private");
    click("Show National ID and record it");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByText("•-••••-•••••-••-8")).toBeVisible();
    expect(button("Show National ID and record it")).toBeEnabled();
  });

  it("is never what a form saves: only what somebody changed is sent", async () => {
    const saves: unknown[] = [];
    registerTestMutation(hrRefs.saveEmployeeProfile, (args) => {
      saves.push(args);
      return Promise.resolve(written());
    });
    openTab("private");
    click("Edit personal details");
    let dialog = await screen.findByRole("dialog");
    // The dots are words here, never the value of a field.
    expect(within(dialog).getByText("•-••••-•••••-••-8")).toBeVisible();
    expect(within(dialog).queryByLabelText("National ID")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Nickname"), {
      target: { value: "Som" },
    });
    // Changing one's mind keeps the stored value.
    click("Change National ID", dialog);
    expect(within(dialog).getByLabelText("National ID")).toHaveValue("");
    click("Keep the old National ID", dialog);
    click("Save", dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    click("Edit personal details");
    dialog = await screen.findByRole("dialog");
    click("Change National ID", dialog);
    fireEvent.change(within(dialog).getByLabelText("National ID"), {
      target: { value: "1101700230716" },
    });
    click("Save", dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const same = {
      requestId: expect.any(String),
      employeeId: "e7",
      expectedVersion: 2,
    };
    expect(saves).toEqual([
      { ...same, nickname: "Som" },
      { ...same, nationalId: "1101700230716" },
    ]);
    expect(JSON.stringify(saves)).not.toContain("•");
  });

  it("can be read but not changed by somebody who may only read", () => {
    state.permissions = [HR_CODES.peopleRead, HR_CODES.privateRead];
    openTab("private");
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(button("Show Phone and record it")).toBeEnabled();
  });
});

describe("the Access tab", () => {
  const account = (over: object = {}) => ({
    userId: "u7",
    isSelf: false,
    roles: ["HR_EMPLOYEE"],
    ...over,
  });
  const access = (over: object = {}) =>
    answers(hrRefs.employeeAccess, {
      ok: true,
      provisioned: true,
      account: account(),
      ...over,
    });
  const lever = (name: string) => screen.getByRole("switch", { name });

  it("gives and takes the two basic roles, one at a time", async () => {
    access();
    const grants: unknown[] = [];
    registerTestMutation(hrRefs.setMemberAccess, (args) => {
      grants.push(args);
      return Promise.resolve(written());
    });
    openTab("access");
    expect(lever("Staff")).toBeChecked();
    expect(lever("Team lead")).not.toBeChecked();
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    expect(
      screen.getByText("Sees and approves their team of 2 people"),
    ).toBeVisible();
    fireEvent.click(lever("Team lead"));
    await waitFor(() => expect(grants).toHaveLength(1));
    fireEvent.click(lever("Staff"));
    await waitFor(() => expect(grants).toHaveLength(2));
    const same = { requestId: expect.any(String), userId: "u7" };
    expect(grants).toEqual([
      { ...same, role: "HR_SUPERVISOR", granted: true },
      { ...same, role: "HR_EMPLOYEE", granted: false },
    ]);
  });

  it("says why a switch did not move", async () => {
    access();
    registerTestMutation(hrRefs.setMemberAccess, () =>
      Promise.resolve(refusedWith("ROLE_HOLDS_SENSITIVE_ACCESS")),
    );
    openTab("access");
    fireEvent.click(lever("Team lead"));
    expect(await screen.findByTestId("hr-write-refused")).toBeVisible();
    expect(lever("Team lead")).not.toBeChecked();
  });

  it.each([
    [
      "one's own access",
      { account: account({ isSelf: true }) },
      /cannot change your own/,
    ],
    ["roles that are not set up", { provisioned: false }, /not set up yet/],
  ])("holds the switches still for %s and says why", (_, over, why) => {
    access(over);
    openTab("access");
    for (const one of screen.getAllByRole("switch")) expect(one).toBeDisabled();
    expect(screen.getByText(why)).toBeVisible();
  });

  it("only says so when somebody without an account is not theirs to invite", () => {
    state.permissions = EVERYTHING.filter(
      (code) => code !== HR_CODES.peopleManage,
    );
    access({ account: null });
    openTab("access");
    expect(screen.getByText(/No account yet/)).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /Invite/ })).toBeNull();
    expect(state.asked).not.toContain(getFunctionName(hrRefs.invitations));
  });

  it("leads to the Access page only for those who may open it", () => {
    access();
    const view = openTab("access");
    expect(screen.getByRole("link", { name: "Other roles" })).toHaveAttribute(
      "href",
      "/access",
    );
    view.unmount();
    state.opensAccess = false;
    openTab("access");
    expect(screen.queryByRole("link", { name: "Other roles" })).toBeNull();
  });

  it("asks nothing and is not named for somebody who may not give roles", () => {
    state.permissions = EVERYTHING.filter(
      (code) => code !== HR_CODES.basicRoles,
    );
    openTab("access");
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Job",
    );
    expect(screen.queryByText("Access")).toBeNull();
    expect(state.asked).not.toContain(getFunctionName(hrRefs.employeeAccess));
  });
});

describe("inviting somebody without an account", () => {
  const stands = (over: object) => {
    answers(hrRefs.employeeAccess, {
      ok: true,
      provisioned: true,
      account: null,
    });
    answers(hrRefs.invitations, {
      ok: true,
      items: [{ id: "e7", code: "EMP-007", displayName: "Somsak", ...over }],
    });
  };
  const SENT = {
    state: "SENT",
    invitationId: "i1",
    email: "nok@example.com",
    until: "2026-11-19",
  };
  /** Our own route, as the browser asks it. */
  const route = (...answered: object[]) => {
    const asked: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string, { body }: { body: string }) => {
        asked.push(JSON.parse(body) as Record<string, unknown>);
        return Promise.resolve({
          json: () => Promise.resolve(answered.shift() ?? { ok: true }),
        });
      }),
    );
    return asked;
  };
  afterEach(() => vi.unstubAllGlobals());
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: /Email/ }), {
      target: { value },
    });

  it("asks for one email, sends it, and closes without asking about changes", async () => {
    stands({ state: "NONE" });
    const asked = route();
    openTab("access");
    press("Invite to the app");
    type("nok@");
    press("Send");
    expect(
      await screen.findByText("This is not an email address"),
    ).toBeVisible();
    expect(asked).toEqual([]);
    type("nok@example.com");
    press("Send");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asked).toEqual([
      {
        action: "SEND",
        requestId: expect.any(String),
        employeeId: "e7",
        email: "nok@example.com",
        locale: "en",
      },
    ]);
    expect(window.location.search).toBe("?tab=access");
  });

  it("keeps the form and says why it was not sent", async () => {
    stands({ state: "NONE" });
    route({ ok: false, code: "INVITE_LIMIT" });
    openTab("access");
    press("Invite to the app");
    type("nok@example.com");
    press("Send");
    expect(await screen.findByText(/no accounts left/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: /Email/ })).toHaveValue(
      "nok@example.com",
    );
  });

  it("Back closes the empty form, and asks first once an email is typed", async () => {
    stands({ state: "NONE" });
    openTab("access");
    press("Invite to the app");
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.search).toBe("?tab=access");
    press("Invite to the app");
    type("nok@example.com");
    act(() => window.history.back());
    expect(
      await screen.findByRole("dialog", { name: /Discard/ }),
    ).toBeVisible();
  });

  it("shows who is invited, sends again in place of it, and takes it back", async () => {
    stands(SENT);
    const asked = route();
    openTab("access");
    expect(screen.getByText("Invited")).toBeVisible();
    expect(screen.getByText("nok@example.com")).toBeVisible();
    expect(screen.getByText(/19 Nov/)).toBeVisible();
    press("Send again");
    press("Send");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    press("Take back the invitation");
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked).toMatchObject([
      { action: "SEND", email: "nok@example.com", replaces: "i1" },
      { action: "TAKE_BACK", invitationId: "i1" },
    ]);
    // The answer arrives inside React's own work.
    await act(async () => {});
  });

  it("links somebody who came in but could not be linked then", async () => {
    stands({
      state: "UNLINKED",
      invitationId: "i1",
      problem: "INVITE_SENDER_ENDED",
    });
    const linked: unknown[] = [];
    registerTestMutation(hrRefs.linkInvited, (args) => {
      linked.push(args);
      return Promise.resolve(written());
    });
    openTab("access");
    expect(screen.getByText("In the app, but not linked yet")).toBeVisible();
    press("Link now");
    await waitFor(() =>
      expect(linked).toEqual([
        { requestId: expect.any(String), invitationId: "i1" },
      ]),
    );
  });
});

describe("the Files tab", () => {
  const licence = {
    id: "f1",
    type: "LICENCE",
    title: "Forklift licence",
    issuedDate: "2024-01-20",
    expiresDate: "2026-11-10",
    attachments: [{ id: "a1", fileName: "licence.jpg" }],
    visibleToEmployee: true,
    version: 3,
  };
  beforeEach(() =>
    answers(hrRefs.employeeDocuments, {
      ok: true,
      items: [
        licence,
        {
          ...licence,
          id: "f2",
          title: "Health check",
          expiresDate: "2026-10-01",
        },
        { ...licence, id: "f3", title: "Contract", expiresDate: undefined },
      ],
    }),
  );
  const openLicence = async () => {
    openTab("files");
    click(/Forklift licence/);
    return screen.findByRole("dialog");
  };

  it("says which documents run out", () => {
    openTab("files");
    const rows = within(screen.getByRole("list", { name: "Files" }));
    expect(rows.getAllByRole("listitem").map((row) => row.textContent)).toEqual(
      [
        expect.stringMatching(/Forklift licence.*Expires 10 Nov/),
        expect.stringMatching(/Health check.*Expired 1 Oct/),
        expect.stringMatching(/Contract.*In place/),
      ],
    );
  });

  it("asks for a file only on the tap, in a tab of its own, each time with its own request", async () => {
    const tab = { opener: {}, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const opens: { requestId: string }[] = [];
    registerTestMutation(
      hrRefs.openEmployeeDocument,
      (args: { requestId: string }) => {
        opens.push(args);
        return Promise.resolve(written({ url: "https://files.test/signed" }));
      },
    );
    const dialog = await openLicence();
    expect(opens).toEqual([]);
    click("Open licence.jpg", dialog);
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(
        "https://files.test/signed",
      ),
    );
    expect(tab.opener).toBeNull();
    await waitFor(() =>
      expect(button("Open licence.jpg", dialog)).toBeEnabled(),
    );
    click("Open licence.jpg", dialog);
    await waitFor(() => expect(opens).toHaveLength(2));
    expect(opens[0]).toEqual({
      requestId: expect.any(String),
      documentId: "f1",
      attachmentId: "a1",
    });
    expect(opens[1]!.requestId).not.toBe(opens[0]!.requestId);
    expect(everything()).not.toContain("files.test");
  });

  it("closes the empty tab again and says so when a file does not open", async () => {
    const tab = { opener: {}, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    registerTestMutation(hrRefs.openEmployeeDocument, () =>
      Promise.resolve(refusedWith("ATTACHMENT_STORAGE_UNAVAILABLE")),
    );
    const dialog = await openLicence();
    click("Open licence.jpg", dialog);
    expect(await within(dialog).findByRole("alert")).toBeVisible();
    expect(tab.close).toHaveBeenCalledOnce();
    expect(tab.location.replace).not.toHaveBeenCalled();
  });

  it("keeps the attached files when a document is changed, and asks before removing one", async () => {
    const saved = vi.fn();
    const removed = vi.fn();
    registerTestMutation(hrRefs.saveEmployeeDocument, (args) => {
      saved(args);
      return Promise.resolve(written());
    });
    registerTestMutation(hrRefs.removeEmployeeDocument, (args) => {
      removed(args);
      return Promise.resolve(written());
    });
    let dialog = await openLicence();
    fireEvent.change(within(dialog).getByLabelText("Expires"), {
      target: { value: "2029-11-10" },
    });
    click("Save", dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saved.mock.calls).toEqual([
      [
        {
          requestId: expect.any(String),
          employeeId: "e7",
          documentId: "f1",
          expectedVersion: 3,
          type: "LICENCE",
          title: "Forklift licence",
          issuedDate: "2024-01-20",
          expiresDate: "2029-11-10",
          attachmentIds: ["a1"],
          visibleToEmployee: true,
        },
      ],
    ]);
    click(/Forklift licence/);
    dialog = await screen.findByRole("dialog");
    click("Remove", dialog);
    expect(removed).not.toHaveBeenCalled();
    const ask = within(dialog).getByRole("group", {
      name: "Remove “Forklift licence”?",
    });
    click("Remove", ask);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(removed).toHaveBeenCalledWith({
      requestId: expect.any(String),
      documentId: "f1",
      expectedVersion: 3,
    });
  });

  it("only shows them to somebody who may not change them", async () => {
    state.permissions = [HR_CODES.peopleRead, HR_CODES.privateRead];
    const dialog = await openLicence();
    expect(dialog.querySelector("form")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Remove" })).toBeNull();
    expect(button("Open licence.jpg", dialog)).toBeEnabled();
    expect(screen.queryByText("Add a document")).toBeNull();
  });
});

describe("the Warnings tab", () => {
  const letter = {
    id: "l1",
    number: "W-2026-0003",
    level: "WRITTEN",
    subject: "No safety glasses",
    issuedDate: "2026-10-02",
    status: "ISSUED",
  };
  beforeEach(() => {
    answers(hrRefs.warnings, { items: [letter], nextCursor: null });
    answers(hrRefs.warningDetail, {
      ok: true,
      ...letter,
      details: "Walked in without glasses",
      incidentDate: "2026-10-01",
      validUntil: "2027-10-01",
      issuedBy: "Nok",
      attachments: [],
      earlier: [],
      version: 1,
    });
  });

  it("opens a letter in full and cancels it only with a reason", async () => {
    const cancelled = vi.fn();
    registerTestMutation(hrRefs.cancelWarning, (args) => {
      cancelled(args);
      return Promise.resolve(written());
    });
    openTab("warnings");
    click(/No safety glasses/);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Walked in without glasses");
    expect(dialog).toHaveTextContent("W-2026-0003");
    click("Cancel the letter", dialog);
    click("Cancel the letter", dialog);
    expect(await within(dialog).findByRole("alert")).toBeVisible();
    expect(cancelled).not.toHaveBeenCalled();
    fireEvent.change(
      within(dialog).getByLabelText(/Why cancel W-2026-0003\?/),
      { target: { value: "Wrong person" } },
    );
    click("Cancel the letter", dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancelled).toHaveBeenCalledWith({
      requestId: expect.any(String),
      warningId: "l1",
      expectedVersion: 1,
      reason: "Wrong person",
    });
  });

  it("issues a new one after checking what is missing", async () => {
    const issued = vi.fn();
    registerTestMutation(hrRefs.issueWarning, (args) => {
      issued(args);
      return Promise.resolve(written());
    });
    openTab("warnings");
    click("Issue a warning");
    const dialog = await screen.findByRole("dialog", {
      name: "Issue a warning",
    });
    expect(dialog).toHaveTextContent("Somsak");
    click("Issue", dialog);
    expect(issued).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Suspension" }));
    const fill = (label: RegExp, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    fill(/^Subject/, " Late again ");
    fill(/^What happened/, "Three days in October");
    fill(/^Suspended from/, "2026-10-26");
    fill(/^Suspended until/, "2026-10-22");
    click("Issue", dialog);
    expect(
      within(dialog).getByText("The last day cannot be before the first"),
    ).toBeVisible();
    fill(/^Suspended until/, "2026-10-28");
    click("Issue", dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(issued.mock.calls).toEqual([
      [
        {
          requestId: expect.any(String),
          employeeId: "e7",
          level: "SUSPENSION",
          incidentDate: "2026-10-20",
          subject: "Late again",
          details: "Three days in October",
          suspension: { from: "2026-10-26", to: "2026-10-28" },
          attachmentIds: [],
        },
      ],
    ]);
  });

  it("is neither named nor asked for without the permission, also from a link", () => {
    state.permissions = EVERYTHING.filter((code) => code !== HR_CODES.warnings);
    openTab("warnings");
    expect(document.body).not.toHaveTextContent(/warning/i);
    expect(state.asked).not.toContain(getFunctionName(hrRefs.warnings));
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Job",
    );
  });
});
