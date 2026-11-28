import {
  waitFor,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  download: vi.fn(),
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
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const result = state.query(getFunctionName(ref), args);
    if (result instanceof Error) throw result;
    return result;
  },
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    const result =
      args === "skip" ? undefined : state.query(getFunctionName(query), args);
    if (result instanceof Error) return { status: "error", error: result };
    if (result === undefined) return { status: "pending" };
    return { status: "success", data: result };
  },
}));
vi.mock("@/lib/csv", () => ({
  downloadCsv: (name: string, content: string) => state.download(name, content),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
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
import { HrHolidaysScreen, HrUpcomingHoliday } from "./HolidaysScreen";
import { HrHistoryScreen } from "./HistoryScreen";
import { HrRequestDetailScreen, HrRequestsScreen } from "./RequestsScreen";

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
  state.download.mockReset();
  state.access.permissions = ["hr.self.access"];
});
afterEach(() => cleanup());

it("does not query holiday data without employee access", () => {
  state.access.permissions = [];
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  expect(state.query).not.toHaveBeenCalled();
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
});

it("converts the Thai Buddhist year to the canonical query and recovers an empty year", () => {
  window.history.replaceState({}, "", "/th/hr/holidays");
  state.query.mockImplementation((_ref, args: { year: number }) =>
    envelope(
      args.year === 2026
        ? calendar
        : { ...calendar, year: args.year, holidays: [], nextHoliday: null },
    ),
  );
  renderWithIntl(<HrHolidaysScreen />, { locale: "th" });
  expect(screen.getByTestId("hr-holidays-year")).toHaveTextContent("พ.ศ. 2569");
  expect(state.query).toHaveBeenCalledWith("hr/self:holidays", {
    clockRefresh: expect.any(Number),
    year: 2026,
  });
  fireEvent.click(screen.getByRole("button", { name: "ปีถัดไป พ.ศ. 2570" }));
  expect(screen.getByTestId("hr-holidays-year")).toHaveTextContent("พ.ศ. 2570");
  expect(new URLSearchParams(window.location.search).get("year")).toBe("2027");
  expect(screen.getByText("ยังไม่กำหนดวันหยุดสำหรับปีนี้")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "ดาวน์โหลดทั้งปี พ.ศ. 2570 (CSV)" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "ปีปัจจุบัน" }));
  expect(screen.getByTestId("hr-holidays-year")).toHaveTextContent("พ.ศ. 2569");
  expect(screen.getByText("Year end")).toBeInTheDocument();
});

it("defaults to upcoming holidays, keeps the whole year reachable and offers next year at its end", () => {
  window.history.replaceState({}, "", "/en/hr/holidays");
  const year = {
    ...calendar,
    holidays: [
      { id: "jan", date: "2026-01-01", name: "New Year's Day" },
      { id: "dec", date: "2026-12-31", name: "Year end" },
    ],
  };
  state.query.mockImplementation((_ref, args: { year: number }) =>
    envelope(
      args.year === 2026
        ? year
        : {
            ...calendar,
            year: args.year,
            holidays: [{ id: "next", date: "2027-01-01", name: "New Year" }],
            nextHoliday: { id: "next", date: "2027-01-01", name: "New Year" },
          },
    ),
  );
  const view = renderWithIntl(<HrHolidaysScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.getByRole("radio", { name: "Upcoming" })).toBeChecked();
  expect(screen.getByText("Year end")).toBeInTheDocument();
  expect(screen.queryByText("New Year's Day")).toBeNull();
  // Upcoming continues into next year's calendar for the same site.
  expect(screen.getByText("New Year")).toBeInTheDocument();
  // The export is the whole selected year, whatever the view shows.
  expect(
    screen.getByRole("button", { name: "Download all of 2026 (CSV)" }),
  ).toBeEnabled();
  fireEvent.click(screen.getByRole("radio", { name: "Whole year" }));
  expect(screen.getByText("New Year's Day")).toBeInTheDocument();
  expect(new URLSearchParams(window.location.search).get("view")).toBe("all");
  // After the last holiday of the year, Upcoming points to next year.
  fireEvent.click(screen.getByRole("radio", { name: "Upcoming" }));
  state.access.today = "2027-01-01";
  state.query.mockImplementation((_ref, args: { year: number }) =>
    envelope(
      args.year === 2027
        ? {
            ...calendar,
            year: 2027,
            today: "2027-01-01",
            holidays: [{ id: "old", date: "2026-12-31", name: "Year end" }],
            nextHoliday: null,
          }
        : { ...calendar, year: args.year, holidays: [], nextHoliday: null },
    ),
  );
  view.rerender(<HrHolidaysScreen />);
  expect(
    screen.getByText("No holidays in the next 12 months"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show next year" }));
  expect(new URLSearchParams(window.location.search).get("year")).toBe("2028");
  state.access.today = "2026-12-31";
});

it("keeps the selected-year holidays and CSV available while retrying the next year", async () => {
  window.history.replaceState({}, "", "/en/hr/holidays");
  let next: unknown;
  let firstClock: number | undefined;
  state.query.mockImplementation(
    (_ref, args: { year: number; clockRefresh?: number }) => {
      if (args.year === 2026) return envelope(calendar);
      if (next !== undefined && args.clockRefresh !== firstClock) return next;
      return { ok: false, reason: "ACCESS_DENIED" };
    },
  );
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  firstClock = state.query.mock.calls.find(
    ([, args]) => args.year === 2027,
  )?.[1].clockRefresh;
  expect(screen.getByText("Year end")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Download all of 2026 (CSV)" }),
  ).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not load next year's holidays",
  );
  expect(screen.queryByText(/in the next 12 months/)).toBeNull();
  next = envelope({
    ...calendar,
    year: 2027,
    holidays: [{ id: "new-year", date: "2027-01-01", name: "New year" }],
    nextHoliday: { id: "new-year", date: "2027-01-01", name: "New year" },
  });
  const historyLength = window.history.length;
  fireEvent.click(screen.getByRole("button", { name: "Retry next year" }));
  expect(await screen.findByText("New year")).toBeVisible();
  expect(window.history.length).toBe(historyLength);
  expect(window.location.pathname + window.location.search).toBe(
    "/en/hr/holidays",
  );
  expect(screen.getByTestId("hr-holidays-year")).toHaveFocus();
  expect(screen.getByText(/2 holidays in the next 12 months/)).toBeVisible();
});

it("keeps the selected year on screen after a thrown next-calendar query error", () => {
  window.history.replaceState({}, "", "/en/hr/holidays");
  state.query.mockImplementation((_ref, args: { year: number }) =>
    args.year === 2026 ? envelope(calendar) : new Error("Socket closed"),
  );
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  expect(screen.getByText("Year end")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Download all of 2026 (CSV)" }),
  ).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "The upcoming calendar is incomplete.",
  );
  expect(screen.getByRole("button", { name: "Retry next year" })).toBeEnabled();
});

it("does not mix a newer workplace calendar with the previous workplace", () => {
  window.history.replaceState({}, "", "/en/hr/holidays");
  state.query.mockImplementation((_ref, args: { year: number }) =>
    args.year === 2026
      ? envelope({ ...calendar, holidays: [] })
      : envelope({
          ...calendar,
          year: args.year,
          employee: {
            ...employee,
            site: { id: "other", name: "Other workplace" },
          },
          holidays: [
            {
              id: "other-holiday",
              date: "2027-01-01",
              name: "Other calendar holiday",
            },
          ],
        }),
  );
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  expect(screen.queryByText("Other calendar holiday")).toBeNull();
  expect(screen.queryByText("No holidays in the next 12 months")).toBeNull();
  expect(screen.getByRole("button", { name: "Retry next year" })).toBeEnabled();
});

it("shows next January only after the next-year calendar finishes loading", () => {
  let next: unknown;
  state.query.mockImplementation((_ref, args: { year: number }) =>
    args.year === 2026
      ? envelope({ ...calendar, holidays: [], nextHoliday: null })
      : next,
  );
  const view = renderWithIntl(<HrUpcomingHoliday today="2026-12-31" />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(
    screen.queryByText("No upcoming holiday configured"),
  ).not.toBeInTheDocument();
  next = envelope({
    ...calendar,
    year: 2027,
    holidays: [{ id: "jan", date: "2027-01-01", name: "New year" }],
    nextHoliday: { id: "jan", date: "2027-01-01", name: "New year" },
  });
  view.rerender(<HrUpcomingHoliday today="2026-12-31" />);
  expect(screen.getByText("New year")).toBeInTheDocument();
});

it("shows refused holiday queries without offering an export", () => {
  state.query.mockReturnValue(envelope({ ok: false, code: "HR_NOT_LINKED" }));
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  expect(screen.getByTestId("hr-error")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Download/ }),
  ).not.toBeInTheDocument();
});

it("shows the next holiday across New Year once this year's have passed", () => {
  window.history.replaceState({}, "", "/en/hr/holidays");
  state.query.mockImplementation((_ref, args: { year: number }) =>
    envelope(
      args.year === 2026
        ? {
            ...calendar,
            holidays: [{ id: "xmas", date: "2026-12-25", name: "Christmas" }],
            nextHoliday: null,
          }
        : {
            ...calendar,
            year: 2027,
            holidays: [
              { id: "jan", date: "2027-01-01", name: "New Year" },
              { id: "eve", date: "2027-12-31", name: "Next year end" },
            ],
            nextHoliday: { id: "jan", date: "2027-01-01", name: "New Year" },
          },
    ),
  );
  renderWithIntl(<HrHolidaysScreen />, { locale: "en" });
  // Both years come from the same site-scoped self query.
  expect(state.query).toHaveBeenCalledWith("hr/self:holidays", {
    clockRefresh: expect.any(Number),
    year: 2027,
  });
  const next = screen.getByText("New Year").closest("li")!;
  expect(within(next).getByText("Next holiday")).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "January 2027" }),
  ).toBeInTheDocument();
  // Twelve months from today, not the whole of next year.
  expect(screen.queryByText("Next year end")).toBeNull();
  expect(screen.queryByText("Christmas")).toBeNull();
  expect(
    screen.getByText("1 holiday in the next 12 months · 1 passed this year"),
  ).toBeInTheDocument();
});

it.each([
  ["en", "Go to year", "Go", "2019", "2019"],
  ["th", "ไปที่ปี พ.ศ.", "ไป", "2562", "พ.ศ. 2562"],
] as const)(
  "jumps straight to a distant %s year and keeps it in the URL",
  (locale, label, go, typed, heading) => {
    window.history.replaceState({}, "", `/${locale}/hr/holidays`);
    state.query.mockImplementation((_ref, args: { year: number }) =>
      envelope({
        ...calendar,
        year: args.year,
        holidays: [],
        nextHoliday: null,
      }),
    );
    renderWithIntl(<HrHolidaysScreen />, { locale });
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: typed },
    });
    fireEvent.click(screen.getByRole("button", { name: go }));
    expect(screen.getByTestId("hr-holidays-year")).toHaveTextContent(heading);
    expect(state.query).toHaveBeenLastCalledWith("hr/self:holidays", {
      clockRefresh: expect.any(Number),
      year: 2019,
    });
    expect(new URLSearchParams(window.location.search).get("year")).toBe(
      "2019",
    );
  },
);

it("browses older correction pages and opens the exact request record", () => {
  state.query.mockImplementation((_ref, args: { cursor?: string }) =>
    envelope({
      ok: true,
      items: [
        {
          id: args.cursor ? "old-request" : "new-request",
          businessDate: args.cursor ? "2024-01-02" : "2026-12-30",
          status: "RETURNED",
          reason: args.cursor
            ? "Older retained correction"
            : "Recent correction",
        },
      ],
      isDone: Boolean(args.cursor),
      continueCursor: args.cursor ? "" : "next-cursor",
    }),
  );
  renderWithIntl(<HrRequestsScreen />, { locale: "en" });
  expect(
    screen.getByRole("link", { name: /Recent correction/ }),
  ).toHaveAttribute("href", "/hr/requests/new-request");
  fireEvent.click(screen.getByRole("button", { name: "Older page" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/self:requests", {
    clockRefresh: expect.any(Number),
    limit: 20,
    cursor: "next-cursor",
  });
  expect(
    screen.getByRole("link", { name: /Older retained correction/ }),
  ).toHaveAttribute("href", "/hr/requests/old-request");
  expect(screen.getByRole("button", { name: "Older page" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Newer page" }));
  expect(screen.getByText("Recent correction")).toBeInTheDocument();
});

it("shows the full saved timeline with dates and times in the organization timezone", () => {
  const at = Date.parse("2026-12-31T18:30:00Z");
  state.query.mockReturnValue(
    envelope({
      ok: true,
      timezone: "Asia/Bangkok",
      businessDate: "2026-12-31",
      detail: {
        status: "RETURNED",
        reason: "Correction",
        proposedStartAt: at,
        proposedEndAt: at + 3600000,
        history: [
          { action: "SUBMITTED", at, actorName: "Employee" },
          {
            action: "RETURNED",
            at: at + 60000,
            actorName: "Supervisor",
            reason: "Please explain",
          },
        ],
      },
    }),
  );
  renderWithIntl(<HrRequestDetailScreen requestId="exact-request" />, {
    locale: "en",
  });
  expect(screen.getByText(/1 Jan 2027, 01:30/)).toBeInTheDocument();
  expect(screen.getByText("Please explain")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /View attendance day/ }),
  ).toHaveAttribute("href", "/hr/time/2026-12-31");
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
  renderWithIntl(<HrHistoryScreen />, { locale: "en" });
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

it("keeps scanning filtered requests and resets the cursor when applying search", async () => {
  state.query.mockImplementation(
    (_ref, args: { cursor?: string; text?: string }) =>
      envelope({
        ok: true,
        timezone: "Asia/Bangkok",
        items: [],
        isDone: false,
        continueCursor: args.cursor ? "page3" : "page2",
      }),
  );
  renderWithIntl(<HrRequestsScreen />, { locale: "en" });
  expect(screen.getByText("No matches in this batch")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Older page" }));
  fireEvent.click(screen.getByRole("button", { name: "Request filters" }));
  fireEvent.change(screen.getByLabelText("Search requests"), {
    target: { value: " missed punch " },
  });
  fireEvent.change(screen.getByLabelText("From date"), {
    target: { value: "2026-10-01" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(state.query).toHaveBeenLastCalledWith("hr/self:requests", {
      clockRefresh: expect.any(Number),
      limit: 20,
      text: "missed punch",
      from: "2026-10-01",
    }),
  );
  expect(screen.getByRole("button", { name: "Newer page" })).toBeDisabled();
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
  renderWithIntl(<HrFrozenPeriodsScreen />, { locale: "en" });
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
    locale: "en",
  });
  expect(state.query).not.toHaveBeenCalled();
});

const frozenDetail = (id: string, revision: number, workedMinutes: number) =>
  envelope({
    ok: true,
    version: {
      id,
      periodId: "period-oct",
      from: "2026-10-01",
      to: "2026-10-31",
      revision,
      closedAt: Date.parse("2026-11-01T03:00:00Z"),
      timezone: "Asia/Bangkok",
      siteCode: "S1",
      siteName: "Synthetic site",
      ...(revision > 1 ? { revisionReason: "Synthetic correction" } : {}),
    },
    employee: { code: "EMP-1", name: "Synthetic employee" },
    summary: {
      workedMinutes,
      outsideShiftMinutes: 0,
      leaveDays: 0,
      absentDays: 0,
    },
    rows: [
      {
        date: "2026-10-01",
        originalCaptured: false,
        workedMinutes,
        outsideShiftMinutes: 0,
        disposition: "WORKED",
      },
    ],
  });
it("puts the date span, exact frozen version and Download in one header for an older superseded version", () => {
  // v1 was later superseded by v2; the viewed URL still names v1 exactly.
  state.query.mockImplementation(
    (_name: string, args: { versionId: string }) =>
      args.versionId === "version-1"
        ? frozenDetail("version-1", 1, 420)
        : frozenDetail("version-2", 2, 480),
  );
  renderWithIntl(<HrFrozenPeriodDetailScreen versionId="version-1" />, {
    locale: "en",
  });
  expect(state.query).toHaveBeenCalledTimes(1);
  const header = screen.getByRole("banner");
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(
    within(header).getByRole("heading", {
      level: 1,
      name: "1 October 2026 – 31 October 2026",
    }),
  ).toBeInTheDocument();
  expect(within(header).getByText("Frozen v1")).toBeInTheDocument();
  expect(
    within(header).getByRole("link", { name: "Version history" }),
  ).toHaveAttribute("href", "/hr/time/periods");
  // Download lives once, in the header, and exports the viewed v1 rows only.
  expect(
    screen.getAllByRole("button", { name: "Download my frozen CSV" }),
  ).toHaveLength(1);
  fireEvent.click(
    within(header).getByRole("button", { name: "Download my frozen CSV" }),
  );
  expect(state.download).toHaveBeenCalledTimes(1);
  const [name, content] = state.download.mock.calls[0] as [string, string];
  expect(name).toBe("attendance-2026-10-01-2026-10-31-v1.csv");
  expect(content).toContain(
    '"2026-10-01","false","","","","","420","0","WORKED"',
  );
  expect(content).not.toContain('"480"');
  // Lineage stays in the details; no separate immutable notice remains.
  expect(screen.getByText("Version 1")).toBeInTheDocument();
  expect(screen.queryByText("This version stays unchanged")).toBeNull();
});
it("a newer revision keeps its reason in details and Thai header copy", () => {
  state.query.mockReturnValue(frozenDetail("version-2", 2, 480));
  renderWithIntl(<HrFrozenPeriodDetailScreen versionId="version-2" />, {
    locale: "th",
  });
  const header = screen.getByRole("banner");
  expect(within(header).getByText("ปิดงวดแล้ว v2")).toBeInTheDocument();
  expect(
    within(header).getByRole("link", { name: "ประวัติเวอร์ชัน" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Synthetic correction")).toBeInTheDocument();
  fireEvent.click(
    within(header).getByRole("button", { name: "ดาวน์โหลด CSV ของฉัน" }),
  );
  expect(state.download.mock.calls[0]?.[0]).toBe(
    "attendance-2026-10-01-2026-10-31-v2.csv",
  );
});
it("offers no header Download for a refused frozen version", () => {
  state.query.mockReturnValue(envelope({ ok: false, code: "NOT_FOUND" }));
  renderWithIntl(<HrFrozenPeriodDetailScreen versionId="gone" />, {
    locale: "en",
  });
  expect(
    screen.getByRole("heading", {
      level: 1,
      name: "Closed attendance snapshot",
    }),
  ).toBeInTheDocument();
  expect(screen.getByTestId("hr-error")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Download my frozen CSV" }),
  ).toBeNull();
});
