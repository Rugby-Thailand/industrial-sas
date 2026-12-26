import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  at,
  leave,
  NOW,
  openLeaveReview,
  pass,
  startApprovals,
  type ApprovalsServer,
} from "@tests/fixtures/hr-approvals";

import { HOLD_MS } from "./useRowDecision";

let server: ApprovalsServer;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  server = startApprovals();
});
afterEach(() => vi.useRealTimers());

const DAYS = ["2026-12-28", "2026-12-29", "2026-12-30"];
const story = (status: string, more: object = {}) => ({
  item: {
    source: "LEAVE",
    id: "l1",
    kind: "LEAVE",
    status,
    from: DAYS[0],
    to: DAYS[2],
    leaveType: "ANNUAL",
    days: 3,
    reason: "Family trip",
    submittedAt: NOW,
    version: 2,
  },
  attachments: [],
  leave: { dates: DAYS, paidDays: 3 },
  day: null,
  history: [
    { action: "SUBMITTED", at: at("2026-12-22", "09:00"), name: "Mali Suk" },
  ],
  earlier: [],
  ...more,
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const LEAVE = "Annual leave 28 – 30 Dec, Mali Suk";

it("opens the row that waits, decides it here and says what became of it", async () => {
  server.items = [leave("l1", "Mali Suk")];
  server.leaves.set("l1", story("PENDING"));
  openLeaveReview("l1");
  // The exact facts are there without a tap.
  expect(screen.getByText("“Family trip”")).toBeVisible();
  expect(screen.getByText("Mali Suk sent it")).toBeVisible();
  fireEvent.click(button(`Approve: ${LEAVE}`));
  server.leaves.set(
    "l1",
    story("APPROVED", {
      history: [
        { action: "APPROVED", at: at("2026-12-23", "10:00"), name: "Boon Sak" },
      ],
    }),
  );
  await pass(HOLD_MS);
  expect(server.sent()).toEqual([
    [
      "leave",
      { leaveRequestId: "l1", expectedVersion: 1, decision: "APPROVE" },
    ],
  ]);
  expect(
    screen.getByRole("heading", { name: /^Annual leave 28.Dec/ }),
  ).toBeVisible();
  expect(screen.getByText("Approved")).toBeVisible();
  expect(screen.getByText("Boon Sak approved it")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
});

it("says beforehand why leave no longer fits", () => {
  server.items = [leave("l1", "Mali Suk", { type: "SICK", canDecline: true })];
  server.leaves.set(
    "l1",
    story("PENDING", { conflict: "LEAVE_ATTENDANCE_CONFLICT" }),
  );
  openLeaveReview("l1");
  expect(screen.getByTestId("hr-error")).toBeVisible();
  expect(button(/^Send back: Sick leave/)).toBeEnabled();
});

it("lets HR give back only the days they choose, with a reason", async () => {
  server.leaves.set("l1", story("APPROVED", { canGiveBack: true }));
  openLeaveReview("l1");
  fireEvent.click(button("Give days back"));
  const save = () => button(/^Give back \d days?$/);
  expect(save()).toBeDisabled();
  expect(save()).toHaveAccessibleDescription("Choose the days first");
  fireEvent.click(
    within(screen.getByRole("group", { name: "Which days?" })).getByRole(
      "checkbox",
      { name: /30 Dec/ },
    ),
  );
  expect(save()).toHaveAccessibleDescription("Give a reason first");
  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
    target: { value: "Came in to work" },
  });
  fireEvent.click(save());
  await pass(0);
  expect(server.sent()).toEqual([
    [
      "giveBack",
      {
        leaveRequestId: "l1",
        expectedVersion: 2,
        restoreDates: ["2026-12-30"],
        reason: "Came in to work",
      },
    ],
  ]);
  expect(button("Give days back")).toHaveFocus();
});

it("shows no codes, stored dates or IDs, and says when it is not theirs", () => {
  server.leaves.set("l1", story("REJECTED"));
  openLeaveReview("l1", "th");
  expect(document.body.textContent).not.toMatch(
    /ANNUAL|REJECTED|SUBMITTED|\d{4}-\d{2}-\d{2}|\bl1\b/,
  );
  expect(screen.queryByRole("button", { name: "คืนวันลา" })).toBeNull();
  openLeaveReview("somebody-elses");
  expect(screen.getByTestId("hr-error")).toBeVisible();
});
