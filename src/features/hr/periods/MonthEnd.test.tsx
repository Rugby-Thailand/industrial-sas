import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Args = Record<string, unknown>;
const state = vi.hoisted(() => ({
  query: vi.fn<(name: string, args: Record<string, unknown>) => unknown>(),
  begin: vi.fn(),
  client: { query: vi.fn() },
  codes: new Set<string>(),
  today: "2026-12-26",
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  type Ref = Parameters<typeof name>[0];
  state.client.query.mockImplementation(async (ref: Ref, args: Args) =>
    state.query(name(ref), args),
  );
  return {
    useConvex: () => state.client,
    useQuery: (ref: Ref, args: Args | "skip") =>
      args === "skip" ? undefined : state.query(name(ref), args),
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: [...state.codes],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: state.today,
    identityKey: "month-org:month-user",
    sites: [],
  }),
  useHrCan: (code: string | readonly string[]) =>
    [code].flat().some((one) => state.codes.has(one)),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          window.addEventListener("app-query-state", listener);
          window.addEventListener("popstate", listener);
          return () => {
            window.removeEventListener("app-query-state", listener);
            window.removeEventListener("popstate", listener);
          };
        },
        () => window.location.search,
      ),
    ),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        event.preventDefault();
      }}
    />
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrPeriodsScreen } from "../PeriodsScreen";

const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const ready = (page: readonly unknown[], isDone = true) =>
  ok({
    ok: true,
    status: "ready",
    page,
    isDone,
    continueCursor: isDone ? "" : "next",
    sitesComplete: true,
    scanned: page.length,
  });

interface Site {
  id: string;
  name: string;
  status?: "DRAFT" | "CLOSING" | "CLOSED";
  start?: string;
  end?: string;
}
const item = (site: Site) => ({
  id: site.id,
  siteId: `w-${site.id}`,
  siteCode: site.id.toUpperCase(),
  siteName: site.name,
  siteActive: true,
  startDate: site.start ?? "2026-11-01",
  endDate: site.end ?? "2026-11-30",
  status: site.status ?? "DRAFT",
  draftVersion: 1,
  latestClosedVersion: site.status === "CLOSED" ? 1 : 0,
});
const day = (employee: number, date: string, issue?: string) => ({
  employeeId: `e${employee}`,
  employeeCode: `EMP-${employee}`,
  employeeName: `Worker ${employee} Surname`,
  businessDate: date,
  plan: { kind: "NONWORKING", reason: "NO_SCHEDULE" },
  workedMinutes: 0,
  outsideShiftMinutes: 0,
  status: issue === undefined ? "READY" : "EXCEPTION",
  ...(issue === undefined ? {} : { issue }),
  disposition: null,
});
const totals = {
  employees: 3,
  days: 3,
  exceptions: 0,
  unfinished: 0,
  workedMinutes: 0,
  outsideShiftMinutes: 0,
  absentDays: 0,
  leaveDays: 0,
  nonworkingDays: 0,
};
const preview = (id: string, view: Args) =>
  ok({
    ok: true,
    period: {
      id,
      siteCode: id,
      siteName: id,
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: view.kind === "CLOSED" ? "CLOSED" : "DRAFT",
      draftVersion: 1,
      latestClosedVersion: view.kind === "CLOSED" ? 1 : 0,
      timezone: "Asia/Bangkok",
      timezoneSupported: true,
    },
    versions: [],
    versionsComplete: true,
    view,
  });
const draft = (blocker: string | null, rows: readonly unknown[]) => ({
  kind: "DRAFT",
  totals,
  blocker,
  fingerprint: "seen",
  rows,
});
const DONE = draft(
  null,
  [1, 2, 3].map((one) => day(one, "2026-11-02")),
);
const BLOCKED = draft("PERIOD_NOT_READY", [
  day(1, "2026-11-02"),
  day(2, "2026-11-24", "PENDING_CORRECTION"),
  day(3, "2026-11-25", "MISSING_END"),
  day(3, "2026-11-26", "MISSING_RECORD"),
]);

function world(
  sites: readonly Site[],
  views: Readonly<Record<string, Args>>,
  people: (args: Args) => unknown = () => undefined,
) {
  state.query.mockImplementation((name, args) => {
    if (name === "hr/periods:listPage") return ready(sites.map(item));
    if (name === "hr/periods:preview") {
      const id = String(args.periodId);
      return views[id] && preview(id, views[id]);
    }
    if (name === "hr/periods:draftEmployeesPage") return people(args);
    return undefined;
  });
}
const page = () => (
  <NavigationGuardProvider>
    <main>
      <HrPeriodsScreen />
    </main>
  </NavigationGuardProvider>
);
const open = (locale: "en" | "th" = "en") =>
  renderWithIntl(page(), {
    locale,
    hrWorkflow: "periods",
    preserveProviders: true,
  });
const places = () => screen.getByRole("group", { name: "Workplaces" });

let stopTracking: () => void;
beforeEach(() => {
  sessionStorage.clear();
  state.query.mockReset();
  state.begin.mockReset();
  registerTestMutation(hrRefs.beginClose, state.begin);
  state.today = "2026-12-26";
  state.codes = new Set([
    "hr.period.close",
    "hr.period.export",
    "hr.team.review",
    "hr.people.read",
    "hr.people.manage",
  ]);
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
  window.history.pushState({}, "", "/en/hr/periods");
});
afterEach(() => stopTracking());

describe("the month", () => {
  const sites = [
    { id: "bn", name: "Bang Na" },
    { id: "lk", name: "Lat Krabang" },
    { id: "ry", name: "Rayong", status: "CLOSED" as const },
    {
      id: "old",
      name: "Bang Na",
      status: "CLOSED" as const,
      start: "2026-10-01",
      end: "2026-10-31",
    },
  ];

  it("shows a ring for each workplace and who holds the chosen one open", async () => {
    world(sites, { bn: BLOCKED, lk: DONE });
    open();
    expect(
      screen.getByRole("heading", { level: 1, name: "Month end · November" }),
    ).toBeVisible();
    const bangNa = within(places()).getByRole("button", { name: /^1 of 3/ });
    expect(bangNa).toHaveAccessibleName(
      "1 of 3 people finished Bang Na 2 of 3 to finish",
    );
    expect(bangNa).toHaveAttribute("aria-pressed", "true");
    expect(
      await within(places()).findByRole("button", {
        name: "3 of 3 people finished Lat Krabang Ready to close",
      }),
    ).toHaveAttribute("aria-pressed", "false");
    // A closed workplace needs no reading: its ring is full, with a tick.
    expect(
      within(places()).getByRole("button", { name: "Rayong Closed" }),
    ).toBeVisible();
    expect(
      state.query.mock.calls.some(
        ([name, args]) =>
          name === "hr/periods:preview" && args.periodId === "ry",
      ),
    ).toBe(false);

    const close = screen.getByRole("button", { name: "Close Bang Na" });
    expect(close).toBeDisabled();
    expect(close).toHaveAccessibleDescription("2 of 3 to finish");

    // One line per person, not per day, opening where it is put right.
    const list = screen.getByRole("list", { name: "To finish at Bang Na" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        expect.stringContaining("24 Nov request waiting"),
        "/hr/review?employee=e2&date=2026-11-24",
      ],
      [
        expect.stringContaining("25 Nov no clock-out · 1 more day"),
        "/hr/review?employee=e3&date=2026-11-25",
      ],
    ]);
    // Other months follow, one line each.
    expect(screen.getByRole("link", { name: /^October/ })).toHaveAttribute(
      "href",
      "/hr/periods?period=old",
    );
  });

  it("changes the workplace in place: the address follows and Back still leaves", async () => {
    world(sites, { bn: BLOCKED, lk: DONE });
    open();
    const before = window.history.length;
    fireEvent.click(
      await within(places()).findByRole("button", { name: /Lat Krabang/ }),
    );
    expect(window.location.search).toBe("?period=lk");
    expect(window.history.length).toBe(before);
    expect(
      screen.getByRole("button", { name: "Close Lat Krabang" }),
    ).toBeEnabled();
    expect(screen.queryByRole("list", { name: /To finish/ })).toBeNull();
    // The ring left behind keeps its count while it is read again.
    expect(
      within(places()).getByRole("button", {
        name: "1 of 3 people finished Bang Na 2 of 3 to finish",
      }),
    ).toBeVisible();
  });

  it("returns to the line it was left from, or the next one when it is done", () => {
    world(sites, { bn: BLOCKED, lk: DONE });
    const first = open();
    fireEvent.click(screen.getByRole("link", { name: /Worker 3/ }));
    expect(window.history.state.hrPeopleLeft).toMatchObject({ row: 1 });
    first.unmount();
    // Back on the page: the same person is still there.
    const second = open();
    expect(screen.getByRole("link", { name: /Worker 3/ })).toHaveFocus();
    // Remembered once: another visit starts at the top.
    expect(window.history.state.hrPeopleLeft).toBeUndefined();

    fireEvent.click(screen.getByRole("link", { name: /Worker 3/ }));
    second.unmount();
    world(sites, {
      bn: draft("PERIOD_NOT_READY", [
        day(2, "2026-11-24", "MISSING_END"),
        day(3, "2026-11-25"),
      ]),
      lk: DONE,
    });
    open();
    expect(screen.getByRole("link", { name: /Worker 2/ })).toHaveFocus();
  });

  it("names who is left without a way in for somebody who may not review", () => {
    state.codes.delete("hr.team.review");
    world(sites, { bn: BLOCKED, lk: DONE });
    open();
    const list = screen.getByRole("list", { name: "To finish at Bang Na" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByRole("link")).toBeNull();
  });
});

describe("closing", () => {
  it("asks once with the number of people, closes what was on screen, and stays on the month", async () => {
    const sites: Site[] = [
      { id: "bn", name: "Bang Na" },
      { id: "next", name: "Bang Na", start: "2026-12-01", end: "2026-12-31" },
    ];
    world(sites, { bn: DONE });
    state.begin.mockResolvedValue(
      ok({ written: true, documentId: "v1", replayed: false }),
    );
    const view = open();
    // One workplace needs no choosing and no name on the button.
    expect(within(places()).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByTestId("hr-month-close"));
    const ask = screen.getByRole("group", {
      name: "Lock the time of 3 people for November?",
    });
    expect(screen.queryByTestId("hr-month-close")).toBeNull();
    fireEvent.click(within(ask).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(state.begin).toHaveBeenCalledTimes(1));
    expect(state.begin.mock.calls[0]![0]).toMatchObject({
      periodId: "bn",
      expectedFingerprint: "seen",
    });
    await waitFor(() => expect(places()).toHaveFocus());

    sites[0] = { ...sites[0]!, status: "CLOSED" };
    world(sites, {
      bn: {
        kind: "CLOSED",
        versionId: "v1",
        version: 1,
        closedAt: 0,
        totals,
        rowsPaged: false,
        rows: [],
      },
    });
    view.rerender(page());
    expect(
      await screen.findByRole("button", { name: "Download CSV v1" }),
    ).toBeVisible();
    // December is the next month with work, and is not turned to by itself.
    expect(
      screen.getByRole("heading", { level: 1, name: "Month end · November" }),
    ).toBeVisible();
    expect(places()).toHaveTextContent("Closed");
    expect(
      screen.getByRole("button", { name: "Open to correct" }),
    ).toBeVisible();
  });

  it("puts the question away with Back before the page is left", async () => {
    world([{ id: "bn", name: "Bang Na" }], { bn: DONE });
    open();
    fireEvent.click(screen.getByTestId("hr-month-close"));
    expect(screen.getByTestId("hr-month-close-confirm")).toHaveFocus();
    await act(async () => {
      const pop = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      window.history.back();
      await pop;
    });
    expect(window.location.pathname).toBe("/en/hr/periods");
    expect(screen.queryByTestId("hr-month-close-confirm")).toBeNull();
    expect(screen.getByTestId("hr-month-close")).toBeEnabled();
  });

  it("keeps the month open with the reason when the server refuses", async () => {
    world([{ id: "bn", name: "Bang Na" }], { bn: DONE });
    state.begin.mockResolvedValue(
      ok({ written: false, error: { code: "PERIOD_CHANGED" } }),
    );
    open();
    fireEvent.click(screen.getByTestId("hr-month-close"));
    fireEvent.click(screen.getByTestId("hr-month-close-confirm"));
    expect(await screen.findByTestId("hr-write-refused")).toBeVisible();
  });

  it("waits for the last day and says from when it can close", () => {
    const sites = [
      { id: "dec", name: "Bang Na", start: "2026-12-01", end: "2026-12-31" },
    ];
    world(sites, {
      dec: draft("PERIOD_INCLUDES_FUTURE", [
        day(1, "2026-12-02"),
        { ...day(1, "2026-12-30"), status: "UPCOMING" },
      ]),
    });
    open();
    const close = screen.getByTestId("hr-month-close");
    expect(close).toBeDisabled();
    expect(close).toHaveAccessibleDescription("Can close from 1 Jan");
    expect(
      screen.getByRole("img", { name: "1 of 1 people finished" }),
    ).toBeVisible();
  });
});

describe("a workplace too large for one read", () => {
  const sites = [{ id: "big", name: "Rayong" }];
  const person = (employee: number, issue?: string) => ({
    employeeId: `e${employee}`,
    code: `EMP-${employee}`,
    name: `Worker ${employee}`,
    totals,
    rows: [day(employee, "2026-11-23", issue)],
  });

  it("is counted a page at a time, and closes in steps", async () => {
    world(sites, { big: { kind: "PAGED", blocker: null } }, (args) =>
      args.cursor === "next"
        ? ready([person(3)])
        : ready([person(1), person(2)], false),
    );
    state.begin.mockResolvedValue(
      ok({ written: true, documentId: "v1", replayed: false }),
    );
    open();
    expect(screen.getByTestId("hr-month-close")).toBeDisabled();
    expect(
      await screen.findByRole("img", { name: "3 of 3 people finished" }),
    ).toBeVisible();
    // The ring and the list below it share the one reading.
    expect(
      state.query.mock.calls.filter(
        ([name]) => name === "hr/periods:draftEmployeesPage",
      ),
    ).toHaveLength(2);
    fireEvent.click(screen.getByTestId("hr-month-close"));
    expect(
      screen.getByRole("group", {
        name: "Lock the time of 3 people for November? You see the totals before it closes.",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByTestId("hr-month-close-confirm"));
    await waitFor(() => expect(state.begin).toHaveBeenCalledTimes(1));
    expect(state.begin.mock.calls[0]![0]).not.toHaveProperty(
      "expectedFingerprint",
    );
  });

  it("lists who is left from every page", async () => {
    world(sites, { big: { kind: "PAGED", blocker: null } }, (args) =>
      args.cursor === "next"
        ? ready([person(3, "MISSING_RECORD")])
        : ready([person(1), person(2)], false),
    );
    open();
    expect(
      await screen.findByRole("link", { name: /Worker 3.*no attendance/ }),
    ).toHaveAttribute("href", "/hr/review?employee=e3&date=2026-11-23");
    expect(screen.getByTestId("hr-month-close")).toBeDisabled();
  });

  /** One person whose day somebody else puts right meanwhile. */
  const oneLeft = () => {
    const server = {
      fixed: false,
      hold: undefined as Promise<void> | undefined,
      readings: 0,
    };
    world(sites, { big: { kind: "PAGED", blocker: null } }, () => {
      server.readings += 1;
      const answer = ready([
        person(1, server.fixed ? undefined : "MISSING_RECORD"),
      ]);
      return server.hold === undefined
        ? answer
        : server.hold.then(() => answer);
    });
    return server;
  };
  const comeBack = async () => {
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
  };

  it("counts again when the window comes back, and shows the last count until then", async () => {
    const server = oneLeft();
    open();
    expect(
      await screen.findByRole("img", { name: "0 of 1 people finished" }),
    ).toBeVisible();
    server.fixed = true;
    // Going away for a moment is no reason to read everybody again.
    await comeBack();
    expect(server.readings).toBe(1);

    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    let answer!: () => void;
    server.hold = new Promise((resolve) => (answer = resolve));
    await comeBack();
    expect(server.readings).toBe(2);
    expect(
      screen.getByRole("img", { name: "0 of 1 people finished" }),
    ).toBeVisible();
    expect(screen.getByTestId("hr-month-close")).toBeDisabled();
    await act(async () => answer());
    expect(
      await screen.findByRole("img", { name: "1 of 1 people finished" }),
    ).toBeVisible();
    expect(screen.getByTestId("hr-month-close")).toBeEnabled();
  });

  it("has an icon that counts again at once, and keeps its focus", async () => {
    const server = oneLeft();
    open();
    const again = await screen.findByRole("button", { name: "Count again" });
    server.fixed = true;
    again.focus();
    fireEvent.click(again);
    fireEvent.click(again);
    expect(again).toHaveAttribute("aria-busy", "true");
    expect(
      await screen.findByRole("img", { name: "1 of 1 people finished" }),
    ).toBeVisible();
    expect(server.readings).toBe(2);
    expect(again).toHaveFocus();
    expect(again).not.toHaveAttribute("aria-busy");
  });

  it("leaves the focus on the ring that was chosen when its count arrives", async () => {
    world(
      [{ id: "bn", name: "Bang Na" }, ...sites],
      { bn: BLOCKED, big: { kind: "PAGED", blocker: null } },
      () => ready([person(1)]),
    );
    open();
    const big = within(places()).getByRole("button", { name: /Rayong/ });
    big.focus();
    fireEvent.click(big);
    await screen.findByRole("button", { name: "Count again" });
    expect(
      within(places()).getByRole("button", { name: /Rayong/, pressed: true }),
    ).toHaveFocus();
  });

  it("needs no such icon where the count follows by itself", async () => {
    world([{ id: "bn", name: "Bang Na" }], { bn: DONE });
    open();
    expect(
      await screen.findByRole("img", { name: "3 of 3 people finished" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Count again" })).toBeNull();
  });

  it("offers to count again, and leaves closing to the server's own check", async () => {
    let refuse = true;
    world(sites, { big: { kind: "PAGED", blocker: null } }, () =>
      refuse ? ok({ ok: false, code: "NOT_FOUND" }) : ready([person(1)]),
    );
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(screen.getByTestId("hr-month-close")).toBeDisabled();
    await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByTestId("hr-month-close")).toBeEnabled();
    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("img", { name: "1 of 1 people finished" }),
    ).toBeVisible();
  });
});

describe("every period", () => {
  it("is a step of its own, and Back returns to the month", async () => {
    world(
      [
        { id: "bn", name: "Bang Na" },
        {
          id: "old",
          name: "Rayong",
          status: "CLOSED",
          start: "2026-10-01",
          end: "2026-10-31",
        },
      ],
      { bn: DONE },
    );
    open();
    fireEvent.click(screen.getByRole("button", { name: "All periods" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "All periods" }),
    ).toBeVisible();
    // Opened from the foot of the month, it starts at its own top.
    expect(screen.getByRole("group", { name: "All periods" })).toHaveFocus();
    expect(
      screen.getByRole("link", { name: /October.*Rayong/ }),
    ).toHaveAttribute("href", "/hr/periods/old");
    await act(async () => {
      const pop = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      window.history.back();
      await pop;
    });
    expect(
      screen.getByRole("heading", { level: 1, name: "Month end · November" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "All periods" })).toHaveFocus();
  });

  it("says when there is none and offers to start one", () => {
    world([], {});
    open("th");
    expect(screen.getByText("ยังไม่มีงวด")).toBeVisible();
    expect(screen.getByRole("button", { name: "สร้างงวด" })).toBeEnabled();
  });
});

describe("somebody who may download closed months only", () => {
  beforeEach(() => {
    state.codes = new Set(["hr.period.export", "hr.people.read"]);
  });

  it("finds the closed month and its file, with nothing to close or start", () => {
    world([{ id: "ry", name: "Rayong", status: "CLOSED" }], {
      ry: { kind: "CLOSED", versionId: "v1", version: 1, totals, rows: [] },
    });
    open();
    expect(screen.getByRole("button", { name: /^Download CSV/ })).toBeEnabled();
    expect(screen.queryByTestId("hr-month-close")).toBeNull();
    expect(screen.queryByRole("button", { name: /new period/i })).toBeNull();
    // Who holds a month open is a draft, which this member may not read.
    expect(
      state.query.mock.calls.filter(
        ([name]) => name === "hr/periods:draftEmployeesPage",
      ),
    ).toEqual([]);
  });

  it("says that no month is closed yet, without an offer to start one", () => {
    world([], {});
    open("th");
    expect(screen.getByText("ยังไม่มีงวดที่ปิด")).toBeVisible();
    expect(screen.queryByRole("button", { name: "สร้างงวด" })).toBeNull();
  });
});
