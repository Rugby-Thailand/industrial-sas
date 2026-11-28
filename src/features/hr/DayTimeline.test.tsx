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
      lines.find((line) =>
        line.includes(
          status === "PENDING"
            ? "Clock-out to be added"
            : "No clock-out recorded",
        ),
      ),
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

it.each(["LEAVE", "HOLIDAY", "ABSENT", "WORKED"] as const)(
  "does not call an approved %s day a missing punch exception",
  (disposition) => {
    renderWithIntl(
      <DayTimeline
        detail={day({
          disposition,
          status: "READY",
          issue: undefined,
          ...(disposition === "WORKED"
            ? {
                effectiveStartAt: at("2026-10-08", "08:30"),
                effectiveEndAt: at("2026-10-08", "17:30"),
              }
            : {}),
        })}
        timezone={ZONE}
      />,
      { locale: "en" },
    );
    expect(rows()).toHaveLength(2);
    expect(rows().join(" ")).not.toContain("No clock");
  },
);

it("does not call an active shift with one punch a missing clock-out", () => {
  renderWithIntl(
    <DayTimeline
      detail={day({
        status: "IN_PROGRESS",
        issue: undefined,
        originalStartAt: at("2026-10-08", "08:40"),
      })}
      timezone={ZONE}
    />,
    { locale: "en" },
  );
  expect(rows()).toHaveLength(3);
  expect(rows().join(" ")).not.toContain("No clock");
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

const proposal = (
  status: "PENDING" | "RETURNED",
  id = "c1",
  start = "09:00",
  end = "18:00",
) => ({
  id,
  version: 1,
  status,
  stale: false,
  proposedStartAt: at("2026-10-08", start),
  proposedEndAt: at("2026-10-08", end),
  reason: "Worked the stock count",
  submittedAt: at("2026-10-09", "08:00"),
  history: [],
});

it("anchors a proposal on a day off at its requested times, linked to the request", () => {
  const onRequest = vi.fn();
  renderWithIntl(
    <DayTimeline
      detail={day({
        plan: { kind: "NONWORKING", reason: "WEEKLY_OFF", breakMinutes: 0 },
        status: "READY",
        issue: undefined,
        corrections: [proposal("RETURNED")],
      })}
      timezone={ZONE}
      onRequest={onRequest}
    />,
    { locale: "en" },
  );
  const lines = rows();
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("Clock-in to be added");
  expect(lines[0]).toContain("Returned");
  expect(lines[1]).toContain("Clock-out to be added");
  for (const link of screen.getAllByRole("link"))
    expect(link).toHaveAttribute("href", "/hr/requests/c1");
  // A returned request can be redone from beside the first requested time.
  expect(lines[0]).toContain("Request a correction");
});

it("keeps a recorded time the event list lacks, with the proposal beside it", () => {
  renderWithIntl(
    <DayTimeline
      detail={day({
        issue: "PENDING_CORRECTION",
        originalStartAt: at("2026-10-08", "08:40"),
        pendingCorrectionId: "c1",
        corrections: [proposal("PENDING", "c1", "08:30", "17:30")],
      })}
      timezone={ZONE}
    />,
    { locale: "en" },
  );
  const lines = rows();
  expect(lines.some((line) => line.includes("No clock-in recorded"))).toBe(
    false,
  );
  expect(lines.find((line) => line.includes("Clock-in"))).toContain("Pending");
  expect(
    lines.find((line) => line.includes("Clock-out to be added")),
  ).toContain("Pending");
});

it("keeps a locked day's chronology and its linked pending request, without an action", () => {
  renderWithIntl(
    <DayTimeline
      detail={day({
        locked: true,
        issue: "PENDING_CORRECTION",
        originalStartAt: at("2026-10-08", "08:40"),
        events: [
          {
            kind: "CLOCK_IN",
            occurredAt: at("2026-10-08", "08:40"),
            source: "SELF",
            actorName: "Somchai",
          },
        ],
        pendingCorrectionId: "c2",
        // The day links to c2; an older returned one is history.
        corrections: [
          proposal("PENDING", "c2", "08:30", "17:30"),
          proposal("RETURNED", "c1", "08:00", "17:00"),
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
  expect(lines[3]).toContain("ลงเวลาออกที่ขอเพิ่ม");
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(2);
  for (const link of links)
    expect(link).toHaveAttribute("href", "/hr/requests/c2");
  expect(screen.queryByRole("button")).toBeNull();
});
