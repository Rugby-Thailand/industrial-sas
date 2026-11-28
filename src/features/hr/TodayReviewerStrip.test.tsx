import { cleanup, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-134: a reviewer's Today leads with what waits for them; an employee
 * without review permission sees no strip and never reads reviewer counts.
 */
const state = vi.hoisted(() => ({
  query: vi.fn(),
  permissions: ["hr.self.access", "hr.team.review"],
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: state.permissions,
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-10-12",
    identityKey: "org:reviewer",
    sites: [{ id: "site-1", code: "HQ", name: "Head office" }],
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/hr/today",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { hrRefs } from "@/lib/convex/hrApi";
import { HrTodayScreen } from "./TodayScreen";

const envelope = (value: unknown) => ({ ok: true, requestId: "q", value });
const summaryName = getFunctionName(hrRefs.reviewSummary);
const teamName = getFunctionName(hrRefs.teamToday);
const at = (hhmm: string) => Date.parse(`2026-10-12T${hhmm}:00+07:00`);
const team = {
  ok: true,
  today: "2026-10-12",
  timezone: "Asia/Bangkok",
  rows: [
    {
      employeeId: "e1",
      code: "E1",
      name: "Somchai",
      status: "NOT_IN",
      plan: { kind: "SCHEDULED", startAt: at("08:30"), endAt: at("17:30") },
    },
    {
      employeeId: "e2",
      code: "E2",
      name: "Malee",
      status: "WORKING",
      plan: { kind: "SCHEDULED", startAt: at("08:30"), endAt: at("17:30") },
      clockInAt: at("08:20"),
    },
    {
      employeeId: "e3",
      code: "E3",
      name: "Anan",
      status: "WORKING",
      plan: { kind: "SCHEDULED", startAt: at("08:30"), endAt: at("17:30") },
      clockInAt: at("08:25"),
    },
    {
      employeeId: "e4",
      code: "E4",
      name: "Dao",
      status: "ON_LEAVE",
      plan: { kind: "SCHEDULED", startAt: at("08:30"), endAt: at("17:30") },
    },
  ],
};
const todayName = getFunctionName(hrRefs.today);
let summary: Record<string, unknown> = {};
beforeEach(() => {
  state.permissions = ["hr.self.access", "hr.team.review"];
  summary = {
    ok: true,
    leave: 3,
    leavePending: 2,
    cancellations: 1,
    corrections: 1,
    complete: true,
  };
  state.query.mockReset();
  state.query.mockImplementation((name: string) =>
    name === summaryName
      ? envelope(summary)
      : name === teamName
        ? envelope(team)
        : name === todayName
          ? envelope({ state: "NOT_LINKED" })
          : undefined,
  );
  window.history.replaceState({}, "", "/en/hr/today");
});
afterEach(cleanup);

it.each([
  ["en", "Waiting for your review", "2 leave requests", "1 time correction"],
  ["th", "รอคุณตรวจ", "คำขอลา 2 รายการ", "คำขอแก้เวลา 1 รายการ"],
] as const)(
  "a reviewer's %s Today opens each waiting queue",
  (locale, label, leave, corrections) => {
    renderWithIntl(<HrTodayScreen />, { locale });
    const strip = screen.getByRole("navigation", { name: label });
    // Each count opens Approvals filtered to that kind of work.
    expect(within(strip).getByRole("link", { name: leave })).toHaveAttribute(
      "href",
      "/hr/approvals?type=LEAVE",
    );
    expect(
      within(strip).getByRole("link", { name: corrections }),
    ).toHaveAttribute("href", "/hr/approvals?type=CORRECTION");
    expect(
      within(strip)
        .getAllByRole("link")
        .some(
          (link) =>
            link.getAttribute("href") === "/hr/approvals?type=CANCELLATION",
        ),
    ).toBe(true);
    expect(
      within(strip)
        .getAllByRole("link")
        .some((link) => link.getAttribute("href") === "/hr/approvals"),
    ).toBe(true);
    // The reviewer's own (unlinked) day still renders below.
    expect(screen.getByTestId("hr-not-linked")).toBeInTheDocument();
  },
);

it("says nothing waits, and marks bounded counts as at least", () => {
  summary = { ok: true, leave: 0, corrections: 0, complete: true };
  const view = renderWithIntl(<HrTodayScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.getByTestId("hr-today-review-strip")).toHaveTextContent(
    "Nothing waiting",
  );
  summary = { ok: true, leave: 99, corrections: 0, complete: false };
  view.rerender(<HrTodayScreen />);
  expect(
    screen.getByRole("link", { name: "At least 99 leave requests" }),
  ).toBeInTheDocument();
  // Unconfirmed zeros still link to their lists; nothing claims "none".
  expect(
    screen.getByRole("link", { name: "Check leave cancellations" }),
  ).toHaveAttribute("href", "/hr/approvals?type=CANCELLATION");
  expect(
    screen.getByRole("link", { name: "Check time corrections" }),
  ).toHaveAttribute("href", "/hr/approvals?type=CORRECTION");
  expect(screen.getByTestId("hr-today-review-strip")).not.toHaveTextContent(
    "Nothing waiting",
  );
});

it.each([
  ["en", "Not in yet · 1", "Working · 2", "On leave · 1", "Show all 4 people"],
  ["th", "ยังไม่เข้า · 1", "ทำงาน · 2", "ลา · 1", "ดูทั้งหมด 4 คน"],
] as const)(
  "the %s team today leads with counts and lists who is not in first",
  (locale, notIn, working, onLeave, show) => {
    renderWithIntl(<HrTodayScreen />, { locale });
    const panel = screen.getByTestId("hr-team-today");
    const counts = within(panel).getByTestId("hr-team-counts");
    expect(counts).toHaveTextContent(notIn);
    expect(counts).toHaveTextContent(working);
    expect(counts).toHaveTextContent(onLeave);
    expect(within(panel).getByText(show)).toBeInTheDocument();
    const rows = within(panel).getAllByRole("listitem").slice(3);
    expect(rows[0]).toHaveTextContent("Somchai");
    // A supervisor reads their reports: no site is named.
    expect(
      state.query.mock.calls.filter(([name]) => name === teamName).at(-1)?.[1],
    ).not.toHaveProperty("warehouseId");
  },
);

it("HR reads the team of their site", () => {
  state.permissions = ["hr.self.access", "hr.team.review", "hr.admin.manage"];
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  expect(
    state.query.mock.calls.filter(([name]) => name === teamName).at(-1)?.[1],
  ).toMatchObject({ warehouseId: "site-1" });
});

it("an employee without review permission sees no strip and never reads reviewer counts", () => {
  state.permissions = ["hr.self.access"];
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  expect(screen.queryByTestId("hr-today-review-strip")).toBeNull();
  expect(screen.queryByTestId("hr-team-today")).toBeNull();
  expect(state.query.mock.calls.some(([name]) => name === teamName)).toBe(
    false,
  );
  expect(state.query.mock.calls.some(([name]) => name === summaryName)).toBe(
    false,
  );
});

it("links each count to exactly the disjoint range it counts, flags older work without a number, and opens draft periods", () => {
  state.permissions = [
    "hr.self.access",
    "hr.team.review",
    "hr.admin.manage",
    "hr.period.close",
  ];
  summary = {
    ok: true,
    leave: 0,
    leavePending: 0,
    cancellations: 0,
    corrections: 3,
    leaveComplete: true,
    window: { from: "2026-09-29", to: "2026-10-12" },
    correctionsInWindow: 1,
    correctionsInWindowComplete: true,
    earlierCorrections: {
      from: "2026-08-29",
      to: "2026-09-28",
      count: 2,
      complete: true,
    },
    olderCorrections: { from: "2026-08-10", to: "2026-08-28", known: true },
    draftPeriods: { count: 3, complete: true },
    complete: true,
  };
  const view = renderWithIntl(<HrTodayScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  const strip = () => screen.getByTestId("hr-today-review-strip");
  const hrefOf = (name: RegExp | string) =>
    within(strip()).getByRole("link", { name }).getAttribute("href");
  expect(hrefOf("1 time correction (last 14 days)")).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-09-29&to=2026-10-12",
  );
  // The earlier count opens exactly its own 31 days, never the window too.
  expect(hrefOf(/^2 time corrections, /)).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-08-29&to=2026-09-28",
  );
  expect(hrefOf(/^Older time corrections, from /)).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-08-10&to=2026-08-28",
  );
  expect(hrefOf("Open days, last 14 days")).toBe(
    "/hr/approvals?type=OPEN_DAY&from=2026-09-29&to=2026-10-12",
  );
  expect(hrefOf("3 periods not yet closed")).toBe("/hr/periods?status=DRAFT");
  // A single count read up to its bound keeps its "+"; older work that
  // could not be located says only where to look.
  summary = {
    ...summary,
    correctionsInWindowComplete: false,
    earlierCorrections: {
      from: "2026-08-29",
      to: "2026-09-28",
      count: 1,
      complete: false,
    },
    olderCorrections: { from: "2026-07-29", to: "2026-08-28", known: false },
    draftPeriods: { count: 1, complete: false },
  };
  view.rerender(<HrTodayScreen />);
  expect(hrefOf("At least 1 time correction (last 14 days)")).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-09-29&to=2026-10-12",
  );
  expect(hrefOf(/^At least 1 time correction, /)).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-08-29&to=2026-09-28",
  );
  expect(hrefOf("Look for older time corrections")).toBe(
    "/hr/approvals?type=CORRECTION&from=2026-07-29&to=2026-08-28",
  );
  expect(hrefOf("At least 1 period not yet closed")).toBe(
    "/hr/periods?status=DRAFT",
  );
  expect(within(strip()).queryByText(/^Older time corrections/)).toBeNull();
});

it("keeps the Thai at-least marker on every count", () => {
  summary = {
    ok: true,
    leave: 1,
    leavePending: 1,
    cancellations: 0,
    corrections: 0,
    leaveComplete: false,
    complete: false,
  };
  renderWithIntl(<HrTodayScreen />, { locale: "th" });
  expect(
    screen.getByRole("link", { name: "คำขอลา อย่างน้อย 1 รายการ" }),
  ).toBeInTheDocument();
});

it("links an unconfirmed zero to its exact range instead of saying nothing waits", () => {
  summary = {
    ok: true,
    leave: 0,
    leavePending: 0,
    cancellations: 0,
    corrections: 0,
    leaveComplete: false,
    window: { from: "2026-09-29", to: "2026-10-12" },
    correctionsInWindow: 0,
    correctionsInWindowComplete: false,
    earlierCorrections: {
      from: "2026-08-29",
      to: "2026-09-28",
      count: 0,
      complete: false,
    },
    olderCorrections: null,
    complete: false,
  };
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  const strip = screen.getByTestId("hr-today-review-strip");
  expect(strip).not.toHaveTextContent("Nothing waiting");
  expect(
    within(strip).getByRole("link", { name: "Check leave requests" }),
  ).toHaveAttribute("href", "/hr/approvals?type=LEAVE");
  expect(
    within(strip).getByRole("link", { name: "Check leave cancellations" }),
  ).toHaveAttribute("href", "/hr/approvals?type=CANCELLATION");
  expect(
    within(strip).getByRole("link", {
      name: "Check time corrections (last 14 days)",
    }),
  ).toHaveAttribute(
    "href",
    "/hr/approvals?type=CORRECTION&from=2026-09-29&to=2026-10-12",
  );
  expect(
    within(strip).getByRole("link", { name: /^Check time corrections, / }),
  ).toHaveAttribute(
    "href",
    "/hr/approvals?type=CORRECTION&from=2026-08-29&to=2026-09-28",
  );
});
