import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ReactNode } from "react";

import { renderWithIntl } from "@tests/fixtures/intl-render";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
import { DayTimeline, type DayDetail } from "./DayDetailView";

/**
 * UX-110: one day timeline orders planned times, recorded punches and
 * missing punches, shows the latest request's time and status beside the
 * event it changes, and offers the request action only on an eligible day.
 */
const ZONE = "Asia/Bangkok";
const at = (date: string, hhmm: string) =>
  Date.parse(`${date}T${hhmm}:00+07:00`);
const plan = (date: string, start: string, end: string, endDate = date) => ({
  kind: "SCHEDULED" as const,
  startAt: at(date, start),
  endAt: at(endDate, end),
  startTime: start,
  endTime: end,
  endsNextDay: endDate !== date,
  breakMinutes: 60,
});
function day(overrides: Record<string, unknown>): DayDetail {
  return {
    employeeId: "e1",
    businessDate: "2026-10-08",
    revision: 1,
    plan: plan("2026-10-08", "08:30", "17:30"),
    status: "EXCEPTION",
    issue: "MISSING_RECORD",
    disposition: null,
    workedMinutes: 0,
    outsideShiftMinutes: 0,
    locked: false,
    events: [],
    corrections: [],
    ...overrides,
  } as unknown as DayDetail;
}
const rows = () =>
  within(screen.getByTestId("hr-day-timeline"))
    .getAllByRole("listitem")
    .map((row) => row.textContent ?? "");
afterEach(cleanup);

it("orders a missing day and offers one request action beside the first missing punch", () => {
  const onRequest = vi.fn();
  renderWithIntl(
    <DayTimeline detail={day({})} timezone={ZONE} onRequest={onRequest} />,
    { locale: "en" },
  );
  const lines = rows();
  expect(lines.map((line) => line.replace(/^.*?(Planned|No )/, "$1"))).toEqual([
    expect.stringContaining("Planned start"),
    expect.stringContaining("No clock-in recorded"),
    expect.stringContaining("Planned end"),
    expect.stringContaining("No clock-out recorded"),
  ]);
  const action = screen.getByRole("button", { name: "Request a correction" });
  expect(lines[1]).toContain("Request a correction");
  fireEvent.click(action);
  expect(onRequest).toHaveBeenCalledOnce();
});

it.each([
  ["PENDING", "Pending"],
  ["RETURNED", "Returned"],
] as const)(
  "shows a %s request's times beside the punches they change",
  (status, label) => {
    renderWithIntl(
      <DayTimeline
        detail={day({
          issue: status === "PENDING" ? "PENDING_CORRECTION" : "MISSING_END",
          originalStartAt: at("2026-10-08", "08:40"),
          events: [
            {
              kind: "CLOCK_IN",
              occurredAt: at("2026-10-08", "08:40"),
              source: "SELF",
              actorName: "Somchai",
            },
          ],
          corrections: [
            {
              id: "c1",
              version: 1,
              status,
              stale: false,
              proposedStartAt: at("2026-10-08", "08:30"),
              proposedEndAt: at("2026-10-08", "17:30"),
              reason: "Forgot clock-out",
              submittedAt: at("2026-10-08", "18:00"),
              history: [],
            },
          ],
        })}
        timezone={ZONE}
        onRequest={status === "RETURNED" ? () => {} : undefined}
      />,
      { locale: "en" },
    );
    const requests = screen.getAllByTestId("hr-day-timeline-request");
    expect(requests).toHaveLength(2);
    expect(requests[0]).toHaveTextContent(label);
    const lines = rows();
    expect(lines.find((line) => line.includes("Clock-in"))).toContain(label);
    expect(
      lines.find((line) => line.includes("No clock-out recorded")),
    ).toContain(label);
    // A pending request needs no second one; a returned one can be redone.
    expect(
      screen.queryByRole("button", { name: "Request a correction" }) !== null,
    ).toBe(status === "RETURNED");
  },
);

it("lists only the plan for an upcoming or locked day, without a request action", () => {
  renderWithIntl(
    <DayTimeline
      detail={day({ status: "UPCOMING", issue: undefined, locked: true })}
      timezone={ZONE}
    />,
    { locale: "en" },
  );
  expect(rows()).toHaveLength(2);
  expect(rows().join(" ")).not.toContain("No clock");
  expect(
    screen.queryByRole("button", { name: "Request a correction" }),
  ).toBeNull();
});

it("orders an overnight shift across midnight by the actual instants", () => {
  renderWithIntl(
    <DayTimeline
      detail={day({
        plan: plan("2026-10-08", "22:00", "06:00", "2026-10-09"),
        status: "READY",
        issue: undefined,
        originalStartAt: at("2026-10-08", "22:05"),
        originalEndAt: at("2026-10-09", "06:02"),
        events: [
          {
            kind: "CLOCK_OUT",
            occurredAt: at("2026-10-09", "06:02"),
            source: "SELF",
            actorName: "Somchai",
          },
          {
            kind: "CLOCK_IN",
            occurredAt: at("2026-10-08", "22:05"),
            source: "SELF",
            actorName: "Somchai",
          },
        ],
      })}
      timezone={ZONE}
    />,
    { locale: "th" },
  );
  const lines = rows();
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain("เริ่มงานตามแผน");
  expect(lines[1]).toContain("ลงเวลาเข้า");
  expect(lines[2]).toContain("เลิกงานตามแผน");
  expect(lines[3]).toContain("ลงเวลาออก");
});
