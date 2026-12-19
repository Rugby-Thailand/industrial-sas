import { screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import type * as HrQuery from "@/hooks/useHrQuery";
import { DashboardAttendanceStatus } from "./DashboardAttendanceStatus";

const mock = vi.hoisted(() => ({
  organization: "org-a",
  clockRefresh: 0,
  refreshAt: undefined as number | undefined,
  permission: true,
  query: vi.fn(),
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    orgId: mock.organization,
    userId: "user-a",
  }),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery_experimental: mock.query,
}));

vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    timezoneSupported: true,
    permissions: mock.permission ? ["hr.self.access"] : [],
    employee: { id: "employee-a" },
  }),
}));

vi.mock("@/hooks/useHrQuery", async (original) => ({
  ...(await original<typeof HrQuery>()),
  useHrClockRefresh: (_enabled: boolean, refreshAt?: number) => {
    mock.refreshAt = refreshAt;
    return mock.clockRefresh;
  },
}));

vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

beforeEach(() => {
  mock.organization = "org-a";
  mock.clockRefresh = 0;
  mock.permission = true;
  mock.query.mockReset().mockImplementation(({ args }) =>
    args === "skip"
      ? { status: "pending" }
      : {
          status: "success",
          data: {
            ok: true,
            value: {
              kind: "CLOCKED_IN",
              occurredAt: Date.UTC(2026, 11, 1, 1, 2),
              timezone: "Asia/Bangkok",
              employeeId: "employee-a",
              clerkScope: { clerkOrgId: "org-a", clerkUserId: "user-a" },
              refreshAt: Date.UTC(2026, 11, 1, 14, 30),
            },
          },
        },
  );
});

it("links the localized shift status to the existing attendance hub", () => {
  renderWithIntl(<DashboardAttendanceStatus />, { locale: "th" });
  expect(screen.getByRole("link", { name: "เข้างาน 08:02" })).toHaveAttribute(
    "href",
    "/hr/today",
  );
});

it("hides a prior organization's shift status immediately", () => {
  const view = renderWithIntl(<DashboardAttendanceStatus />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.getByRole("link", { name: "Clocked in 08:02" })).toBeVisible();
  mock.organization = "org-b";
  view.rerender(<DashboardAttendanceStatus />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(mock.query).toHaveBeenCalledWith(
    expect.objectContaining({
      args: expect.objectContaining({
        expectedClerkScope: { clerkOrgId: "org-b", clerkUserId: "user-a" },
      }),
    }),
  );
});

it("skips the shift read without self-service permission and tolerates a failed read", () => {
  mock.permission = false;
  const view = renderWithIntl(<DashboardAttendanceStatus />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(mock.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ args: "skip" }),
  );
  expect(screen.queryByRole("link")).toBeNull();
  mock.permission = true;
  mock.query.mockReturnValue({
    status: "error",
    error: new Error("read failed"),
  });
  view.rerender(<DashboardAttendanceStatus />);
  expect(screen.queryByRole("link")).toBeNull();
});

it("keeps the same focused status link while the next clock read is pending", () => {
  const original = mock.query.getMockImplementation()!;
  mock.query.mockImplementation((input) =>
    input.args !== "skip" && input.args.clockRefresh === 1
      ? { status: "pending" }
      : original(input),
  );
  const view = renderWithIntl(<DashboardAttendanceStatus />, {
    locale: "en",
    preserveProviders: true,
  });
  const link = screen.getByRole("link", { name: "Clocked in 08:02" });
  link.focus();
  mock.clockRefresh = 1;
  view.rerender(<DashboardAttendanceStatus />);
  expect(screen.getByRole("link", { name: "Clocked in 08:02" })).toBe(link);
  expect(link).toHaveFocus();
});

it("waits for the server's refreshAt instead of a minute tick, and shows nothing for NONE", () => {
  const view = renderWithIntl(<DashboardAttendanceStatus />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(mock.refreshAt).toBe(Date.UTC(2026, 11, 1, 14, 30));
  mock.query.mockImplementation(({ args }) =>
    args === "skip"
      ? { status: "pending" }
      : {
          status: "success",
          data: {
            ok: true,
            value: { kind: "NONE", refreshAt: Date.UTC(2026, 11, 1, 17) },
          },
        },
  );
  view.rerender(<DashboardAttendanceStatus />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(mock.refreshAt).toBe(Date.UTC(2026, 11, 1, 17));
});
