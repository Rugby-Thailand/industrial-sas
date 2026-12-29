import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  access: {
    status: "READY",
    permissions: ["hr.self.access"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-31",
    sites: [],
  },
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/requests",
}));

import {
  HrFrozenPeriodsScreen,
  HrFrozenPeriodDetailScreen,
} from "./FrozenPeriodsScreen";
import { HrHolidaysScreen } from "./HolidaysScreen";
import { HrHistoryScreen } from "./HistoryScreen";
import { HrRequestsScreen } from "./requests/RequestsPage";
import { HrOneRequestScreen } from "./requests/OneRequest";

const envelope = (value: unknown) => ({ ok: true, value });
const employee = {
  id: "employee",
  code: "EMP",
  displayName: "Employee",
  site: { id: "site", name: "Main workplace" },
};
const calendar = {
  ok: true,
  employee,
  year: 2026,
  today: "2026-12-31",
  timezone: "Asia/Bangkok",
  complete: true,
  holidays: [{ id: "holiday", date: "2026-12-31", name: "Year end" }],
  nextHoliday: { id: "holiday", date: "2026-12-31", name: "Year end" },
};

beforeEach(() => {
  state.query.mockReset();
  state.access.permissions = ["hr.self.access"];
});
afterEach(() => cleanup());

it("does not query holiday data without employee access", () => {
  state.access.permissions = [];
  renderWithIntl(<HrHolidaysScreen />, {
    hrWorkflow: "holidays",
    locale: "en",
  });
  expect(state.query).not.toHaveBeenCalled();
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
});

it("converts the Thai Buddhist year to the canonical query and recovers an empty year", () => {
  state.query.mockImplementation((_ref, args: { year: number }) =>
    envelope(
      args.year === 2026
        ? calendar
        : { ...calendar, year: args.year, holidays: [], nextHoliday: null },
    ),
  );
  renderWithIntl(<HrHolidaysScreen />, {
    hrWorkflow: "holidays",
    locale: "th",
  });
  expect(screen.getByRole("heading", { name: "2569" })).toBeVisible();
  expect(state.query).toHaveBeenCalledWith("hr/self:holidays", {
    clockRefresh: expect.any(Number),
    year: 2026,
  });
  fireEvent.click(screen.getByRole("button", { name: "ปีถัดไป" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/self:holidays", {
    clockRefresh: expect.any(Number),
    year: 2027,
  });
  expect(screen.getByText("ยังไม่ได้กำหนดวันหยุดปี 2570")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "ดาวน์โหลดรายการ" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "ปีก่อน" }));
  expect(screen.getByRole("heading", { name: "2569" })).toBeVisible();
  expect(screen.getAllByText("Year end")).not.toHaveLength(0);
});

it("shows next January only after the next-year calendar finishes loading", () => {
  let january: unknown;
  state.query.mockImplementation((_ref, args: { year: number }) =>
    args.year === 2026
      ? envelope({ ...calendar, holidays: [], nextHoliday: null })
      : january,
  );
  const view = renderWithIntl(<HrHolidaysScreen />, {
    hrWorkflow: "holidays",
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.queryByText("2027 is not set yet")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Next holiday" }),
  ).not.toBeInTheDocument();
  january = envelope({
    ...calendar,
    year: 2027,
    holidays: [{ id: "jan", date: "2027-01-01", name: "New year" }],
    nextHoliday: { id: "jan", date: "2027-01-01", name: "New year" },
  });
  view.rerender(<HrHolidaysScreen />);
  const next = within(screen.getByRole("group", { name: "Next holiday" }));
  expect(next.getByText("New year")).toBeVisible();
  expect(next.getByText("tomorrow")).toBeVisible();
});

it("shows refused holiday queries without offering an export", () => {
  state.query.mockReturnValue(envelope({ ok: false, code: "HR_NOT_LINKED" }));
  renderWithIntl(<HrHolidaysScreen />, {
    hrWorkflow: "holidays",
    locale: "en",
  });
  expect(screen.getByTestId("hr-error")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Download list" }),
  ).not.toBeInTheDocument();
});

it("lists everything sent, says what came back, and shows more on request", () => {
  const item = {
    source: "CORRECTION",
    id: "fix",
    kind: "TIME_FIX",
    status: "RETURNED",
    from: "2026-12-30",
    to: "2026-12-30",
    startAt: 0,
    endAt: 1,
    reason: "Recent correction",
    note: "Which gate?",
    submittedAt: 2,
    version: 1,
  };
  state.query.mockImplementation((ref, args: { limit: number }) => {
    if (ref !== "hr/myRequests:list") return undefined;
    return envelope({
      ok: true,
      today: "2026-12-31",
      timezone: "Asia/Bangkok",
      items: [
        item,
        {
          ...item,
          source: "REQUEST",
          id: "swap",
          kind: "SHIFT_SWAP",
          details: { kind: "SHIFT_SWAP" },
          status: "PENDING",
          note: undefined,
          reason: "Doctor",
          waitingFor: { hr: false, names: ["Thana Klahan"] },
        },
      ],
      complete: args.limit > 20,
    });
  });
  window.history.replaceState({}, "", "/en/hr/requests");
  renderWithIntl(<HrRequestsScreen />, {
    hrWorkflow: "requests",
    locale: "en",
  });
  fireEvent.click(screen.getByRole("tab", { name: "Sent" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/myRequests:list", {
    limit: 20,
  });
  expect(
    screen.getByRole("link", { name: /Recent correction/ }),
  ).toHaveAttribute("href", "/hr/requests/fix");
  expect(screen.getByText("“Which gate?”")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Correct and send again" }),
  ).toHaveAttribute("href", "/hr/requests?edit=fix");
  expect(screen.getByText("With Thana K.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/myRequests:list", {
    limit: 60,
  });
  expect(window.location.search).toBe("?view=sent&show=60");
  expect(
    screen.queryByRole("button", { name: "Show more" }),
  ).not.toBeInTheDocument();
});

it("goes on past the most one answer holds, and lists each request once", () => {
  const sent = (id: number) => ({
    source: "LEAVE",
    id: `leave-${id}`,
    kind: "LEAVE",
    leaveType: "ANNUAL",
    status: "APPROVED",
    from: "2026-01-05",
    to: "2026-01-05",
    days: 1,
    reason: `Trip ${id}`,
    submittedAt: id,
    version: 1,
  });
  // 150 requests, the last one sent first; an answer holds 99.
  const all = Array.from({ length: 150 }, (_, index) => sent(150 - index));
  state.query.mockImplementation(
    (_name, { limit, before }: { limit: number; before?: number }) => {
      const rest = all.filter(
        ({ submittedAt }) => before === undefined || submittedAt <= before,
      );
      return envelope({
        ok: true,
        employeeId: "me",
        today: "2026-12-26",
        timezone: "Asia/Bangkok",
        items: rest.slice(0, limit),
        complete: rest.length <= limit,
      });
    },
  );
  window.history.replaceState({}, "", "/en/hr/requests?view=sent&show=100");
  renderWithIntl(<HrRequestsScreen />, {
    hrWorkflow: "requests",
    locale: "en",
  });
  const trips = () =>
    screen.getAllByText(/^Trip \d+$/).map((trip) => trip.textContent);
  expect(trips()).toEqual(all.slice(0, 100).map(({ reason }) => reason));
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(trips()).toHaveLength(140);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(trips()).toEqual(all.map(({ reason }) => reason));
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("shows what happened to a request in the organization timezone", () => {
  const at = Date.parse("2026-12-31T18:30:00Z");
  state.query.mockReturnValue(
    envelope({
      ok: true,
      employeeId: "me",
      today: "2027-01-02",
      timezone: "Asia/Bangkok",
      item: {
        source: "CORRECTION",
        id: "exact-request",
        kind: "TIME_FIX",
        status: "RETURNED",
        from: "2026-12-31",
        to: "2026-12-31",
        startAt: at,
        endAt: at + 3_600_000,
        reason: "Correction",
        submittedAt: at,
        version: 1,
      },
      attachments: [],
      leave: null,
      day: {
        clocked: { startAt: null, endAt: null },
        planned: { startAt: null, endAt: null },
      },
      changedSince: false,
      earlier: [],
      history: [
        { action: "SUBMITTED", at, name: "Employee" },
        {
          action: "RETURNED",
          at: at + 60_000,
          name: "Supervisor",
          reason: "Please explain",
        },
      ],
    }),
  );
  renderWithIntl(<HrOneRequestScreen requestId="exact-request" />, {
    hrWorkflow: "requests",
    locale: "en",
  });
  expect(screen.getByText(/1 Jan 2027, 01:30/)).toBeInTheDocument();
  expect(screen.getByText("Please explain")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "See that day" })).toHaveAttribute(
    "href",
    "/hr/time?day=2026-12-31",
  );
});

it("reconciles summary filters to the exact bounded attendance rows", () => {
  const rows = [
    { businessDate: "2026-12-29", status: "READY", workedMinutes: 480 },
    {
      businessDate: "2026-12-30",
      status: "EXCEPTION",
      issue: "MISSING_END",
      workedMinutes: 0,
    },
    { businessDate: "2026-12-31", status: "IN_PROGRESS", workedMinutes: 0 },
  ].map((row) => ({
    ...row,
    plan: { kind: "SCHEDULED", startTime: "08:30", endTime: "17:30" },
  }));
  state.query.mockReturnValue(
    envelope({ ok: true, timezone: "Asia/Bangkok", rows }),
  );
  // The list opens for an address with a range; without one it is a month.
  window.history.replaceState(
    {},
    "",
    "/en/hr/time?from=2026-12-01&to=2026-12-31",
  );
  renderWithIntl(<HrHistoryScreen />, { hrWorkflow: "history", locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: /Needs review\s*1/ }));
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(
    screen.getByText("Showing 1 day of 3 days in the selected range."),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Calendar month"), {
    target: { value: "2026-11" },
  });
  expect(state.query).toHaveBeenLastCalledWith("hr/self:history", {
    clockRefresh: expect.any(Number),
    from: "2026-11-01",
    to: "2026-11-30",
  });
});

it("distinguishes empty frozen history batches from exhausted personal history", () => {
  state.query.mockImplementation((_ref, args: { cursor?: string }) =>
    envelope({
      ok: true,
      items: [],
      isDone: Boolean(args.cursor),
      continueCursor: args.cursor ? "" : "next",
    }),
  );
  renderWithIntl(<HrFrozenPeriodsScreen />, {
    hrWorkflow: "frozen",
    locale: "en",
  });
  expect(
    screen.getByText("No personal records in this batch"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("No closed periods found")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});
it("shows captured original punches separately and leaves older originals unknown", () => {
  const at = Date.parse("2026-10-01T01:30:00Z");
  state.query.mockReturnValue(
    envelope({
      ok: true,
      version: {
        id: "exact",
        from: "2026-10-01",
        to: "2026-10-02",
        revision: 2,
        closedAt: at,
        timezone: "Asia/Bangkok",
        siteCode: "S1",
        siteName: "Frozen workplace",
      },
      employee: { code: "EMP", name: "Frozen name" },
      summary: {
        workedMinutes: 480,
        outsideShiftMinutes: 0,
        leaveDays: 0,
        absentDays: 0,
      },
      rows: [
        {
          date: "2026-10-01",
          originalCaptured: true,
          originalStart: at,
          effectiveStart: at + 3600000,
          effectiveEnd: at + 3600000 * 9,
          workedMinutes: 480,
          outsideShiftMinutes: 0,
          disposition: "WORKED",
        },
        {
          date: "2026-10-02",
          originalCaptured: false,
          effectiveStart: at,
          workedMinutes: 0,
          outsideShiftMinutes: 0,
          disposition: "NONWORKING",
        },
      ],
    }),
  );
  renderWithIntl(<HrFrozenPeriodDetailScreen versionId="exact" />, {
    hrWorkflow: "frozen",
    locale: "en",
  });
  expect(state.query).toHaveBeenCalledWith("hr/selfPeriods:detail", {
    versionId: "exact",
  });
  expect(
    screen.getByText("Not captured in this older version"),
  ).toBeInTheDocument();
  const row = screen.getAllByRole("row")[1]!;
  expect(within(row).getByText("09:30")).toBeInTheDocument();
  expect(within(row).getByText("08:30")).toBeInTheDocument();
});
it("does not request frozen employee data without permission", () => {
  state.access.permissions = [];
  renderWithIntl(<HrFrozenPeriodDetailScreen versionId="forged" />, {
    hrWorkflow: "frozen",
    locale: "en",
  });
  expect(state.query).not.toHaveBeenCalled();
});
