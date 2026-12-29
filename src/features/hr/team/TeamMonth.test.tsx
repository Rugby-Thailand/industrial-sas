import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";

type Args = Record<string, unknown>;
const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  asked: [] as { name: string; args: Record<string, unknown> }[],
  access: {} as Record<string, unknown>,
  push: vi.fn(),
  replace: vi.fn(),
  saved: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      const key = name(reference);
      state.asked.push({ name: key, args: args as Args });
      const value = state.queries.get(key);
      return typeof value === "function" ? value(args) : value;
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
  useHrCan: (codes: string | readonly string[]) =>
    [codes].flat().some((code) => {
      const mine = state.access.permissions as readonly string[];
      return mine.includes(code);
    }),
}));
vi.mock("next/navigation", async (original) => ({
  ...((await original()) as object),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/csv", async (original) => ({
  ...((await original()) as object),
  downloadCsv: state.saved,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    onNavigate,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children: unknown;
    prefetch?: boolean;
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => undefined });
      }}
      {...rest}
    >
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: state.push, replace: state.replace }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import {
  SHEET_GROUP_KEYS,
  SHEET_GROUPS,
} from "../../../../convex/model/hr/timeStatus";
import { TeamTodayScreen } from "./TeamTodayScreen";

const TODAY = "2026-12-09";
const at = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+07:00`);
const answer = (value: unknown) => ({ ok: true, requestId: "q", value });
const day = (date: string, chips: string[], patch: object = {}) => ({
  date,
  weekday: 1,
  chips,
  plan: {
    kind: "SCHEDULED",
    startAt: at(date, "08:00"),
    endAt: at(date, "17:00"),
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
    breakMinutes: 60,
  },
  startAt: at(date, "07:55"),
  endAt: at(date, "17:00"),
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  workedMinutes: 480,
  overtimeMinutes: 0,
  penaltyPoints: 0,
  closed: false,
  ...patch,
});
type Day = ReturnType<typeof day>;
const person = (
  employeeId: string,
  name: string,
  days: readonly Day[],
  patch: object = {},
) => ({
  employeeId,
  code: `AB-${employeeId}`,
  name,
  siteCode: "HQ",
  departmentName: "Printing",
  own: false,
  totals: {
    days: days.length,
    workedMinutes: days.reduce((sum, one) => sum + one.workedMinutes, 0),
    overtimeMinutes: days.reduce((sum, one) => sum + one.overtimeMinutes, 0),
    chips: Object.fromEntries(
      days
        .flatMap(({ chips }) => chips)
        .map((chip, _index, all) => [
          chip,
          all.filter((other) => other === chip).length,
        ]),
    ),
  },
  days,
  ...patch,
});
type Person = ReturnType<typeof person>;
const FORGOT = day("2026-12-02", ["ON_TIME", "MISSING_END"], {
  endAt: null,
  workedMinutes: 0,
});
const ARTHIT = person("a1", "Arthit Wongdee", [
  day("2026-12-01", ["ON_TIME"]),
  FORGOT,
  day("2026-12-03", ["LATE"], {
    startAt: at("2026-12-03", "08:21"),
    lateMinutes: 21,
  }),
]);
const PIM = person("p1", "Pim Boon", [
  day("2026-12-01", ["ON_TIME"], { overtimeMinutes: 150 }),
  day("2026-12-02", ["ABSENT"], { startAt: null, endAt: null }),
]);
const matches = (row: Person, chips: readonly string[]) =>
  row.days.some((one) => one.chips.some((chip) => chips.includes(chip)));

/** The server: people by chip, and how many each chip would list. */
function people(rows: readonly Person[]) {
  state.queries.set(
    getFunctionName(hrRefs.timeBoard),
    ({ chips }: { chips?: readonly string[] }) =>
      answer({
        ok: true,
        status: "ready",
        page: rows.filter((row) => chips === undefined || matches(row, chips)),
        isDone: true,
        continueCursor: "",
        scanned: rows.length,
        today: TODAY,
      }),
  );
  state.queries.set(
    getFunctionName(hrRefs.timeSummary),
    answer({
      ok: true,
      today: TODAY,
      employees: rows.length,
      groups: Object.fromEntries(
        SHEET_GROUP_KEYS.map((key) => [
          key,
          rows.filter((row) => matches(row, SHEET_GROUPS[key])).length,
        ]),
      ),
    }),
  );
}
const screenAt = (query = "", view = "month") => {
  window.history.replaceState(null, "", `/en/hr/team?view=${view}${query}`);
  return (
    <NavigationGuardProvider>
      <TeamTodayScreen />
    </NavigationGuardProvider>
  );
};
const show = (query = "", locale: "en" | "th" = "en") =>
  renderWithIntl(screenAt(query), {
    locale,
    hrWorkflow: "team",
    preserveProviders: true,
  });
const last = (reference: Parameters<typeof getFunctionName>[0]) =>
  state.asked.filter(({ name }) => name === getFunctionName(reference)).at(-1)
    ?.args;
const names = () =>
  screen
    .getAllByTestId("month-person")
    .map((row) => within(row).getAllByRole("button")[0]!.textContent);
const chip = (name: string) => screen.getByRole("button", { name });
const wide = window.matchMedia;
const onWideScreen = () => {
  window.matchMedia = ((query: string) => ({
    ...wide(query),
    matches: query === "(min-width: 72rem)",
  })) as typeof window.matchMedia;
};

beforeEach(() => {
  state.queries.clear();
  state.asked.length = 0;
  state.push.mockReset();
  state.replace.mockReset();
  state.saved.mockReset();
  state.access = {
    status: "READY",
    permissions: [HR_CODES.self, HR_CODES.review],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
    identityKey: "org-a:user-a",
  };
  window.sessionStorage.clear();
});
afterEach(() => {
  window.matchMedia = wide;
});

describe("a month of the team", () => {
  it("is a row a person with totals, and is never asked for days to come", () => {
    people([ARTHIT, PIM]);
    show();
    expect(names()).toHaveLength(2);
    const [arthit, pim] = screen.getAllByTestId("month-person");
    expect(
      within(arthit!).getByRole("button", {
        name: "Arthit Wongdee, Late 1 day",
      }),
    ).toBeVisible();
    expect(pim).toHaveTextContent("Pim B.12:30");
    for (const reference of [hrRefs.timeBoard, hrRefs.timeSummary])
      expect(last(reference)).toMatchObject({ from: "2026-12-01", to: TODAY });
    expect(
      screen.getByRole("button", { name: "A month later" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "A month earlier" }));
    expect(last(hrRefs.timeBoard)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(window.location.search).toContain("from=2026-11-01&to=2026-11-30");
    fireEvent.click(screen.getByRole("button", { name: "A month later" }));
    expect(window.location.search).toBe("?view=month");
  });

  it("asks twice for the whole page, and nothing of the view of today", () => {
    people([ARTHIT, PIM]);
    show();
    expect(new Set(state.asked.map(({ name }) => name))).toEqual(
      new Set([
        getFunctionName(hrRefs.timeBoard),
        getFunctionName(hrRefs.timeSummary),
      ]),
    );
    expect(last(hrRefs.timeBoard)).not.toHaveProperty("clockRefresh");
  });

  it("shows that it is loading, then that nobody is there", () => {
    const view = show();
    expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
    people([]);
    view.rerender(screenAt());
    expect(screen.getByText("Nobody in this team yet")).toBeVisible();
  });

  it("lists too many people without numbers and asks to choose", async () => {
    people([ARTHIT]);
    const counted = state.queries.get(getFunctionName(hrRefs.timeSummary));
    state.queries.set(
      getFunctionName(hrRefs.timeSummary),
      ({ departmentId }: Args) =>
        departmentId === undefined
          ? answer({ ok: false, code: "LIMIT_EXCEEDED" })
          : counted,
    );
    state.queries.set(
      getFunctionName(hrRefs.departmentOptions),
      answer({ items: [{ id: "d1", name: "Printing" }] }),
    );
    state.access.permissions = [
      HR_CODES.self,
      HR_CODES.review,
      HR_CODES.peopleRead,
    ];
    show();
    const hint = "Choose a department or site to see the numbers";
    expect(screen.getByText(hint)).toBeVisible();
    expect(chip("Late")).toBeVisible();
    expect(names()).toHaveLength(1);
    await chooseOption("Department", "Printing");
    expect(last(hrRefs.timeBoard)).toMatchObject({ departmentId: "d1" });
    expect(screen.queryByText(hint)).toBeNull();
    expect(chip("1 Late")).toBeVisible();
  });

  it("asks nothing without the permission", () => {
    people([ARTHIT]);
    state.access.permissions = [HR_CODES.self];
    show();
    expect(screen.getByTestId("hr-denied")).toBeVisible();
    expect(state.asked).toEqual([]);
  });

  it("filters by what is looked for, and keeps it in the address", () => {
    people([ARTHIT, PIM]);
    show();
    fireEvent.click(chip("1 Absent"));
    expect(names()).toHaveLength(1);
    expect(last(hrRefs.timeBoard)).toMatchObject({ chips: ["ABSENT"] });
    // The numbers are those of everybody, whatever the list is filtered by.
    expect(last(hrRefs.timeSummary)).not.toHaveProperty("chips");
    expect(window.location.search).toBe("?view=month&show=absent");
    fireEvent.click(chip("0 Leave"));
    expect(screen.getByText("Nobody here")).toBeVisible();
    fireEvent.click(chip("2 All"));
    expect(names()).toHaveLength(2);
  });

  it("goes to today and back to the month for the same site", () => {
    people([ARTHIT]);
    show("&site=w1&show=late&from=2026-11-01&to=2026-11-30");
    fireEvent.click(screen.getByRole("radio", { name: "Today" }));
    expect(window.location.search).toBe("?site=w1");
    fireEvent.click(screen.getByRole("radio", { name: "Month" }));
    expect(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    ).toEqual({ site: "w1", view: "month" });
  });
});

describe("the site of a team lead", () => {
  const TWO = [
    { id: "w1", code: "HQ", name: "Head office" },
    { id: "w2", code: "MK", name: "Mill" },
  ];
  const site = () => screen.queryByRole("combobox", { name: "Site" });
  const shown = () =>
    Object.fromEntries(new URLSearchParams(window.location.search));

  it("goes along to Today, where it can be taken off again", async () => {
    people([ARTHIT]);
    state.access.sites = TWO;
    show();
    await chooseOption("Site", "MK · Mill");
    expect(last(hrRefs.timeBoard)).toMatchObject({ warehouseId: "w2" });
    fireEvent.click(screen.getByRole("radio", { name: "Today" }));
    expect(shown()).toEqual({ site: "w2" });
    expect(last(hrRefs.teamPage)).toMatchObject({ warehouseId: "w2" });
    expect(site()).toHaveTextContent("Mill");
    await chooseOption("Site", "All sites");
    expect(shown()).toEqual({});
    expect(last(hrRefs.teamPage)).not.toHaveProperty("warehouseId");
  });

  it("can be taken off a link even by who has only that one", () => {
    state.access.sites = TWO.slice(0, 1);
    renderWithIntl(screenAt("&site=w1", ""), {
      locale: "en",
      hrWorkflow: "team",
      preserveProviders: true,
    });
    expect(site()).toBeVisible();
  });

  it("is not asked for when there is only one", () => {
    renderWithIntl(screenAt("", ""), {
      locale: "en",
      hrWorkflow: "team",
      preserveProviders: true,
    });
    expect(site()).toBeNull();
  });
});

describe("the choice of days", () => {
  const choose = async (preset?: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    const sheet = await screen.findByRole("dialog");
    if (preset !== undefined)
      fireEvent.click(within(sheet).getByRole("button", { name: preset }));
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Apply filters" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };

  it.each([
    ["Apply alone", undefined],
    ["This month", "This month"],
  ])("stays the month after %s", async (_what, preset) => {
    people([ARTHIT]);
    show();
    await choose(preset);
    expect(window.location.search).toBe("?view=month");
    expect(screen.getByText("December 2026")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "A month earlier" }));
    expect(last(hrRefs.timeBoard)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("comes back to this month from another range", async () => {
    people([ARTHIT]);
    show("&from=2026-11-26&to=2026-12-05");
    await choose("This month");
    expect(window.location.search).toBe("?view=month");
  });
});

describe("the link to the days gone by", () => {
  it("shows the settled days of an old link to everybody, not what is open", () => {
    people([ARTHIT, PIM]);
    renderWithIntl(
      screenAt("&tab=certified&from=2026-11-02&to=2026-11-20", "days"),
      { locale: "en", hrWorkflow: "team", preserveProviders: true },
    );
    expect(names()).toHaveLength(2);
    expect(last(hrRefs.timeBoard)).toMatchObject({
      from: "2026-11-02",
      to: "2026-11-20",
    });
    expect(last(hrRefs.timeBoard)).not.toHaveProperty("chips");
    fireEvent.click(chip("1 Late"));
    expect(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    ).toEqual({
      view: "month",
      show: "late",
      from: "2026-11-02",
      to: "2026-11-20",
    });
  });

  it("shows who has something to fix in the last 31 days, whatever the month", () => {
    people([ARTHIT, PIM]);
    renderWithIntl(screenAt("&site=w1", "days"), {
      locale: "en",
      hrWorkflow: "team",
      preserveProviders: true,
    });
    expect(names()).toHaveLength(1);
    expect(last(hrRefs.timeBoard)).toMatchObject({
      from: "2026-11-09",
      to: TODAY,
      warehouseId: "w1",
      chips: [...SHEET_GROUPS.FIX],
    });
    // The rest of what it stands for stays when one thing is changed.
    fireEvent.click(chip("2 All"));
    expect(names()).toHaveLength(2);
    expect(last(hrRefs.timeBoard)).toMatchObject({ from: "2026-11-09" });
    expect(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    ).toEqual({
      view: "month",
      site: "w1",
      from: "2026-11-09",
      to: TODAY,
    });
  });
});

describe("a day of the month", () => {
  const open = async (name = /^Arthit Wongdee/) => {
    fireEvent.click(screen.getByRole("button", { name }));
    return await screen.findByRole("dialog");
  };

  it("opens the day to fix first, then any other that is tapped", async () => {
    people([ARTHIT, PIM]);
    show();
    const sheet = await open();
    expect(
      within(sheet).getByRole("heading", { name: "Arthit Wongdee" }),
    ).toBeVisible();
    expect(sheet).toHaveTextContent("07:55 – ?");
    fireEvent.click(
      within(sheet).getByRole("button", { name: /3 Dec.*Late 21 min/ }),
    );
    expect(sheet).toHaveTextContent("08:21 – 17:00");
    expect(
      within(sheet).queryByRole("button", { name: "Add clock-out" }),
    ).toBeNull();
    fireEvent.click(within(sheet).getByRole("link", { name: "Details" }));
    await waitFor(() =>
      expect(state.push).toHaveBeenCalledWith(
        "/hr/review?employee=a1&date=2026-12-03",
      ),
    );
  });

  it("counts hours of leave on a late day for both, as its row does", async () => {
    const late = day("2026-12-03", ["LATE"], {
      lateMinutes: 10,
      leaveMinutes: 240,
    });
    people([person("a1", "Arthit Wongdee", [late])]);
    show();
    const counts = within(await open()).getByRole("list", {
      name: "This month in short",
    });
    expect(counts).toHaveTextContent("Late1");
    expect(counts).toHaveTextContent("Leave1");
  });

  it("opens the day of the kind that is filtered by", async () => {
    people([ARTHIT]);
    show("&show=late");
    expect(await open()).toHaveTextContent("08:21 – 17:00");
  });

  it("opens the very day that is tapped on a wide screen", async () => {
    onWideScreen();
    people([ARTHIT, PIM]);
    show();
    expect(screen.getByRole("table")).toBeVisible();
    const mark = screen
      .getAllByRole("button", { name: /3 Dec.*Late 21 min/ })
      .at(0)!;
    mark.focus();
    fireEvent.click(mark);
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toHaveTextContent("08:21 – 17:00");
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mark).toHaveFocus();
  });

  it("is closed by Back, which stays on the month as it was", async () => {
    people([ARTHIT, PIM]);
    show("&show=fix");
    await open();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.search).toBe("?view=month&show=fix");
    expect(names()).toHaveLength(1);
  });

  it("is fixed where it is, and leaves the list of days to fix", async () => {
    people([ARTHIT]);
    state.queries.set(
      getFunctionName(hrRefs.reviewDayDetail),
      answer({
        ok: true,
        timezone: "Asia/Bangkok",
        today: TODAY,
        detail: {
          businessDate: FORGOT.date,
          revision: 3,
          originalStartAt: FORGOT.startAt,
        },
      }),
    );
    const save = vi.fn(async () => {
      people([
        person("a1", "Arthit Wongdee", [day("2026-12-02", ["ON_TIME"])]),
      ]);
      return answer({ written: true });
    });
    registerTestMutation(hrRefs.disposeDay, save);
    show("&show=fix");
    const sheet = await open();
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Add clock-out" }),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Forgot" }));
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Save time" }));
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: "a1",
        businessDate: "2026-12-02",
        expectedRevision: 3,
        end: { minute: 1020, nextDay: false },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Nobody here")).toBeVisible();
    expect(screen.getByText("Time fixed for Arthit Wongdee")).toBeVisible();
  });

  it.each([
    ["one's own time", { own: true }, FORGOT, "/hr/time/2026-12-02"],
    [
      "a closed period",
      {},
      { ...FORGOT, closed: true },
      "/hr/review?employee=a1&date=2026-12-02",
    ],
  ])("offers no fix for %s", async (_what, patch, one, href) => {
    people([person("a1", "Arthit Wongdee", [one], patch)]);
    show();
    const sheet = await open();
    expect(within(sheet).queryByRole("button", { name: /^Add/ })).toBeNull();
    expect(
      within(sheet).getByRole("link", { name: "Details" }),
    ).toHaveAttribute("href", href);
  });
});

describe("the download", () => {
  const part = (csv: string, rows: number, nextCursor: string | null) =>
    answer({ written: true, csv, rows, nextCursor });
  const open = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    return await screen.findByRole("dialog", { name: "Download for Excel" });
  };
  beforeEach(() => {
    state.access.permissions = [
      HR_CODES.self,
      HR_CODES.review,
      HR_CODES.export,
    ];
    people([ARTHIT, PIM]);
  });

  it("is only for who may take time out", () => {
    state.access.permissions = [HR_CODES.self, HR_CODES.review];
    show();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("joins the parts of what the page shows into one file", async () => {
    const next: ((value: unknown) => void)[] = [];
    const send = vi.fn(() => new Promise((resolve) => next.push(resolve)));
    registerTestMutation(hrRefs.downloadTime, send);
    show("&q=Som&show=late");
    const dialog = await open();
    expect(dialog).toHaveTextContent("December 2026 · “Som”");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Download Overtime" }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        report: "OVERTIME",
        from: "2026-12-01",
        to: "2026-12-31",
        search: "Som",
      }),
    );
    await act(async () =>
      next[0]!(
        part(
          "\uFEFFemployee_code,employee_name,paid\r\n00123,สมชาย,yes\r\n",
          1,
          "c1",
        ),
      ),
    );
    // Found among people the search leaves out, so it is not known how far.
    expect(within(dialog).getByRole("progressbar")).not.toHaveAttribute(
      "aria-valuenow",
    );
    expect(dialog).toHaveTextContent("1 row");
    expect(state.saved).not.toHaveBeenCalled();
    await act(async () => next[1]!(part("A7,Som,no\r\n", 2, null)));
    expect(state.saved).toHaveBeenCalledExactlyOnceWith(
      "overtime-2026-12-01_2026-12-31.csv",
      '\uFEFFEmployee code,Name,Paid\r\n"=""00123""",สมชาย,Yes\r\n"=""A7""",Som,No\r\n',
    );
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Saved · 3 rows",
    );
  });

  const covers = (people: number | null, wider = true) =>
    state.queries.set(
      getFunctionName(hrRefs.downloadCovers),
      answer({ ok: true, people, wider }),
    );

  it("says when the files hold more people than the page", async () => {
    covers(131);
    show("&q=Som");
    expect(last(hrRefs.downloadCovers)).toBeUndefined();
    const dialog = await open();
    expect(last(hrRefs.downloadCovers)).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
      search: "Som",
    });
    expect(within(dialog).getByRole("note")).toHaveTextContent(
      "The files cover 131 people, this page shows 2",
    );
  });

  it("says nothing when they hold the people of the page", async () => {
    covers(2, false);
    show();
    expect(within(await open()).getByRole("note")).toBeEmptyDOMElement();
  });

  it("counts everybody against a page of only some", async () => {
    covers(2, false);
    show("&show=absent");
    expect(within(await open()).getByRole("note")).toHaveTextContent(
      "The files cover 2 people, this page shows 1",
    );
  });

  it("says that there may be more when they are too many to count", async () => {
    covers(null);
    show();
    expect(within(await open()).getByRole("note")).toHaveTextContent(
      "The files may hold more people than this page",
    );
  });

  it("saves nothing when a part fails, says so, and starts again on a tap", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(part("a\r\n", 1, "c1"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(part("a\r\n", 1, null));
    registerTestMutation(hrRefs.downloadTime, send);
    show();
    const dialog = await open();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: "Download Summary per person",
        }),
      );
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "No file was saved.",
    );
    expect(state.saved).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Try again" }),
      );
    });
    expect(send.mock.calls[2]![0]).not.toHaveProperty("cursor");
    expect(state.saved).toHaveBeenCalledTimes(1);
  });

  it("says in Thai that there is nothing, and saves no empty file", async () => {
    registerTestMutation(hrRefs.downloadTime, async () =>
      part("h\r\n", 0, null),
    );
    show("", "th");
    fireEvent.click(screen.getByRole("button", { name: "ดาวน์โหลด" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getAllByRole("button")[0]!);
    });
    expect(within(dialog).getByRole("status")).toBeVisible();
    expect(state.saved).not.toHaveBeenCalled();
  });
});
