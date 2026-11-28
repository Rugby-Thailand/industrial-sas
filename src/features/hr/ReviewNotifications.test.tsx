import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-032: reviewer notifications name the employee, open the review of the
 * exact request or day, and say once someone already decided it.
 */
const state = vi.hoisted(() => ({
  query: vi.fn(),
  permissions: ["hr.self.access", "hr.team.review"],
  linked: true,
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: state.permissions,
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    identityKey: "org:reviewer",
    sites: [],
    ...(state.linked
      ? { employee: { id: "self", code: "R1", displayName: "Reviewer" } }
      : {}),
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/notifications",
  Link: ({
    children,
    ...props
  }: { children: ReactNode; href: string } & Record<string, unknown>) => (
    <a {...props}>{children}</a>
  ),
}));
import { hrRefs } from "@/lib/convex/hrApi";
import { HrNotificationsScreen, notificationHref } from "./NotificationsScreen";

const envelope = (value: unknown) => ({ ok: true, value });
beforeEach(() => {
  window.history.replaceState({}, "", "/en/hr/notifications");
  state.query.mockReset();
  state.permissions = ["hr.self.access", "hr.team.review"];
  state.linked = true;
  sessionStorage.clear();
});
afterEach(cleanup);

it("reviewer notifications open the exact leave record or review day", () => {
  const base = { _id: "n", title: "Somchai · E1", createdAt: 1, unread: true };
  expect(
    notificationHref({
      ...base,
      event: "LEAVE_SUBMITTED",
      resourceId: "leave/1",
    }),
  ).toBe("/hr/leave/review/leave%2F1");
  expect(
    notificationHref({
      ...base,
      event: "CORRECTION_SUBMITTED",
      resourceId: "correction-1",
      subjectEmployeeId: "employee-1",
      businessDate: "2026-10-09",
    }),
  ).toBe("/hr/review?employee=employee-1&date=2026-10-09&focus=decision");
  // Without its day a correction notice offers no link rather than a guess.
  expect(
    notificationHref({
      ...base,
      event: "CORRECTION_SUBMITTED",
      resourceId: "correction-1",
    }),
  ).toBeUndefined();
});

it.each([
  [
    "en",
    "To review",
    "Leave request to review",
    "Already decided",
    "Mark read",
  ],
  ["th", "รอตรวจ", "มีคำขอลารอตรวจ", "ตัดสินแล้ว", "บันทึกว่าอ่านแล้ว"],
] as const)(
  "the %s reviewer view lists live notices with the employee, resolved marker and its own read command",
  async (locale, view, event, resolved, markLabel) => {
    const mark = vi.fn().mockResolvedValue({
      ok: true,
      requestId: "m",
      value: { written: true, documentId: "notice-2", replayed: false },
    });
    registerTestMutation(hrRefs.markReviewNotice, mark);
    state.query.mockImplementation((name: string) =>
      name === getFunctionName(hrRefs.reviewNotices)
        ? envelope({
            ok: true,
            items: [
              {
                _id: "notice-1",
                title: "Somchai · E1",
                createdAt: 1,
                unread: false,
                event: "LEAVE_SUBMITTED",
                resourceId: "leave-1",
                subjectEmployeeId: "employee-1",
                resolvedAt: 2,
              },
              {
                _id: "notice-2",
                title: "Malee · E2",
                createdAt: 3,
                unread: true,
                event: "CORRECTION_SUBMITTED",
                resourceId: "correction-1",
                subjectEmployeeId: "employee-2",
                businessDate: "2026-10-09",
              },
            ],
            nextCursor: null,
            unreadCount: 1,
            unreadCountComplete: true,
          })
        : envelope({
            ok: true,
            items: [],
            nextCursor: null,
            unreadCount: 0,
            unreadCountComplete: true,
          }),
    );
    renderWithIntl(<HrNotificationsScreen />, { locale });
    fireEvent.click(screen.getByRole("radio", { name: view }));
    expect(new URLSearchParams(window.location.search).get("view")).toBe(
      "review",
    );
    expect(
      screen.getByRole("heading", { name: `${event} Somchai · E1` }),
    ).toBeInTheDocument();
    expect(screen.getByText("Somchai · E1")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(resolved))).toBeInTheDocument();
    // Only the still-unread notice offers Mark read.
    const marks = screen.getAllByRole("button", {
      name: new RegExp(`^${markLabel}`),
    });
    expect(marks).toHaveLength(1);
    fireEvent.click(marks[0]!);
    await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
    expect(mark.mock.calls[0]![0]).toMatchObject({ noticeId: "notice-2" });
  },
);

it("an employee without review permission has no reviewer view and never reads reviewer notices", () => {
  state.permissions = ["hr.self.access"];
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [],
      nextCursor: null,
      unreadCount: 0,
      unreadCountComplete: true,
    }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  expect(screen.queryByRole("radio", { name: "To review" })).toBeNull();
  expect(
    state.query.mock.calls.some(
      ([name]) => name === getFunctionName(hrRefs.reviewNotices),
    ),
  ).toBe(false);
});

it("compact rows open by title, mark read separately, and offer All beside Unread", async () => {
  const mark = vi.fn().mockResolvedValue({
    ok: true,
    requestId: "m",
    value: { written: true, documentId: "n1", replayed: false },
  });
  registerTestMutation(hrRefs.markNotification, mark);
  state.permissions = ["hr.self.access"];
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [
        {
          _id: "n1",
          title: "Payslip ready",
          createdAt: 1,
          unread: true,
          event: "PAYSLIP_PUBLISHED",
          resourceId: "slip-1",
        },
        {
          _id: "n2",
          title: "Leave request updated",
          createdAt: 2,
          unread: false,
          event: "LEAVE_DECIDED",
          resourceId: "leave-1",
        },
      ],
      nextCursor: null,
      unreadCount: 1,
      unreadCountComplete: true,
    }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByRole("button", { name: "Unread" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const open = screen.getByRole("link", { name: "Payslip published" });
  expect(open).toHaveAttribute("href", "/hr/payslips/slip-1");
  // Only the unread row offers Mark read.
  const marks = screen.getAllByRole("button", { name: "Mark read" });
  expect(marks).toHaveLength(1);
  // Tab reaches the title link and then its own Mark read action.
  open.focus();
  expect(document.activeElement).toBe(open);
  marks[0]!.focus();
  expect(document.activeElement).toBe(marks[0]);
  fireEvent.click(marks[0]!);
  await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
  expect(mark.mock.calls[0]![0]).toMatchObject({ notificationId: "n1" });
  fireEvent.click(screen.getByRole("button", { name: "Unread" }));
  expect(new URLSearchParams(window.location.search).get("unread")).toBe("1");
});

it("says a filtered page holds nothing to show instead of claiming the list is empty", () => {
  state.query.mockImplementation((name: string) =>
    name === getFunctionName(hrRefs.reviewNotices)
      ? envelope({
          ok: true,
          items: [],
          hiddenOnPage: 20,
          nextCursor: "more",
          unreadCount: 0,
          unreadCountComplete: false,
        })
      : envelope({
          ok: true,
          items: [],
          nextCursor: null,
          unreadCount: 0,
          unreadCountComplete: true,
        }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("radio", { name: "To review" }));
  expect(
    screen.getByTestId("hr-notifications-page-hidden"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Nothing waiting for your review")).toBeNull();
  // The capped count stays "at least".
  expect(screen.getByText("0+ new requests to review")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
});

const reviewName = getFunctionName(hrRefs.reviewNotices);
const ownName = getFunctionName(hrRefs.notifications);
const notice = (id: string, title: string, unread = true) => ({
  _id: id,
  title,
  createdAt: 1,
  unread,
  event: "LEAVE_SUBMITTED",
  resourceId: `leave-${id}`,
  subjectEmployeeId: `employee-${id}`,
});
const reviewPage = (items: unknown[], nextCursor: string | null, hidden = 0) =>
  envelope({
    ok: true,
    items,
    nextCursor,
    hiddenOnPage: hidden,
    unreadCount: items.length,
    unreadCountComplete: true,
  });

it("an unlinked reviewer opens To review by default and Mine says calmly there is nothing of their own", () => {
  state.linked = false;
  state.query.mockImplementation((name: string) =>
    name === reviewName
      ? reviewPage([notice("1", "Somchai · E1")], null)
      : envelope({ ok: false, code: "HR_NOT_LINKED" }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  expect(screen.getByRole("radio", { name: "To review" })).toBeChecked();
  expect(
    screen.getByRole("link", { name: /Leave request to review/ }),
  ).toHaveAttribute("href", "/hr/leave/review/leave-1");
  expect(state.query.mock.calls.some(([name]) => name === ownName)).toBe(false);
  fireEvent.click(screen.getByRole("radio", { name: "My notifications" }));
  expect(new URLSearchParams(window.location.search).get("view")).toBe("mine");
  expect(screen.getByText("No personal notifications")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(
    state.query.mock.calls.some(
      ([name, args]) => name === ownName && args !== "skip",
    ),
  ).toBe(false);
  // Back to the default view leaves no view in the URL.
  fireEvent.click(screen.getByRole("radio", { name: "To review" }));
  expect(new URLSearchParams(window.location.search).has("view")).toBe(false);
});

it.each([
  ["en", "To review", "Leave request to review", "Mark read"],
  ["th", "รอตรวจ", "มีคำขอลารอตรวจ", "บันทึกว่าอ่านแล้ว"],
] as const)(
  "each %s reviewer notice link and Mark read names its employee",
  (locale, view, event, markLabel) => {
    state.query.mockImplementation((name: string) =>
      name === reviewName
        ? reviewPage(
            [notice("1", "Somchai · E1"), notice("2", "Malee · E2")],
            null,
          )
        : reviewPage([], null),
    );
    renderWithIntl(<HrNotificationsScreen />, { locale });
    fireEvent.click(screen.getByRole("radio", { name: view }));
    for (const employee of ["Somchai · E1", "Malee · E2"]) {
      expect(
        screen.getByRole("link", { name: `${event} ${employee}` }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: `${markLabel} ${event} ${employee}`,
        }),
      ).toBeInTheDocument();
    }
  },
);

it("a fully hidden last page says earlier pages may still hold notices and returns to page 1", async () => {
  state.query.mockImplementation((name: string, args: { cursor?: string }) =>
    name !== reviewName
      ? undefined
      : args.cursor === "page-2"
        ? reviewPage([], null, 20)
        : reviewPage([notice("1", "Somchai · E1")], "page-2"),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("radio", { name: "To review" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(
    await screen.findByTestId("hr-notifications-last-page-hidden"),
  ).toHaveTextContent("Earlier pages may still have notices.");
  expect(screen.queryByText("Nothing waiting for your review")).toBeNull();
  const first = screen.getByRole("button", { name: "First page" });
  first.focus();
  fireEvent.click(first);
  expect(
    await screen.findByRole("link", { name: /Somchai · E1/ }),
  ).toBeInTheDocument();
  expect(screen.queryByTestId("hr-notifications-last-page-hidden")).toBeNull();
  // Its button left with the notice; focus waits on the view switch.
  expect(document.activeElement).not.toBe(document.body);
  expect(screen.getByRole("button", { name: "Unread" })).toHaveFocus();
});

it("a reviewer's lost mark read checks the reviewer notice operation after a reload", async () => {
  registerTestMutation(hrRefs.markReviewNotice, () =>
    Promise.reject(new Error("connection lost")),
  );
  const reconcile = vi.fn().mockResolvedValue({
    ok: true,
    value: { resolved: true, status: "FENCED" },
  });
  registerTestMutation(hrRefs.reconcileRequest, reconcile);
  state.query.mockImplementation((name: string) =>
    name === getFunctionName(hrRefs.reviewNotices)
      ? envelope({
          ok: true,
          items: [
            {
              _id: "notice-1",
              title: "Somchai · E1",
              createdAt: 1,
              unread: true,
              event: "LEAVE_SUBMITTED",
              resourceId: "leave-1",
            },
          ],
          hiddenOnPage: 0,
          nextCursor: null,
          unreadCount: 1,
          unreadCountComplete: true,
        })
      : envelope({
          ok: true,
          items: [],
          nextCursor: null,
          unreadCount: 0,
          unreadCountComplete: true,
        }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("radio", { name: "To review" }));
  fireEvent.click(screen.getByRole("button", { name: /Mark read/ }));
  await screen.findByRole("button", { name: "Try again safely" });
  cleanup();
  // A reload keeps only the stored request: no pinned command to retry.
  vi.resetModules();
  const fresh = await import("./NotificationsScreen");
  renderWithIntl(<fresh.HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("radio", { name: "To review" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Check previous write" }),
  );
  await waitFor(() => expect(reconcile).toHaveBeenCalledTimes(1));
  expect(reconcile.mock.calls[0]![0]).toMatchObject({
    operation: "hr.reviewNotices.markOne",
  });
});
