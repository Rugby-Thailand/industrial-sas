import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import type * as assistantRoutes from "./assistantRoutes";

const state = vi.hoisted(() => ({
  query: new Map<string, unknown>(),
  action: vi.fn(),
  mutation: vi.fn(),
  identity: "org-a:user-a:employee-a",
  clerkUser: "clerk-user-a",
  clerkOrg: "clerk-org-a",
  desktop: false,
  admin: false,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.query.get(name(reference)),
    useAction: () => state.action,
    useMutation: () => state.mutation,
    useConvex: () => ({ query: state.action }),
  };
});
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: true,
    userId: state.clerkUser,
    orgId: state.clerkOrg,
  }),
}));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => state.desktop,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access"],
    identityKey: state.identity,
    clerkUserId: state.clerkUser,
    clerkOrganizationId: state.clerkOrg,
    timezoneSupported: true,
    sites: [],
    today: "2026-11-28",
  }),
  useHrCan: (code: string) => code === "hr.self.access" || state.admin,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => {
  const router = {
    push: (href: string) => window.history.pushState({}, "", `/en${href}`),
    replace: (href: string) =>
      window.history.replaceState({}, "", `/en${href}`),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => router,
  };
});
vi.mock("./assistantRoutes", async (original) => ({
  ...(await original<typeof assistantRoutes>()),
  ASSISTANT_ENABLED: true,
}));

import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { appHistoryIndex, trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";

import { HrAssistantEntry, HrTasksScreen } from "./HrAssistant";
import { HrLineScreen } from "./HrLineScreen";
import { LeaveForm } from "./LeaveScreen";
import { HrRequestsScreen } from "./RequestsScreen";
import {
  clearLeaveGrantExcept,
  issueLeaveGrant,
  takeLeaveGrant,
} from "./leavePrefill";

const origin = "/en/hr/today?keep=one%20two#schedule";
const snapshot = () =>
  window.location.pathname + window.location.search + window.location.hash;
const itemOutcome = {
  ok: true,
  value: {
    count: 2,
    items: [
      { id: "leave-a", kind: "leave", date: "2026-11-24" },
      {
        id: "announcement-a",
        kind: "acknowledgment",
        date: "2026-11-23",
        title: "November closure",
      },
    ],
    hidden: { leave: false, correction: false, acknowledgment: false },
  },
};
const Wrapper = ({ children }: { readonly children: ReactNode }) => (
  <DraftGuardProvider>{children}</DraftGuardProvider>
);
function renderScreen(node: ReactElement) {
  const view = renderWithIntl(<Wrapper>{node}</Wrapper>, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  return {
    ...view,
    rerender: (next: ReactElement) => view.rerender(<Wrapper>{next}</Wrapper>),
  };
}
let release: () => void;
beforeEach(() => {
  sessionStorage.clear();
  clearLeaveGrantExcept();
  state.query.clear();
  state.query.set(getFunctionName(hrRefs.tasks), itemOutcome);
  state.query.set(getFunctionName(hrRefs.assistantMenu), {
    ok: true,
    value: { leave: true, payslips: true },
  });
  state.admin = false;
  state.desktop = false;
  state.identity = "org-a:user-a:employee-a";
  state.clerkUser = "clerk-user-a";
  state.clerkOrg = "clerk-org-a";
  state.action.mockReset();
  state.mutation.mockReset();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/profile?from=home#facts",
  );
  release = trackAppHistory();
  window.history.pushState({}, "", origin);
});
afterEach(() => release());

async function nativeBack() {
  await act(async () => {
    const changed = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await changed;
  });
}
async function openAssistant() {
  fireEvent.click(screen.getByTestId("hr-assistant-entry"));
  return screen.findByRole("dialog", { name: "HR Assistant" });
}
function GuardedToday({ pending }: { readonly pending: boolean }) {
  usePendingGuard(pending);
  return <HrAssistantEntry />;
}

it.each([false, true])(
  "assistant uses a shared foreground and native Back restores exact Today origin (desktop=%s)",
  async (desktop) => {
    state.desktop = desktop;
    renderScreen(<HrAssistantEntry />);
    const dialog = await openAssistant();
    expect(dialog).toHaveAttribute(
      "data-slot",
      desktop ? "dialog-content" : "sheet-content",
    );
    await waitFor(() =>
      expect(document.activeElement?.tagName).toBe(desktop ? "INPUT" : "H2"),
    );
    await nativeBack();
    expect(screen.queryByRole("dialog", { name: "HR Assistant" })).toBeNull();
    expect(snapshot()).toBe(origin);
  },
);

it("closing the assistant consumes its entry before the next native Back", async () => {
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  fireEvent.click(screen.getByRole("button", { name: "Close HR Assistant" }));
  await waitFor(() => expect(snapshot()).toBe(origin));
  await nativeBack();
  expect(snapshot()).toBe("/en/hr/profile?from=home#facts");
});

it("assistant dispatch consumes its Sheet and Back restores the full Today URL", async () => {
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  fireEvent.click(screen.getByRole("button", { name: "Personal leave" }));
  await waitFor(() =>
    expect(new URLSearchParams(location.search).get("g")).toBeTruthy(),
  );
  expect(location.pathname).toBe("/en/hr/leave");
  expect(location.search).not.toContain("PERSONAL");
  expect(appHistoryIndex()).toBe(2);
  await nativeBack();
  expect(snapshot()).toBe(origin);
  expect(screen.queryByRole("dialog", { name: "HR Assistant" })).toBeNull();
});

it("keeps the assistant open and does not mint a grant when a pending write blocks dispatch", async () => {
  const { rerender } = renderScreen(<GuardedToday pending={false} />);
  await openAssistant();
  rerender(<GuardedToday pending />);
  fireEvent.click(screen.getByRole("button", { name: "Personal leave" }));
  expect(
    screen.getByRole("dialog", { name: "HR Assistant" }),
  ).toBeInTheDocument();
  expect(location.pathname).toBe("/en/hr/today");
  expect(new URLSearchParams(location.search).get("g")).toBeNull();
});

it("shows typed results inside the assistant without routing or submitting", async () => {
  state.action.mockResolvedValue({
    ok: true,
    value: {
      kind: "result",
      action: { target: "leave", leaveType: "PERSONAL", from: "2026-12-01" },
    },
  });
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  fireEvent.change(screen.getByRole("textbox", { name: "What do you need?" }), {
    target: { value: "ขอลากิจพรุ่งนี้" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("button", {
    name: /Request leave · Necessary personal leave/,
  });
  expect(location.pathname).toBe("/en/hr/today");
  expect(state.mutation).not.toHaveBeenCalled();
});

it("the tasks page links to the exact returned request and announcement and has a Today parent", () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/tasks");
  renderScreen(<HrTasksScreen />);
  expect(
    screen.getByRole("link", { name: /Update returned leave/ }),
  ).toHaveAttribute("href", "/hr/leave/leave-a");
  expect(
    screen.getByRole("link", { name: /November closure/ }),
  ).toHaveAttribute("href", "/hr/announcements/announcement-a");
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
});

it("LINE status replaces the authenticated landing with My Requests at the same depth", async () => {
  window.history.replaceState(
    { appNavigationIndex: 1 },
    "",
    "/en/hr/line?ref=abcdefghijklmnopqrstuv",
  );
  state.mutation.mockResolvedValue({
    ok: true,
    value: {
      ok: true,
      handoffId: "line-example",
      target: "REQUESTS",
      path: "/hr/requests?tab=leave",
    },
  });
  renderScreen(<HrLineScreen />);
  await waitFor(() => expect(snapshot()).toBe("/en/hr/requests?tab=leave"));
  expect(appHistoryIndex()).toBe(1);
  expect(state.mutation).toHaveBeenCalledWith({
    ref: "abcdefghijklmnopqrstuv",
  });
});

it("LINE link failures render the same neutral page and never dispatch", async () => {
  window.history.replaceState({}, "", "/en/hr/line?ref=abcdefghijklmnopqrstuv");
  state.mutation.mockResolvedValue({ ok: true, value: { ok: false } });
  renderScreen(<HrLineScreen />);
  await screen.findByText("This LINE link is unavailable");
  expect(location.pathname).toBe("/en/hr/line");
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
});

it("a LINE handoff settling after an identity switch is ignored", async () => {
  window.history.replaceState({}, "", "/en/hr/line?ref=abcdefghijklmnopqrstuv");
  let allow: (response: unknown) => void = () => undefined;
  const previous = new Promise((resolve) => {
    allow = resolve;
  });
  state.mutation.mockReturnValueOnce(previous).mockResolvedValue({ ok: false });
  const { rerender } = renderScreen(<HrLineScreen />);
  await waitFor(() => expect(state.mutation).toHaveBeenCalled());
  state.clerkUser = "clerk-user-b";
  state.identity = "org-a:user-b:employee-b";
  rerender(<HrLineScreen />);
  await act(async () =>
    allow({ ok: true, value: { ok: true, target: "REQUESTS" } }),
  );
  await screen.findByText("This LINE link is unavailable");
  expect(location.pathname).toBe("/en/hr/line");
});

it("requires explicit replace consent on the LINE account link", async () => {
  window.history.replaceState(
    {},
    "",
    "/en/hr/line?link=abcdefghijklmnopqrstuv",
  );
  state.query.set(getFunctionName(hrRefs.lineContext), {
    ok: true,
    value: {
      available: true,
      status: "linked",
      link: {
        ok: true,
        organizationName: "Yongkit Test",
        employeeName: "Employee A",
        replacesOther: true,
        replacementRef: "replacement-ref-a",
      },
    },
  });
  state.mutation.mockResolvedValue({ ok: false });
  renderScreen(<HrLineScreen />);
  expect(
    screen.getByRole("button", { name: "Confirm connection" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Use this LINE account instead" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm connection" }));
  await screen.findByRole("alert");
  expect(state.mutation).toHaveBeenCalledWith({
    link: "abcdefghijklmnopqrstuv",
    replace: true,
    replacementRef: "replacement-ref-a",
  });
});

it("direct My Requests links select the URL tab and keep the correction links separate", () => {
  window.history.replaceState({}, "", "/en/hr/requests?tab=leave");
  state.query.set(getFunctionName(hrRefs.leaveHistory), {
    ok: true,
    value: { ok: true, page: [], isDone: true },
  });
  const { rerender } = renderScreen(<HrRequestsScreen />);
  expect(screen.getByRole("link", { name: "Leave" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  window.history.replaceState(
    {},
    "",
    "/en/hr/requests?tab=time&status=RETURNED",
  );
  rerender(<HrRequestsScreen />);
  expect(
    screen.getByRole("link", { name: "Time corrections" }),
  ).toHaveAttribute("aria-current", "page");
});

it("leave consumes a grant once and protects a restored draft before prefilling", async () => {
  sessionStorage.setItem(
    "hr:leave-draft",
    JSON.stringify({
      identity: state.identity,
      expiresAt: Date.now() + 60000,
      type: "ANNUAL",
      from: "2026-12-10",
      to: "2026-12-11",
    }),
  );
  const grant = issueLeaveGrant(state.identity, "en", {
    type: "PERSONAL",
    from: "2026-12-01",
    to: "2026-12-02",
  });
  window.history.replaceState({}, "", `/en/hr/leave?new=1&g=${grant}`);
  renderScreen(
    <LeaveForm employeeId="employee-a" types={["ANNUAL", "PERSONAL"]} />,
  );
  const replace = await screen.findByRole("button", {
    name: "Use assistant details",
  });
  expect(takeLeaveGrant(grant, state.identity, "en")).toBeUndefined();
  fireEvent.click(replace);
  await screen.findByText(
    "The assistant filled in some details. Review them before sending",
  );
  expect(screen.getByDisplayValue("2026-12-01")).toBeInTheDocument();
  expect(state.mutation).not.toHaveBeenCalled();
});

it("an organization administrator sees a fixed conflict when an OA is already claimed", async () => {
  window.history.replaceState({}, "", "/en/hr/line");
  state.admin = true;
  state.query.set(getFunctionName(hrRefs.lineContext), {
    ok: true,
    value: { available: false, status: "none" },
  });
  state.query.set(getFunctionName(hrRefs.lineAdminStatus), {
    ok: true,
    value: { connection: null },
  });
  state.action.mockRejectedValue({ data: { code: "LINE_OA_IN_USE" } });
  renderScreen(<HrLineScreen />);
  fireEvent.change(screen.getByLabelText(/Channel secret/), {
    target: { value: "example test secret" },
  });
  fireEvent.change(screen.getByLabelText(/Channel access token/), {
    target: { value: "example test token" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify and connect" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText(/Channel secret/)).toHaveValue("");
  expect(screen.getByLabelText(/Channel access token/)).toHaveValue("");
});

it("saved LINE leave links to its exact request and chat after explicit confirmation", async () => {
  const grant = issueLeaveGrant(
    state.identity,
    "en",
    {
      type: "PERSONAL",
      from: "2026-12-01",
      to: "2026-12-01",
    },
    "line-handoff",
  );
  window.history.replaceState({}, "", `/en/hr/leave?new=1&g=${grant}`);
  state.query.set(getFunctionName(hrRefs.lineContext), {
    ok: true,
    value: { available: true, status: "linked", basicId: "@hr-example" },
  });
  state.action.mockResolvedValue({
    ok: true,
    value: {
      ok: true,
      previewHash: "preview-a",
      type: "PERSONAL",
      days: 1,
      paidDays: 1,
      payPercent: 100,
      dates: ["2026-12-01"],
    },
  });
  state.mutation.mockResolvedValue({
    ok: true,
    value: { written: true, documentId: "request-a", status: "PENDING" },
  });
  renderScreen(
    <LeaveForm employeeId="employee-a" types={["ANNUAL", "PERSONAL"]} />,
  );
  await screen.findByText(
    "The assistant filled in some details. Review them before sending",
  );
  fireEvent.change(screen.getByLabelText(/^Reason/), {
    target: { value: "Fixture reason" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  const checkbox = await screen.findByRole("checkbox", {
    name: "I checked the charged dates and pay.",
  });
  expect(state.mutation).not.toHaveBeenCalled();
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  expect(
    await screen.findByRole("link", { name: "View request details" }),
  ).toHaveAttribute("href", "/hr/leave/request-a");
  expect(
    await screen.findByRole("link", { name: "Back to LINE" }),
  ).toHaveAttribute("href", "https://line.me/R/oaMessage/%40hr-example");

  state.mutation.mockResolvedValueOnce({
    ok: true,
    value: { written: true, documentId: "request-b", status: "PENDING" },
  });
  fireEvent.change(screen.getByLabelText(/^Start date/), {
    target: { value: "2026-12-02" },
  });
  fireEvent.change(screen.getByLabelText(/^End date/), {
    target: { value: "2026-12-02" },
  });
  fireEvent.change(screen.getByLabelText(/^Reason/), {
    target: { value: "Second request" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Preview leave charges" }),
  );
  fireEvent.click(
    await screen.findByRole("checkbox", {
      name: "I checked the charged dates and pay.",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  expect(
    await screen.findByRole("link", { name: "View request details" }),
  ).toHaveAttribute("href", "/hr/leave/request-b");
  expect(screen.queryByRole("link", { name: "Back to LINE" })).toBeNull();
});

it.each(["COMMITTED", "FENCED"] as const)(
  "leave reload reconciles an uncertain write before restoring any dates (%s)",
  async (status) => {
    state.identity = `org-a:user-a:employee-${status}`;
    const employee = `employee-${status}`;
    window.history.replaceState({}, "", "/en/hr/leave?new=1");
    sessionStorage.setItem(
      `hr-request:${state.identity}|leave-submit:${employee}`,
      JSON.stringify({
        version: 1,
        requestId: "pending-request-a",
        operation: "hr.leave.submit",
      }),
    );
    sessionStorage.setItem(
      "hr:leave-draft",
      JSON.stringify({
        identity: state.identity,
        expiresAt: Date.now() + 60000,
        type: "ANNUAL",
        from: "2026-12-10",
        to: "2026-12-11",
      }),
    );
    state.mutation.mockResolvedValue({
      ok: true,
      value: { resolved: true, status },
    });
    renderScreen(
      <LeaveForm employeeId={employee} types={["ANNUAL", "PERSONAL"]} />,
    );
    expect(screen.getByLabelText(/^Start date/)).toHaveValue("");
    const check = await screen.findByRole("button", {
      name: "Check previous write",
    });
    fireEvent.click(check);
    await waitFor(() => expect(check).not.toBeInTheDocument());
    if (status === "COMMITTED") {
      await waitFor(() =>
        expect(sessionStorage.getItem("hr:leave-draft")).toBeNull(),
      );
      expect(screen.getByLabelText(/^Start date/)).toHaveValue("");
    } else {
      await waitFor(() =>
        expect(screen.getByLabelText(/^Start date/)).toHaveValue("2026-12-10"),
      );
    }
    expect(screen.getByLabelText(/^Reason/)).toHaveValue("");
  },
);

it("typed service failure offers a retry without closing the assistant", async () => {
  state.action
    .mockRejectedValueOnce(new Error("Service unavailable"))
    .mockResolvedValue({
      ok: true,
      value: { kind: "result", action: { target: "requests" } },
    });
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  fireEvent.change(screen.getByRole("textbox", { name: "What do you need?" }), {
    target: { value: "My requests" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByText("Select to open in Yongkit");
  expect(location.pathname).toBe("/en/hr/today");
});

it("a typed rate limit leaves quick actions usable and disables the input for the advised time", async () => {
  state.action.mockResolvedValue({
    ok: true,
    value: { kind: "rate_limited", retryAfterMs: 120_000 },
  });
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  const input = screen.getByRole("textbox", { name: "What do you need?" });
  fireEvent.change(input, { target: { value: "My requests" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Try again in 2 min, or choose from the menu");
  expect(input).toBeDisabled();
  expect(screen.getByRole("button", { name: "Personal leave" })).toBeEnabled();
});

it("hides leave and payslip actions when their capabilities are off", async () => {
  state.query.set(getFunctionName(hrRefs.assistantMenu), {
    ok: true,
    value: { leave: false, payslips: false },
  });
  renderScreen(<HrAssistantEntry />);
  await openAssistant();
  expect(screen.queryByRole("button", { name: "Personal leave" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Payslips" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "My requests" }),
  ).toBeInTheDocument();
});
