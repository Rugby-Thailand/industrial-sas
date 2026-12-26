import { cleanup, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
const queries = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  read: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    queries.read(name, args);
    return queries.values.get(name);
  },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
import { HrHomeUpdates } from "./HrHomeUpdates";
const outcome = (value: unknown) => ({ ok: true, value });
beforeEach(() => {
  queries.values.clear();
  queries.read.mockClear();
});
afterEach(cleanup);
it("shows only owned update metadata and annual balance, without reading payslip amounts or writing receipts", () => {
  queries.values.set(
    "hr/leave:homeBalance",
    outcome({
      ok: true,
      gate: null,
      annualAvailable: 4,
    }),
  );
  queries.values.set(
    "hr/announcements:self",
    outcome({
      ok: true,
      gate: null,
      items: [{ announcement: { _id: "notice-1", title: "Safety update" } }],
    }),
  );
  queries.values.set(
    "hr/payslips:list",
    outcome({
      ok: true,
      items: [{ from: "2026-10-01", to: "2026-10-31", superseded: false }],
    }),
  );
  queries.values.set(
    "hr/notifications:list",
    outcome({ ok: true, unreadCount: 500, unreadCountComplete: false }),
  );
  renderWithIntl(<HrHomeUpdates />, { locale: "en" });
  expect(screen.getByText("4 annual leave days available")).toBeVisible();
  expect(screen.getByRole("link", { name: "Safety update" })).toHaveAttribute(
    "href",
    "/hr/announcements/notice-1",
  );
  expect(screen.getByText(/500\s*\+ unread notifications/)).toBeVisible();
  expect(screen.getByText(/Statement period:/)).toBeVisible();
  expect(queries.read.mock.calls.map(([name]) => name)).toEqual([
    "hr/leave:homeBalance",
    "hr/announcements:self",
    "hr/payrollSlips:self",
    "hr/payslips:list",
    "hr/notifications:list",
  ]);
  expect(queries.read).toHaveBeenCalledWith("hr/announcements:self", {
    pinnedOnly: true,
    limit: 3,
  });
});
it("names the newest payslip of both kinds, also without a payslip policy", () => {
  queries.values.set(
    "hr/payrollSlips:self",
    outcome({
      ok: true,
      items: [
        {
          id: "row-1",
          payMonth: "2026-12",
          from: "2026-11-26",
          to: "2026-12-25",
          payDate: "2026-12-30",
          paid: true,
        },
      ],
      nextCursor: null,
    }),
  );
  queries.values.set(
    "hr/payslips:list",
    outcome({
      ok: true,
      items: [
        {
          id: "file-1",
          from: "2026-11-01",
          to: "2026-11-30",
          paymentDate: "2026-11-30",
          version: 1,
          superseded: false,
        },
      ],
    }),
  );
  renderWithIntl(<HrHomeUpdates />, { locale: "en" });
  expect(screen.getByText(/Statement period: 26 Nov/)).toBeVisible();
  cleanup();
  queries.values.set(
    "hr/payslips:list",
    outcome({ ok: false, code: "POLICY_NOT_ACTIVE" }),
  );
  renderWithIntl(<HrHomeUpdates />, { locale: "en" });
  expect(screen.getByText(/Statement period: 26 Nov/)).toBeVisible();
});
it("keeps history and working links available when policies are inactive and never invents a zero balance or unread count", () => {
  queries.values.set(
    "hr/leave:homeBalance",
    outcome({ ok: true, gate: "POLICY_NOT_ACTIVE", annualAvailable: null }),
  );
  queries.values.set(
    "hr/announcements:self",
    outcome({
      ok: true,
      gate: "POLICY_NOT_ACTIVE",
      items: [
        { announcement: { _id: "notice-1", title: "Published earlier" } },
      ],
    }),
  );
  queries.values.set(
    "hr/payslips:list",
    outcome({ ok: false, code: "POLICY_NOT_ACTIVE" }),
  );
  renderWithIntl(<HrHomeUpdates />, { locale: "en" });
  expect(
    screen.getAllByText(/HR must activate the company policy/),
  ).toHaveLength(3);
  expect(screen.getByRole("link", { name: "Published earlier" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "View Leave balance" }),
  ).toHaveAttribute("href", "/hr/leave");
  expect(
    screen.getByRole("link", { name: "View Latest payslip" }),
  ).toHaveAttribute("href", "/hr/payslips");
  expect(
    screen.queryByText("0 annual leave days available"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("0 unread notifications")).not.toBeInTheDocument();
});

it.each([
  [
    { ok: true, gate: null, annualAvailable: 0 },
    "0 annual leave days available",
  ],
  [
    { ok: true, gate: null, annualAvailable: null },
    /HR must prepare your leave balance/,
  ],
  [
    { ok: true, gate: "OPENING_BALANCE_REQUIRED", annualAvailable: null },
    /HR must prepare your leave balance/,
  ],
  [{ ok: false, code: "HR_NOT_LINKED" }, /This update is unavailable/],
])("renders the compact leave result %#", (value, label) => {
  queries.values.set("hr/leave:homeBalance", outcome(value));
  renderWithIntl(<HrHomeUpdates />, { locale: "en" });
  expect(screen.getByText(label)).toBeVisible();
  expect(queries.read).toHaveBeenCalledWith("hr/leave:homeBalance", {});
  expect(queries.read).not.toHaveBeenCalledWith("hr/leave:self", {});
});
