import { cleanup, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-134: a reviewer's Today leads with what waits for them; an employee
 * without review permission sees no strip and never reads reviewer counts.
 */
const state = vi.hoisted(() => ({
  query: vi.fn(),
  permissions: ["hr.self.access", "hr.team.review"],
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: state.permissions,
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-10-12",
    identityKey: "org:reviewer",
    sites: [],
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/hr/today",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { hrRefs } from "@/lib/convex/hrApi";
import { HrTodayScreen } from "./TodayScreen";

const envelope = (value: unknown) => ({ ok: true, requestId: "q", value });
const summaryName = getFunctionName(hrRefs.reviewSummary);
const todayName = getFunctionName(hrRefs.today);
let summary: Record<string, unknown> = {};
beforeEach(() => {
  state.permissions = ["hr.self.access", "hr.team.review"];
  summary = { ok: true, leave: 2, corrections: 1, complete: true };
  state.query.mockReset();
  state.query.mockImplementation((name: string) =>
    name === summaryName
      ? envelope(summary)
      : name === todayName
        ? envelope({ state: "NOT_LINKED" })
        : undefined,
  );
  window.history.replaceState({}, "", "/en/hr/today");
});
afterEach(cleanup);

it.each([
  ["en", "Waiting for your review", "2 leave requests", "1 time correction"],
  ["th", "รอคุณตรวจ", "คำขอลา 2 รายการ", "คำขอแก้เวลา 1 รายการ"],
] as const)(
  "a reviewer's %s Today opens each waiting queue",
  (locale, label, leave, corrections) => {
    renderWithIntl(<HrTodayScreen />, { locale });
    const strip = screen.getByRole("navigation", { name: label });
    expect(within(strip).getByRole("link", { name: leave })).toHaveAttribute(
      "href",
      "/hr/leave/review",
    );
    expect(
      within(strip).getByRole("link", { name: corrections }),
    ).toHaveAttribute("href", "/hr/review");
    // The reviewer's own (unlinked) day still renders below.
    expect(screen.getByTestId("hr-not-linked")).toBeInTheDocument();
  },
);

it("says nothing waits, and marks bounded counts as at least", () => {
  summary = { ok: true, leave: 0, corrections: 0, complete: true };
  const view = renderWithIntl(<HrTodayScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.getByTestId("hr-today-review-strip")).toHaveTextContent(
    "Nothing waiting",
  );
  summary = { ok: true, leave: 99, corrections: 0, complete: false };
  view.rerender(<HrTodayScreen />);
  expect(
    screen.getByRole("link", { name: "99+ leave requests" }),
  ).toBeInTheDocument();
});

it("an employee without review permission sees no strip and never reads reviewer counts", () => {
  state.permissions = ["hr.self.access"];
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  expect(screen.queryByTestId("hr-today-review-strip")).toBeNull();
  expect(state.query.mock.calls.some(([name]) => name === summaryName)).toBe(
    false,
  );
});
