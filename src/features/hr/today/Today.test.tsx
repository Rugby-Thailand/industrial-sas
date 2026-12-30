import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Navigation from "@/lib/navigation";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  permissions: ["hr.self.access"] as string[],
  queries: new Map<string, unknown>(),
  asked: [] as string[],
  once: vi.fn(),
  client: {} as { query?: unknown },
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      state.asked.push(name(ref));
      return state.queries.get(name(ref));
    },
    useMutation: getTestMutation,
    useConvex: () => state.client,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org:actor",
    permissions: state.permissions,
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-26",
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => state.permissions,
  ),
);
// Every area with its own code, as it will be once the browser has them too:
// a row must follow its own area, not whatever opens the others.
vi.mock("@/lib/navigation", async (original) => {
  const actual = await original<typeof Navigation>();
  return {
    ...actual,
    HR_CODES: Object.fromEntries(
      Object.entries(actual.HR_CODES).map(([area, code]) => [
        area,
        area === "self" || area === "review" ? code : `area.${area}`,
      ]),
    ),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/hr/today",
}));

import { hrRefs } from "@/lib/convex/hrApi";
import { HrTodayScreen } from "../TodayScreen";

const at = (time: string, date = "2026-12-26") =>
  Date.parse(`${date}T${time}:00+07:00`);
const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const answer = (
  ref: Parameters<typeof getFunctionName>[0],
  value: unknown,
): void => void state.queries.set(getFunctionName(ref), ok(value));

const DAY = {
  kind: "SCHEDULED",
  startAt: at("08:00"),
  endAt: at("17:00"),
  startTime: "08:00",
  endTime: "17:00",
  endsNextDay: false,
  breakMinutes: 60,
};
const clockedIn = (extra: Record<string, unknown> = {}) =>
  answer(hrRefs.today, {
    timezone: "Asia/Bangkok",
    today: "2026-12-26",
    businessDate: "2026-12-26",
    now: at("15:00"),
    state: "CLOCKED_IN",
    nextAction: "CLOCK_OUT",
    clockInAt: at("08:21"),
    expectedClockOutAt: at("17:00"),
    plan: DAY,
    corrections: [],
    employee: {
      id: "me",
      code: "E1",
      displayName: "อนันต์ ศรีสุข",
      status: "ACTIVE",
      site: { id: "s", code: "BN", name: "บางนา" },
    },
    ...extra,
  });

const DAY_OFF = { kind: "NONWORKING", reason: "NO_SCHEDULE", breakMinutes: 0 };

/** What is read once on opening, by function name. */
let once: Record<string, (args: Record<string, unknown>) => unknown>;

/** A calculated month with two people who cannot be paid yet. */
const PAY_TO_CHECK = {
  ok: true,
  payMonth: "2026-12",
  runs: [
    {
      part: 1,
      status: "CALCULATED",
      totals: { employees: 64, blocked: 2, warned: 0, paid: 0 },
    },
  ],
};
const NOTHING_MISSING = {
  ok: true,
  people: false,
  clock: null,
  shifts: null,
  holidays: null,
  leave: false,
};
const SELF = "hr.self.access";
const LEAD = "hr.team.review";

beforeEach(() => {
  window.sessionStorage.clear();
  state.permissions = [SELF];
  state.queries.clear();
  state.asked = [];
  once = {
    "hr/periodReadiness:open": () => ({
      ok: true,
      today: "2026-12-26",
      complete: true,
      items: [],
    }),
    "hr/employeeDocuments:expiring": () => ({ items: [], nextCursor: null }),
    "hr/peoplePolicy:due": () => ({ ok: true, items: [], nextCursor: null }),
    "hr/announcements:progress": () => ({ ok: true, notice: null }),
  };
  state.once.mockReset();
  // A new client each time: its shared answers must not cross tests.
  state.client = {
    query: async (
      ref: Parameters<typeof getFunctionName>[0],
      args: Record<string, unknown>,
    ) => {
      const name = getFunctionName(ref);
      state.once(name, args);
      return ok(once[name]!(args));
    },
  };
  clockedIn();
  answer(hrRefs.standIns, { ok: true, today: "2026-12-26", items: [] });
  answer(hrRefs.inboxCount, { ok: true, waiting: 0 });
  answer(hrRefs.myWarnings, { ok: true, items: [] });
  answer(hrRefs.startList, NOTHING_MISSING);
  answer(hrRefs.clockRequirements, {
    ok: true,
    placeRequired: false,
    selfie: "OFF",
    mobileOnly: false,
    places: [],
  });
  answer(hrRefs.teamGroups, {
    ok: true,
    total: 9,
    groups: { FIX: 2, LATE: 1, IN: 4, AWAY: 1, LATER: 1 },
  });
});
afterEach(cleanup);

const open = (locale: "th" | "en" = "en") =>
  renderWithIntl(<HrTodayScreen />, { hrWorkflow: "today", locale });
const waiting = () => screen.getByRole("region", { name: "Waiting for you" });
const settled = () =>
  waitFor(() =>
    expect(
      within(waiting()).queryByText("Loading what waits for you"),
    ).toBeNull(),
  );
const askedOnce = () =>
  [...new Set(state.once.mock.calls.map(([name]) => name as string))].sort();

describe("each role sees only what it can act on", () => {
  it("gives staff the clock, their week and their requests, and asks nothing else", () => {
    answer(hrRefs.myTime, {
      ok: true,
      today: "2026-12-26",
      timezone: "Asia/Bangkok",
      totals: { workedMinutes: 1130 },
      days: [
        {
          date: "2026-12-21",
          workedMinutes: 480,
          chips: ["ON_TIME"],
          plan: DAY,
        },
        { date: "2026-12-22", workedMinutes: 0, chips: ["LEAVE"], plan: DAY },
        {
          date: "2026-12-23",
          workedMinutes: 650,
          chips: ["OVERTIME"],
          plan: DAY,
        },
        {
          date: "2026-12-24",
          workedMinutes: 0,
          chips: ["MISSING_END"],
          plan: DAY,
        },
        { date: "2026-12-26", workedMinutes: 0, chips: ["WORKING"], plan: DAY },
      ],
    });
    const ask = (id: string, extra: Record<string, unknown>) => ({
      source: "REQUEST",
      id,
      kind: "OVERTIME",
      status: "PENDING",
      from: "2026-12-26",
      to: "2026-12-26",
      waitingFor: { hr: false, names: ["สมชาย กิจเจริญ"] },
      ...extra,
    });
    answer(hrRefs.myRequests, {
      ok: true,
      today: "2026-12-26",
      items: [
        ask("ot", {}),
        ask("leave", {
          source: "LEAVE",
          kind: "LEAVE",
          leaveType: "ANNUAL",
          status: "APPROVED",
          from: "2027-01-02",
          to: "2027-01-03",
        }),
        ask("past", {
          status: "APPROVED",
          from: "2026-12-01",
          to: "2026-12-01",
        }),
        ask("no", { status: "REJECTED" }),
        ask("fix", {
          source: "CORRECTION",
          kind: "TIME_FIX",
          status: "RETURNED",
          from: "2026-12-22",
          to: "2026-12-22",
        }),
      ],
      complete: true,
    });
    open();
    expect(screen.getByRole("heading", { name: "Sat 26 Dec" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Clock out" })).toBeVisible();
    const week = screen.getByRole("region", { name: "Hours this week" });
    expect(week).toHaveTextContent("18.8 h");
    expect(within(week).getByRole("img")).toHaveAccessibleName(
      "Mon 8 h · Tue on leave · Wed 10.8 h · Thu time missing",
    );
    const rows = within(
      screen.getByRole("region", { name: "Your requests" }),
    ).getAllByRole("link");
    expect(
      rows.map((row) => [
        // A date stays on one line, with spaces that do not break.
        row.textContent.replaceAll("\u00a0", " "),
        row.getAttribute("href"),
      ]),
    ).toEqual([
      ["OT 26 DecWith สมชาย ก.", "/hr/requests/ot"],
      ["Annual leave 2 Jan – 3 JanApproved", "/hr/leave/leave"],
      ["Time fix 22 DecSent back", "/hr/requests/fix"],
      ["New request", "/hr/requests"],
    ]);
    expect(
      screen.queryByRole("region", { name: "Waiting for you" }),
    ).toBeNull();
    expect(state.once).not.toHaveBeenCalled();
    expect(state.asked).not.toContain("hr/teamToday:groups");
    // Staff cannot open the approvals page, so nothing counts for it.
    expect(state.asked).not.toContain("hr/inbox:count");
  });

  it("gives staff who stand in for somebody that one row", () => {
    answer(hrRefs.standIns, {
      ok: true,
      today: "2026-12-26",
      items: [{ id: "d", name: "สมชาย กิจเจริญ", toDate: "2026-12-31" }],
    });
    open();
    const row = screen.getByText("You also approve for สมชาย ก.");
    expect(row).toBeVisible();
    expect(screen.getByText("Until 31 Dec")).toBeVisible();
    // The approvals page still asks for a code staff do not hold.
    expect(row.closest("a")).toBeNull();
  });

  const letters = (...statuses: string[]) =>
    answer(hrRefs.myWarnings, {
      ok: true,
      items: statuses.map((status, index) => ({ id: `w${index}`, status })),
    });
  it.each([
    ["staff", [SELF]],
    ["a lead", [SELF, LEAD]],
  ])("tells %s of a letter to acknowledge, until that is done", (_, codes) => {
    state.permissions = codes;
    letters("ACKNOWLEDGED", "ISSUED", "CANCELLED");
    open();
    const row = () => screen.queryByRole("link", { name: /^Warning letter/u });
    expect(row()).toHaveTextContent("Read it, then acknowledge it");
    expect(row()).toHaveAttribute("href", "/hr/profile?view=letters&letter=w1");
    cleanup();
    letters("ISSUED", "ISSUED");
    open();
    expect(row()).toHaveTextContent("2 letters");
    expect(row()).toHaveAttribute("href", "/hr/profile?view=letters");
    cleanup();
    letters("ACKNOWLEDGED");
    open();
    expect(row()).toBeNull();
  });

  it.each([
    [6, "6"],
    ["MANY", "99+"],
  ])("tells a lead that %s decisions wait", (waits, shown) => {
    state.permissions = [SELF, LEAD];
    answer(hrRefs.inboxCount, { ok: true, waiting: waits });
    open();
    const row = within(waiting()).getByRole("link", {
      name: /^Waiting for your approval/u,
    });
    expect(row).toHaveTextContent(shown);
    expect(row).toHaveAttribute("href", "/hr/approvals");
  });

  it("shows no number it does not know, and does not say that nothing waits", async () => {
    state.permissions = [SELF, LEAD];
    answer(hrRefs.inboxCount, { ok: true, waiting: "UNKNOWN" });
    open();
    await settled();
    expect(waiting()).not.toHaveTextContent("Waiting for your approval");
    expect(waiting()).not.toHaveTextContent("Nothing is waiting for you");
  });

  it("gives a lead the team and nothing that needs another area", async () => {
    state.permissions = [SELF, LEAD];
    open();
    const team = screen.getByRole("region", { name: "Your team today" });
    expect(team).toHaveTextContent("9 people");
    expect(
      within(team)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toContain("/hr/team?group=FIX");
    await settled();
    expect(waiting()).toHaveTextContent("Nothing is waiting for you");
    expect(state.once).not.toHaveBeenCalled();
    expect(screen.queryByText("Hours this week")).toBeNull();
  });

  it("asks the age milestones only of whoever may read private details", async () => {
    state.permissions = [SELF, "area.peopleRead"];
    open();
    await settled();
    expect(askedOnce()).toEqual(["hr/peoplePolicy:due"]);
    expect(
      state.once.mock.calls.map(([, args]) => (args as { kind: string }).kind),
    ).toEqual(["PROBATION"]);
  });

  it("gives every area its row, the earliest person first", async () => {
    state.permissions = [
      SELF,
      LEAD,
      "area.close",
      "area.peopleRead",
      "area.privateRead",
      "area.announcements",
      "hr.payroll.read",
    ];
    once["hr/payrollReads:month"] = () => PAY_TO_CHECK;
    answer(hrRefs.standIns, {
      ok: true,
      today: "2026-12-26",
      items: [{ id: "d", name: "สมชาย กิจเจริญ", toDate: "2026-12-31" }],
    });
    once["hr/periodReadiness:open"] = () => ({
      ok: true,
      today: "2026-12-26",
      complete: true,
      items: [
        {
          periodId: "p",
          siteCode: "BN",
          siteName: "บางนา",
          startDate: "2026-12-01",
          endDate: "2026-12-31",
          status: "OPEN",
          ended: false,
          done: 38,
          total: 46,
        },
      ],
    });
    once["hr/employeeDocuments:expiring"] = () => ({
      items: [
        {
          id: "doc",
          employeeId: "e2",
          employeeName: "พิมพ์ชนก บุญมา",
          title: "ใบขับขี่",
          expiresDate: "2027-01-05",
        },
      ],
      nextCursor: null,
    });
    once["hr/peoplePolicy:due"] = ({ kind }) => ({
      ok: true,
      items:
        kind === "PROBATION"
          ? [
              {
                employeeId: "e1",
                displayName: "อาทิตย์ วงศ์ดี",
                dueDate: "2026-12-24",
              },
            ]
          : [],
      nextCursor: null,
    });
    once["hr/announcements:progress"] = () => ({
      ok: true,
      notice: { id: "x/y", title: "Fire drill" },
      total: 46,
      confirmed: 34,
    });
    open();
    await waitFor(() =>
      expect(within(waiting()).getAllByRole("listitem")).toHaveLength(6),
    );
    const items = within(waiting()).getAllByRole("listitem");
    const words = [
      ["You also approve for สมชาย ก.", "Until 31 Dec"],
      ["Close December", "8 of 46 people left"],
      ["Payroll for December", "2 people to fix"],
      ["อาทิตย์ ว.", "Probation ends 24 Dec"],
      ["พิมพ์ชนก บ.", "ใบขับขี่ ends 5 Jan"],
      ["Fire drill", "12 people have not confirmed"],
    ];
    for (const [index, parts] of words.entries())
      for (const part of parts) expect(items[index]).toHaveTextContent(part);
    expect(within(items[1]!).getByRole("link")).toHaveAttribute(
      "href",
      "/hr/periods",
    );
    expect(within(items[5]!).getByRole("link")).toHaveAttribute(
      "href",
      "/hr/announcements?notice=x%2Fy&waiting=1",
    );
  });
});

describe("what waits", () => {
  it("gives whoever may only read pay the pay run, in the list that says when nothing waits", async () => {
    state.permissions = [SELF, "hr.payroll.read"];
    once["hr/payrollReads:month"] = () => PAY_TO_CHECK;
    open();
    const row = await within(waiting()).findByRole("link");
    expect(row).toHaveTextContent("Payroll for December");
    expect(row).toHaveAttribute("href", "/hr/payroll?month=2026-12");
    expect(waiting()).not.toHaveTextContent("Nothing is waiting");
    expect(askedOnce()).toEqual(["hr/payrollReads:month"]);
  });

  it.each([
    [
      "everybody confirmed",
      {
        ok: true,
        notice: { id: "n", title: "Drill" },
        total: 46,
        confirmed: 46,
      },
    ],
    ["no pinned notice", { ok: true, notice: null }],
  ])("adds no notice row when %s", async (_label, value) => {
    state.permissions = [SELF, "area.announcements"];
    once["hr/announcements:progress"] = () => value;
    open();
    await settled();
    expect(waiting()).toHaveTextContent("Nothing is waiting for you");
    expect(state.once).toHaveBeenCalledExactlyOnceWith(
      "hr/announcements:progress",
      {},
    );
  });

  describe("the start list", () => {
    const list = () => screen.queryByTestId("hr-start-list");

    it("names what is missing, each on the page that does it", async () => {
      state.permissions = [SELF, "area.rules", "area.peopleManage"];
      answer(hrRefs.startList, {
        ok: true,
        people: true,
        clock: { warehouseId: "w1", name: "บางนา" },
        shifts: { warehouseId: "w1", name: "บางนา" },
        holidays: { warehouseId: "w1", name: "บางนา", year: "2027" },
        leave: true,
      });
      open("th");
      const links = within(list()!).getAllByRole("link");
      expect(
        links.map((link) => [link.textContent, link.getAttribute("href")]),
      ).toEqual([
        ["เพิ่มพนักงานคนแรก", "/hr/employees?mode=new"],
        ["เลือกวิธีลงเวลาบางนา", "/hr/settings?section=places"],
        ["ตั้งเวลากะบางนา", "/hr/settings/shifts"],
        [
          "ตั้งวันหยุดปี 2570 · บางนา",
          "/hr/settings?section=holidays&hsite=w1&hyear=2027",
        ],
        ["เปิดใช้การลา", "/hr/settings?section=leave"],
      ]);
    });

    it("is gone once everything is there, and is never read for staff", async () => {
      state.permissions = [SELF, "area.rules"];
      open();
      await settled();
      expect(list()).toBeNull();
      expect(waiting()).toHaveTextContent("Nothing is waiting for you");
      cleanup();
      state.asked = [];
      state.permissions = [SELF, LEAD];
      open();
      expect(state.asked).not.toContain(getFunctionName(hrRefs.startList));
    });
  });

  describe("people who left with a role still open", () => {
    const NAME = getFunctionName(hrRefs.leaversWithRoles);
    const leaver = (displayName: string, lastWorkingDate: string) => ({
      displayName,
      lastWorkingDate,
    });
    const row = () => screen.getByRole("link", { name: /Has left/ });

    it("are one row that opens the Access page", async () => {
      state.permissions = [SELF, "area.rules", "access.roles.read"];
      answer(hrRefs.leaversWithRoles, {
        leavers: [leaver("กฤษณ์ สุขใจ", "2026-11-30")],
      });
      open();
      await settled();
      expect(row()).toHaveAttribute("href", "/access");
      expect(row()).toHaveTextContent(
        "Has left, access still open" + "กฤษณ์ ส., last day 30 Nov",
      );
      expect(waiting()).not.toHaveTextContent("Nothing is waiting");
      cleanup();
      answer(hrRefs.leaversWithRoles, {
        leavers: [
          leaver("กฤษณ์ สุขใจ", "2026-11-30"),
          leaver("นก พรดี", "2026-10-31"),
        ],
      });
      open();
      await settled();
      expect(row()).toHaveTextContent("2 people");
      cleanup();
      // Also for somebody whose Today is otherwise their own clock.
      state.permissions = [SELF, "access.roles.read"];
      open();
      expect(row()).toHaveAttribute("href", "/access");
    });

    it("are asked about only for whoever may read roles, and are no row when nobody is left", async () => {
      open();
      expect(state.asked).not.toContain(NAME);
      cleanup();
      state.permissions = [SELF, "area.peopleRead", "area.basicRoles"];
      open();
      await settled();
      expect(state.asked).not.toContain(NAME);
      cleanup();
      state.permissions = [SELF, "area.rules", "access.roles.read"];
      answer(hrRefs.leaversWithRoles, { leavers: [] });
      open();
      await settled();
      expect(state.asked).toContain(NAME);
      expect(waiting()).toHaveTextContent("Nothing is waiting for you");
    });

    it("say so when they do not load", async () => {
      state.permissions = [SELF, "area.rules", "access.roles.read"];
      state.queries.set(NAME, { ok: false, requestId: "q" });
      open();
      await settled();
      expect(waiting()).toHaveTextContent("Some of it did not load");
    });
  });

  it("keeps the other rows when one fails, and tries only that one again", async () => {
    state.permissions = [SELF, "area.close", "area.peopleRead"];
    let broken = true;
    once["hr/periodReadiness:open"] = () => {
      if (broken) throw new Error("Slow");
      return { ok: true, today: "2026-12-26", complete: true, items: [] };
    };
    once["hr/peoplePolicy:due"] = () => ({
      ok: true,
      items: [
        {
          employeeId: "e1",
          displayName: "อาทิตย์ วงศ์ดี",
          dueDate: "2027-01-07",
        },
      ],
      nextCursor: null,
    });
    open();
    expect(await within(waiting()).findByText("อาทิตย์ ว.")).toBeVisible();
    expect(
      await within(waiting()).findByText("Some of it did not load"),
    ).toBeVisible();
    expect(waiting()).not.toHaveTextContent("Nothing is waiting");
    broken = false;
    state.once.mockClear();
    fireEvent.click(
      within(waiting()).getByRole("button", { name: "Try again" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Some of it did not load")).toBeNull(),
    );
    expect(askedOnce()).toEqual(["hr/periodReadiness:open"]);
    expect(within(waiting()).getByText("อาทิตย์ ว.")).toBeVisible();
  });

  it("reads past a short page, stops after three and says there are more", async () => {
    state.permissions = [SELF, "area.peopleRead"];
    once["hr/peoplePolicy:due"] = ({ cursor }) => {
      const page = cursor === undefined ? 0 : Number(cursor);
      return {
        ok: true,
        items:
          page === 0
            ? []
            : [0, 1, 2].map((index) => ({
                employeeId: `e${page}${index}`,
                displayName: `คนที่ ${page}${index}`,
                dueDate: `2027-01-0${page * 3 + index - 2}`,
              })),
        nextCursor: String(page + 1),
      };
    };
    open();
    const more = await within(waiting()).findByRole("button", {
      name: "3+ more",
    });
    expect(state.once).toHaveBeenCalledTimes(3);
    expect(within(waiting()).getAllByText(/^คนที่/)).toHaveLength(3);
    fireEvent.click(more);
    expect(within(waiting()).getAllByText(/^คนที่/)).toHaveLength(6);
  });
});

describe("clocking out before the day ends", () => {
  const out = () => {
    const send = vi.fn(async () =>
      ok({
        written: true,
        kind: "CLOCK_OUT",
        businessDate: "2026-12-26",
        occurredAt: at("15:00"),
      }),
    );
    registerTestMutation(hrRefs.clockOut, send);
    return send;
  };
  it.each([
    ["a day shift", {}, "17:00"],
    [
      "a night shift",
      {
        now: at("23:00"),
        clockInAt: at("20:01"),
        expectedClockOutAt: at("05:00", "2026-12-27"),
      },
      "05:00",
    ],
    [
      "approved overtime",
      { now: at("18:00"), expectedClockOutAt: at("20:30") },
      "20:30",
    ],
  ])("asks once for %s", async (_label, extra, time) => {
    clockedIn(extra);
    const send = out();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Clock out" }));
    const dialog = await screen.findByTestId("hr-clock-early");
    expect(dialog).toHaveTextContent(`The day ends at ${time}`);
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clock out" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["after the shift", { now: at("17:02") }],
    ["on a day without a shift", { expectedClockOutAt: undefined }],
  ])("does not ask %s", async (_label, extra) => {
    clockedIn(extra);
    const send = out();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Clock out" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("hr-clock-early")).toBeNull();
  });

  it("runs the clock ring and tick only for a punch just saved, not when opened later", async () => {
    clockedIn({ now: at("17:02") });
    const send = out();
    const first = open();
    // Already clocked in when opened: no sweep or tick animation.
    expect(first.container.querySelector(".clock-sweep")).toBeNull();
    expect(first.container.querySelector(".clock-tick")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clock out" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(first.container.querySelector(".clock-sweep")).not.toBeNull();
    expect(first.container.querySelector(".clock-tick")).not.toBeNull();

    // Opening the page again later stays still.
    first.unmount();
    clockedIn({
      state: "CLOCKED_OUT",
      nextAction: "NONE",
      clockOutAt: at("17:02"),
      now: at("17:10"),
    });
    const later = open();
    expect(later.container.querySelector(".clock-sweep")).toBeNull();
    expect(later.container.querySelector(".clock-tick")).toBeNull();
  });
});

describe("what the clock says before the tap", () => {
  it.each([
    ["staff", [SELF]],
    ["a lead", [SELF, LEAD]],
  ])("offers %s no clock-in on a day of leave", (_label, permissions) => {
    state.permissions = permissions;
    clockedIn({
      state: "NOT_CLOCKED_IN",
      nextAction: "NONE",
      onLeave: true,
      clockInAt: undefined,
    });
    open();
    expect(screen.queryByTestId("hr-clock-action")).toBeNull();
    const clock = screen.getByTestId("hr-today-action");
    expect(within(clock).getByText("On leave today")).toBeVisible();
    expect(
      within(clock).getByText("If you work today, tell HR."),
    ).toBeVisible();
  });

  const sinceYesterday = {
    businessDate: "2026-12-25",
    now: at("04:00"),
    clockInAt: at("13:00", "2026-12-25"),
    expectedClockOutAt: undefined,
    plan: DAY_OFF,
  };
  it("names yesterday when there is no shift, and asks before it ends", async () => {
    clockedIn(sinceYesterday);
    const send = vi.fn(() => new Promise(() => undefined));
    registerTestMutation(hrRefs.clockOut, send);
    open();
    const line = screen.getByTestId("hr-open-day");
    expect(line).toHaveTextContent("Fri 25 Dec: in at 13:00 with no clock-out");
    expect(within(line).getByRole("link")).toHaveAttribute(
      "href",
      "/hr/requests?kind=fix&date=2026-12-25",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clock out" }));
    const dialog = await screen.findByTestId("hr-clock-early");
    expect(dialog).toHaveTextContent(
      "You clocked in Fri 25 Dec at 13:00. Clock out now?",
    );
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clock out" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("says that the fix of that day is asked for already", () => {
    clockedIn({
      ...sinceYesterday,
      corrections: [
        {
          id: "fix",
          businessDate: "2026-12-25",
          status: "PENDING",
          submittedAt: at("03:50"),
        },
      ],
    });
    open();
    expect(screen.getByTestId("hr-open-day")).toHaveTextContent(
      "Fix requested",
    );
  });

  it("leaves a night shift alone", () => {
    clockedIn({ ...sinceYesterday, plan: DAY });
    open();
    expect(screen.queryByTestId("hr-open-day")).toBeNull();
  });
});

it("says in Thai what waits, without a comma", async () => {
  state.permissions = [SELF, LEAD];
  open("th");
  expect(screen.getByRole("heading", { name: "เสาร์ 26 ธ.ค." })).toBeVisible();
  expect(screen.getByRole("region", { name: "ทีมวันนี้" })).toBeVisible();
  expect(await screen.findByText("ไม่มีงานค้าง")).toBeVisible();
  expect(document.body.textContent).not.toMatch(/[฀-๿],/);
});
