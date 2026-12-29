import {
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

const state = vi.hoisted(() => ({
  query: vi.fn(),
  permissions: ["hr.self.access"],
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.query(name(ref), args),
    useMutation: getTestMutation,
  };
});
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
    permissions: state.permissions,
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-26",
  }),
}));

import { HrOneRequestScreen } from "./OneRequest";

const at = (day: number, hour = 9) =>
  Date.parse(`2026-12-${day}T${String(hour).padStart(2, "0")}:00+07:00`);
const leave = (more: object = {}) => ({
  source: "LEAVE",
  id: "leave-1",
  kind: "LEAVE",
  status: "PENDING",
  from: "2026-12-29",
  to: "2026-12-30",
  leaveType: "ANNUAL",
  days: 2,
  reason: "Trip home",
  submittedAt: at(20),
  version: 3,
  waitingFor: { hr: false, names: ["Somchai Kit"] },
  ...more,
});
const story = (item: object, more: object = {}) => ({
  ok: true,
  employeeId: "me",
  today: "2026-12-26",
  timezone: "Asia/Bangkok",
  item,
  attachments: [],
  history: [{ action: "SUBMITTED", at: at(20), name: "Mali Suk" }],
  leave: { dates: ["2026-12-29", "2026-12-30"], paidDays: 2 },
  day: null,
  earlier: [],
  changedSince: false,
  ...more,
});
const show = (value: unknown, locale: "en" | "th" = "en") => {
  state.query.mockReturnValue({ ok: true, value });
  return renderWithIntl(<HrOneRequestScreen requestId="leave-1" />, {
    hrWorkflow: "requests",
    locale,
  });
};
/** As a person reads it. */
const text = () => (document.body.textContent ?? "").replaceAll("\u00a0", " ");

beforeEach(() => {
  state.query.mockReset();
  state.permissions = ["hr.self.access"];
  sessionStorage.clear();
});
afterEach(() => cleanup());

describe("one leave request of my own", () => {
  it("says what, where it is, and everything that happened, in words", () => {
    show(
      story(leave({ status: "APPROVED", days: 1, waitingFor: undefined }), {
        leave: { dates: ["2026-12-29"], paidDays: 0 },
        attachments: [{ id: "file-1", fileName: "note.pdf" }],
        history: [
          { action: "SUBMITTED", at: at(20), name: "Mali Suk" },
          { action: "APPROVED", at: at(21), name: "Somchai Kit" },
          { action: "CANCELLATION_REQUESTED", at: at(22), name: "Mali Suk" },
          { action: "APPROVED", at: at(23), name: "Somchai Kit" },
          {
            action: "HR_ADJUSTMENT",
            at: at(24),
            name: null,
            reason: "Came in; restored dates 2026-12-30",
          },
          { action: "SOMETHING_NEW", at: at(25), name: "Mali Suk" },
        ],
        earlier: [
          {
            sentAt: at(19),
            type: "SICK",
            from: "2026-12-28",
            to: "2026-12-28",
            days: 1,
            reason: "Fever",
          },
        ],
      }),
    );
    expect(state.query).toHaveBeenCalledWith("hr/myRequests:one", {
      id: "leave-1",
    });
    expect(
      screen.getByRole("heading", { name: /^Annual leave 29.Dec – 30.Dec$/ }),
    ).toBeVisible();
    expect(screen.getByText("1 day · 0 paid days")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open note.pdf" })).toBeVisible();
    expect(
      screen.getAllByRole("listitem").map((row) => row.textContent),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Mali Suk sent it/),
        expect.stringMatching(/^Somchai Kit approved it/),
        // It stayed, although its sender asked to cancel it.
        expect.stringMatching(/^Somchai Kit did not let it be cancelled/),
        expect.stringMatching(
          /^Somebody gave leave days back.*Came in\s+30.Dec$/s,
        ),
        expect.stringMatching(/^Mali Suk changed it/),
      ]),
    );
    expect(text()).toContain("Sick leave 28 Dec · 1 day");
    // Codes and stored dates are for machines.
    expect(text()).not.toMatch(/\d{4}-\d{2}-\d{2}|ANNUAL|SICK|HR_/);
  });

  it("asks before it is taken back, and sends that once", async () => {
    const cancel = registerTestMutation(
      hrRefs.cancelLeave,
      vi.fn(() => Promise.resolve({ ok: true, value: { written: true } })),
    );
    show(story(leave()));
    expect(screen.getByText(/^With Somchai/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Cancel this request?" }),
      ).getByRole("button", { name: "Cancel request" }),
    );
    await waitFor(() =>
      expect(cancel).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          leaveRequestId: "leave-1",
          expectedVersion: 3,
        }),
      ),
    );
  });

  it("leads to the form when it was sent back", () => {
    show(
      story(leave({ status: "RETURNED", note: "Which day?" }), {
        history: [
          { action: "SUBMITTED", at: at(20), name: "Mali Suk" },
          {
            action: "RETURNED",
            at: at(21),
            name: "Somchai Kit",
            reason: "Which day?",
          },
        ],
      }),
    );
    expect(screen.getByText("Which day?")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Correct and send again" }),
    ).toHaveAttribute("href", "/hr/requests?edit=leave-1");
  });

  it("says who can change leave that has started", () => {
    show(story(leave({ status: "APPROVED", from: "2026-12-26" })), "th");
    expect(
      screen.getByText("เริ่มลาแล้ว ถ้าต้องแก้วันลา ให้บอกฝ่ายบุคคล"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /ยกเลิก/ })).toBeNull();
  });
});

it("draws a time fix and leads to its day", () => {
  show(
    story(
      {
        source: "CORRECTION",
        id: "fix-1",
        kind: "TIME_FIX",
        status: "PENDING",
        from: "2026-12-24",
        to: "2026-12-24",
        startAt: at(24, 8),
        endAt: at(24, 17),
        reason: "Forgot",
        submittedAt: at(25),
        version: 1,
      },
      {
        leave: null,
        day: {
          clocked: { startAt: at(24, 8), endAt: null },
          planned: { startAt: at(24, 8), endAt: at(24, 17) },
        },
        changedSince: true,
        history: [
          {
            action: "SUBMITTED",
            at: at(25),
            name: "Mali Suk",
            reason: "Forgot",
          },
        ],
      },
    ),
  );
  // Said once, however often it is stored.
  expect(screen.getAllByText("Forgot")).toHaveLength(1);
  expect(
    screen.getByRole("img", { name: "Asked for 08:00–17:00" }),
  ).toBeVisible();
  expect(
    screen.getByText("The times of that day changed after this was sent."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "See that day" })).toHaveAttribute(
    "href",
    "/hr/time?day=2026-12-24",
  );
  // A time fix that waits can be taken back too.
  expect(screen.getByRole("button", { name: "Cancel request" })).toBeVisible();
});

it.each([
  [
    "OVERTIME",
    {
      date: "2026-12-28",
      intervals: [{ startTime: "17:00", endTime: "19:00", endsNextDay: false }],
    },
    "17:00–19:00",
  ],
  ["OFFSITE", { place: "OFFSITE", location: "Rayong port" }, /^Rayong port$/],
  [
    "OFFSITE",
    {
      place: "HOME",
      hours: { startTime: "09:00", endTime: "12:00", endsNextDay: false },
    },
    "From home · 09:00–12:00",
  ],
  [
    "HOLIDAY_CHANGE",
    { holidayDate: "2026-12-31", substituteDate: "2027-01-04" },
    /^31.Dec → 4.Jan.2027$/,
  ],
  ["SHIFT_CHANGE", {}, "Night"],
  ["SHIFT_SWAP", {}, "Napat Boon"],
  [
    "EXPENSE",
    { totalSatang: 125_050, settlement: "PAYROLL", payMonth: "2027-01" },
    "฿1,250.50 · With Jan pay",
  ],
  [
    "EXPENSE",
    { totalSatang: 90_000, settlement: "SEPARATE" },
    "฿900 · Separately",
  ],
  [
    "ADVANCE",
    { amountSatang: 300_000, installments: 3, firstPayMonth: "2027-01" },
    "฿3,000 · ฿1,000 × 3 months · Starting Jan",
  ],
  [
    "ADVANCE",
    { amountSatang: 300_000, installments: 1, firstPayMonth: "2027-01" },
    "฿3,000 taken once · Jan",
  ],
])("says what else a request asks for: %s", (kind, details, words) => {
  show(
    story(
      {
        source: "REQUEST",
        id: "request-1",
        kind,
        number: "R-1",
        status: "PENDING",
        from: "2026-12-28",
        to: "2026-12-28",
        details: { kind, ...details },
        ...(kind === "SHIFT_CHANGE" ? { shiftName: "Night" } : {}),
        ...(kind === "SHIFT_SWAP" ? { colleagueName: "Napat Boon" } : {}),
        reason: "Because",
        submittedAt: at(20),
        version: 1,
      },
      { leave: null, history: [] },
    ),
  );
  expect(screen.getByText(words)).toBeVisible();
  // Nothing happened to it yet, so nothing says that something did.
  expect(screen.queryByRole("heading", { name: "What happened" })).toBeNull();
});

it("says that a request is not there, and reads nothing without access", () => {
  show({ ok: false, code: "NOT_FOUND" });
  expect(screen.getByTestId("hr-error")).toBeVisible();
  cleanup();
  state.query.mockClear();
  state.permissions = [];
  show(story(leave()));
  expect(screen.getByTestId("hr-denied")).toBeVisible();
  expect(state.query).not.toHaveBeenCalled();
});
