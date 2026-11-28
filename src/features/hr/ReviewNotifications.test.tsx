import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-032: reviewer notifications name the employee, open the review of the
 * exact request or day, and say once someone already decided it.
 */
const state = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access", "hr.team.review"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    identityKey: "org:reviewer",
    sites: [],
  }),
  useHrCan: () => true,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/notifications",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { HrNotificationsScreen, notificationHref } from "./NotificationsScreen";

const envelope = (value: unknown) => ({ ok: true, value });
beforeEach(() => {
  window.history.replaceState({}, "", "/en/hr/notifications");
  state.query.mockReset();
  state.mutation.mockReset();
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
  ["en", "Leave request to review", "Already decided"],
  ["th", "มีคำขอลารอตรวจ", "ตัดสินแล้ว"],
] as const)(
  "shows the %s review event, the employee and a resolved marker",
  (locale, event, resolved) => {
    state.query.mockReturnValue(
      envelope({
        ok: true,
        items: [
          {
            _id: "notification-1",
            title: "Somchai · E1",
            createdAt: 1,
            unread: false,
            event: "LEAVE_SUBMITTED",
            resourceId: "leave-1",
            resolvedAt: 2,
          },
        ],
        nextCursor: null,
        unreadCount: 0,
        unreadCountComplete: true,
      }),
    );
    renderWithIntl(<HrNotificationsScreen />, { locale });
    expect(screen.getByRole("heading", { name: event })).toBeInTheDocument();
    expect(screen.getByText("Somchai · E1")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(resolved))).toBeInTheDocument();
  },
);
