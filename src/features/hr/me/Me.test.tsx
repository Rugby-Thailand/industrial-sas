/** My time as a month, and the list of everything about me. */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hrRefs } from "@/lib/convex/hrApi";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Args = Record<string, unknown>;
const TODAY = "2026-12-26";
const state = vi.hoisted(() => ({
  answers: new Map<string, (args: Record<string, unknown>) => unknown>(),
  asked: [] as [string, Record<string, unknown>][],
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useQuery: (ref: Parameters<typeof name>[0], args: Args | "skip") => {
      if (args === "skip") return undefined;
      state.asked.push([name(ref), args]);
      return state.answers.get(name(ref))?.(args);
    },
    useMutation: getTestMutation,
  };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a {...props} href={href} />
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org:actor",
    permissions: ["hr.self.access"],
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
  }),
  useHrCan: () => true,
}));

import { HrHistoryScreen } from "../HistoryScreen";
import { HrProfileScreen } from "../ProfileScreen";

const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const answer = (name: string, value: unknown) =>
  state.answers.set(name, () => ok(value));
const at = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+07:00`);

/** A day of eight hours from 8 to 5, unless it says otherwise. */
const day = (date: string, more: object = {}) => ({
  date,
  plan: {
    kind: "SCHEDULED",
    startAt: at(date, "08:00"),
    endAt: at(date, "17:00"),
    startTime: "08:00",
    endTime: "17:00",
  },
  startAt: at(date, "07:55"),
  endAt: at(date, "17:05"),
  chips: ["ON_TIME"],
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  workedMinutes: 480,
  overtimeMinutes: 0,
  ...more,
});
const DAYS = [
  day("2026-12-03", {
    startAt: at("2026-12-03", "08:32"),
    chips: ["LATE"],
    lateMinutes: 32,
    workedMinutes: 448,
  }),
  day("2026-12-04"),
  day("2026-12-06", {
    plan: { kind: "OFF" },
    startAt: null,
    endAt: null,
    chips: ["NONWORKING"],
    workedMinutes: 0,
  }),
  day("2026-12-10", {
    startAt: null,
    endAt: null,
    chips: ["LEAVE"],
    workedMinutes: 0,
  }),
  day("2026-12-17", {
    endAt: null,
    chips: ["ON_TIME", "MISSING_END"],
    workedMinutes: 0,
  }),
  day("2026-12-18", { chips: ["PENDING_CORRECTION"] }),
  day("2026-12-22", {
    startAt: null,
    endAt: null,
    chips: ["MISSING_RECORD"],
    workedMinutes: 0,
  }),
  day(TODAY, { endAt: null, chips: ["ON_TIME", "WORKING"], workedMinutes: 0 }),
];
/** Why a day cannot be fixed, for the days that cannot. */
let noFix: Readonly<Record<string, string>>;

const months = (days: readonly { date: string; workedMinutes: number }[]) =>
  state.answers.set("hr/timeResults:mine", ({ from, to }) => {
    const shown = days.filter(
      ({ date }) => date >= (from as string) && date <= (to as string),
    );
    return ok({
      ok: true,
      today: TODAY,
      totals: {
        workedMinutes: shown.reduce((sum, row) => sum + row.workedMinutes, 0),
      },
      days: shown,
    });
  });
const lastAsked = (name: string) =>
  state.asked.filter(([asked]) => asked === name).at(-1)?.[1];

beforeEach(() => {
  state.answers.clear();
  state.asked = [];
  noFix = {};
  months(DAYS);
  state.answers.set("hr/requestForm:days", ({ from }) =>
    ok({
      ok: true,
      today: TODAY,
      items: [{ date: from, noFix: noFix[from as string] ?? null }],
    }),
  );
});
afterEach(() => cleanup());

describe("my month", () => {
  const open = (query = "", locale: "en" | "th" = "en") => {
    window.history.replaceState({}, "", `/${locale}/hr/time${query}`);
    renderWithIntl(<HrHistoryScreen />, { hrWorkflow: "history", locale });
  };
  const cell = (name: RegExp) => screen.getByRole("button", { name });
  const ask = () => screen.queryByRole("link", { name: /Ask to fix/ });

  it("opens this month on the last day without a time, and offers to fix it", () => {
    open();
    expect(
      screen.getByRole("heading", { level: 1, name: "December 2026" }),
    ).toBeInTheDocument();
    expect(lastAsked("hr/timeResults:mine")).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    const shown = screen.getByRole("region", { name: /22 Dec/ });
    expect(within(shown).getByText("No time recorded")).toBeInTheDocument();
    expect(ask()).toHaveAttribute(
      "href",
      "/hr/requests?kind=fix&date=2026-12-22",
    );
  });

  it("sums the month up in the order of what to do, with a word for each picture", () => {
    open();
    const sums = within(
      screen.getByRole("list", { name: "This month in short" }),
    ).getAllByRole("listitem");
    expect(sums.map((item) => item.textContent)).toEqual([
      "To fix2",
      "Being checked1",
      "Late1",
      "Leave1",
      "Fine1",
      "Worked 23 h 28 min",
    ]);
  });

  it("says in every day's name what happened, and opens no day that has not come", () => {
    open();
    expect(cell(/3 Dec · .*32/)).toBeInTheDocument();
    expect(cell(/6 Dec · Day off/)).toBeInTheDocument();
    expect(cell(/17 Dec · No clock-out/)).toBeInTheDocument();
    expect(cell(/18 Dec · Time fix waiting/)).toBeInTheDocument();
    expect(cell(/26 Dec · At work/)).toHaveAttribute("aria-current", "date");
    expect(screen.queryByRole("button", { name: /27 Dec/ })).toBeNull();
    expect(screen.getByText("27")).toBeInTheDocument();
  });

  it("shows the times of the day that is tapped, and keeps it in the address without a step for Back", () => {
    open();
    const steps = window.history.length;
    fireEvent.click(cell(/17 Dec/));
    const shown = screen.getByRole("region", { name: /17 Dec/ });
    expect(shown).toHaveTextContent("07:55 – ?");
    expect(within(shown).getByText(/Shift 08:00–17:00/)).toBeInTheDocument();
    expect(ask()).toHaveAttribute(
      "href",
      "/hr/requests?kind=fix&date=2026-12-17",
    );
    expect(screen.getByRole("link", { name: "Details" })).toHaveAttribute(
      "href",
      "/hr/time/2026-12-17",
    );
    expect(window.location.search).toBe("?day=2026-12-17");
    expect(window.history.length).toBe(steps);
  });

  it("turns to earlier months and back, but never past this one", () => {
    months([...DAYS, day("2026-11-05")]);
    open();
    const later = screen.getByRole("button", { name: "Next month" });
    expect(later).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(lastAsked("hr/timeResults:mine")).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(window.location.search).toBe("?month=2026-11");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "November 2026",
    );
    expect(screen.getByRole("region", { name: /5 Nov/ })).toHaveTextContent(
      "07:55 – 17:05",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(window.location.search).toBe("");
  });

  it.each([
    ["?day=2026-12-04", "December 2026", /4 Dec/],
    ["?month=2026-11", "November 2026", /5 Nov/],
    // A day or month still to come, or none at all, opens this month.
    ["?day=2027-01-04", "December 2026", /22 Dec/],
    ["?month=2027-01", "December 2026", /22 Dec/],
    ["?month=soon&day=never", "December 2026", /22 Dec/],
  ])("opens the address %s at %s", (query, month, region) => {
    months([...DAYS, day("2026-11-05")]);
    open(query);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(month);
    expect(screen.getByRole("region", { name: region })).toBeInTheDocument();
  });

  it.each([
    ["HR_PERIOD_CLOSED", "The period is closed, so the time cannot be changed"],
    ["HR_DAY_ON_APPROVED_LEAVE", "On leave, so the time cannot be changed"],
  ])("says why a day cannot be fixed (%s)", (code, reason) => {
    noFix = { "2026-12-17": code };
    open("?day=2026-12-17");
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(ask()).toBeNull();
  });

  it("leads to the request when a fix is already waiting", () => {
    noFix = { "2026-12-18": "CORRECTION_ALREADY_PENDING" };
    open("?day=2026-12-18");
    expect(
      screen.getByRole("link", { name: "See the request" }),
    ).toHaveAttribute("href", "/hr/requests?view=sent");
    expect(ask()).toBeNull();
  });

  it("keeps the button in its place until it is known whether the day can be fixed", () => {
    state.answers.delete("hr/requestForm:days");
    open();
    expect(screen.getByRole("button", { name: /Ask to fix/ })).toBeDisabled();
  });

  it("does not offer to fix today while it is running", () => {
    open(`?day=${TODAY}`);
    const shown = screen.getByRole("region", { name: /26 Dec/ });
    expect(shown).toHaveTextContent("07:55 – …");
    expect(ask()).toBeNull();
    expect(lastAsked("hr/requestForm:days")).toBeUndefined();
  });

  it("moves with the arrow keys over days that cannot be opened, and has one Tab stop", () => {
    open("?day=2026-12-04");
    const stops = () =>
      within(screen.getByRole("grid"))
        .getAllByRole("button")
        .filter((button) => button.tabIndex === 0);
    expect(stops()).toEqual([cell(/\b4 Dec/)]);
    fireEvent.keyDown(cell(/\b4 Dec/), { key: "ArrowRight" });
    // The 5th has no record in this month, so the 6th is next.
    expect(cell(/\b6 Dec/)).toHaveFocus();
    expect(stops()).toEqual([cell(/\b6 Dec/)]);
    fireEvent.keyDown(cell(/\b6 Dec/), { key: "ArrowUp" });
    expect(cell(/\b6 Dec/)).toHaveFocus();
  });

  it("starts the week on Monday and keeps every date under its weekday", () => {
    open();
    const rows = within(screen.getByRole("grid")).getAllByRole("row");
    expect(
      within(rows[0]!)
        .getAllByRole("columnheader")
        .map((head) => head.getAttribute("aria-label")),
    ).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    // 1 December 2026 is a Tuesday.
    const first = within(rows[1]!).getAllByRole("gridcell");
    expect(first.map((item) => item.textContent)).toEqual([
      "",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
    ]);
  });

  it("says so when the account has no employee record", () => {
    answer("hr/timeResults:mine", { ok: false, code: "HR_NOT_LINKED" });
    open();
    expect(
      screen.getByText("This account is not linked to an employee"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("reads in Thai", () => {
    open("?day=2026-12-03", "th");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "ธันวาคม 2569",
    );
    const shown = screen.getByRole("region", { name: /3 ธ\.ค\./ });
    expect(shown).toHaveTextContent("สาย 32 นาที");
    expect(
      within(shown).getByRole("link", { name: "ขอแก้เวลา" }),
    ).toHaveAttribute("href", "/hr/requests?kind=fix&date=2026-12-03");
  });
});

describe("Me", () => {
  const employee = {
    id: "me",
    code: "EMP-001",
    displayName: "สมชาย แก้วดี",
    status: "ACTIVE",
    site: { id: "w1", code: "HQ", name: "คลังใหญ่" },
    position: null,
    department: null,
    supervisorName: "อนันต์ ศ.",
    employmentStartDate: "2024-07-01",
  };
  const open = (query = "", locale: "en" | "th" = "en") => {
    window.history.replaceState({}, "", `/${locale}/hr/profile${query}`);
    renderWithIntl(<HrProfileScreen />, { hrWorkflow: "profile", locale });
  };
  const holidays = (next: Readonly<Record<number, string>>) =>
    state.answers.set("hr/self:holidays", ({ year }) => {
      const date = next[year as number];
      return ok({
        ok: true,
        holidays: [],
        nextHoliday: date === undefined ? null : { date, name: "หยุด" },
      });
    });
  const row = (name: RegExp) => screen.getByRole("link", { name });
  beforeEach(() => {
    answer("hr/self:profile", {
      linked: true,
      timezone: "Asia/Bangkok",
      employed: true,
      employee,
    });
    holidays({ 2026: "2026-12-31" });
    answer("staffLine/self:context", { topics: [], status: "none" });
  });

  it("lists my time, job, holidays and papers under my name, and shows the days to fix", () => {
    open();
    expect(
      screen.getByRole("heading", { level: 1, name: "สมชาย แก้วดี" }),
    ).toBeInTheDocument();
    expect(row(/Time history/)).toHaveAttribute("href", "/hr/time");
    expect(row(/Time history/)).toHaveTextContent("2 days to fix");
    expect(row(/My job/)).toHaveAttribute("href", "/hr/profile?view=details");
    expect(row(/Company holidays/)).toHaveAttribute("href", "/hr/holidays");
    expect(row(/Company holidays/)).toHaveTextContent("Next 31 Dec");
    expect(row(/Documents/)).toHaveAttribute(
      "href",
      "/hr/profile?view=documents",
    );
    expect(screen.queryByRole("link", { name: /My LINE/ })).toBeNull();
  });

  it("stays quiet when every day has its times", () => {
    months([day("2026-12-04")]);
    open();
    expect(row(/Time history/)).not.toHaveTextContent("to fix");
  });

  it("names the first holiday of next year after the last one of this year", () => {
    holidays({ 2027: "2027-01-01" });
    open("", "th");
    expect(row(/วันหยุดบริษัท/)).toHaveTextContent("ถัดไป 1 ม.ค.");
    holidays({});
    cleanup();
    open("", "th");
    expect(row(/วันหยุดบริษัท/)).not.toHaveTextContent("ถัดไป");
  });

  it.each([
    ["linked", "Connected"],
    ["none", "Not connected"],
  ])("says whether LINE is connected (%s)", (status, words) => {
    answer("staffLine/self:context", { topics: ["myHr"], status });
    open();
    expect(row(/My LINE/)).toHaveAttribute("href", "/my-line");
    expect(
      within(row(/My LINE/)).getByText(words, { exact: true }),
    ).toBeInTheDocument();
  });

  it("says when nobody can use the record, and what to do without one", () => {
    answer("hr/self:profile", {
      linked: true,
      timezone: "Asia/Bangkok",
      employed: false,
      employee,
    });
    open();
    expect(
      screen.getByText("Self-service attendance is unavailable now"),
    ).toBeInTheDocument();
    cleanup();
    answer("hr/self:profile", { linked: false });
    open();
    expect(screen.getByTestId("hr-profile-unlinked")).toHaveTextContent(
      "Contact HR to link your account.",
    );
    expect(screen.queryByRole("link", { name: /Time history/ })).toBeNull();
  });

  it("shows only the facts HR has filled in, in the reader's language", () => {
    answer("hr/self:profile", {
      linked: true,
      timezone: "Asia/Bangkok",
      employed: true,
      employee: {
        ...employee,
        position: { name: "พนักงานคลัง", nameEn: "Warehouse worker" },
        schedule: {
          workDays: [1, 2, 3, 4, 5, 6],
          startTime: "08:00",
          endTime: "17:00",
          endsNextDay: false,
          breakMinutes: 60,
        },
      },
    });
    open("?view=details", "th");
    expect(
      screen.getByRole("heading", { level: 1, name: "ข้อมูลงานของฉัน" }),
    ).toBeInTheDocument();
    const facts = screen
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(facts).toEqual([
      ["รหัสพนักงาน", "EMP-001"],
      ["ตำแหน่ง", "พนักงานคลัง"],
      ["สถานที่ทำงาน", "HQ · คลังใหญ่"],
      ["หัวหน้า", "อนันต์ ศ."],
      ["เริ่มงาน", "1 กรกฎาคม 2567"],
      ["กะ", expect.stringContaining("08:00–17:00")],
      ["วันทำงาน", "จ–ส"],
    ]);
  });
});

describe("my papers", () => {
  const paper = (id: string, more: object = {}) => ({
    id,
    type: "LICENCE",
    title: "ใบขับขี่รถยก",
    attachments: [{ id: `${id}-1`, fileName: "หน้า.pdf" }],
    ...more,
  });
  const papers = (...items: object[]) =>
    answer("hr/employeeDocuments:mine", { ok: true, items });
  const open = async () => {
    window.history.replaceState({}, "", "/en/hr/profile?view=documents");
    renderWithIntl(<HrProfileScreen />, {
      hrWorkflow: "profile",
      locale: "en",
    });
    await act(async () => {});
  };
  const written = (args: { attachmentId: string }) => ({
    ok: true,
    value: { written: true, url: `https://files.test/${args.attachmentId}` },
  });

  it("gives every file a line that opens it, and says until when it counts", async () => {
    const sign = vi.fn(written);
    registerTestMutation(hrRefs.openMyDocument, sign);
    papers(
      paper("licence", {
        expiresDate: "2027-02-01",
        attachments: [
          { id: "front", fileName: "หน้า.pdf" },
          { id: "back", fileName: "หลัง.pdf" },
        ],
      }),
      paper("medical", {
        type: "MEDICAL",
        title: "ผลตรวจ",
        expiresDate: "2026-11-30",
      }),
    );
    await open();
    await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(3));
    const [front, back, medical] = screen.getAllByRole("link");
    expect(front).toHaveAttribute("href", "https://files.test/front");
    expect(front).toHaveAttribute("target", "_blank");
    expect(front).toHaveTextContent("Licence · หน้า.pdf");
    expect(front).toHaveTextContent("Valid until 1 Feb 2027");
    expect(back).toHaveTextContent("หลัง.pdf");
    // One file needs no file name.
    expect(medical).not.toHaveTextContent("หน้า.pdf");
    expect(medical).toHaveTextContent("Expired 30 Nov 2026");
    expect(sign).toHaveBeenCalledTimes(3);
    expect(sign).toHaveBeenCalledWith({
      documentId: "licence",
      attachmentId: "back",
    });
  });

  it("says when one file cannot be opened, and still opens the others", async () => {
    registerTestMutation(
      hrRefs.openMyDocument,
      async (args: { attachmentId: string }) => {
        if (args.attachmentId === "a-1") throw new Error("offline");
        return written(args);
      },
    );
    papers(paper("a", { title: "สัญญา" }), paper("b"));
    await open();
    await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(1));
    expect(screen.getByRole("link")).toHaveTextContent("ใบขับขี่รถยก");
    expect(screen.getByRole("status")).toHaveTextContent(
      "This file cannot be opened yet. Try reloading the page.",
    );
  });

  it("lists a paper without a file, and says when there are none", async () => {
    papers(paper("a", { attachments: [] }));
    await open();
    expect(screen.getByText("ใบขับขี่รถยก")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    papers();
    await open();
    expect(screen.getByText("No documents yet")).toBeInTheDocument();
  });
});
