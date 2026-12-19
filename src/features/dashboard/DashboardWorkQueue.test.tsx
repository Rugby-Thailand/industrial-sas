import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { readCatalogueState } from "@/features/finishedGoods/catalogueFilters";
import { ZERO_UNREAD_COUNTS } from "../../../convex/model/home/quickMenu";
import { DashboardWorkQueue } from "./DashboardWorkQueue";
import { DashboardRecent } from "./DashboardRecent";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  warehouse: "wh-1" as string | undefined,
  pending: false,
  stored: undefined as string | undefined,
  warehouseGrant: true,
  recent: vi.fn(),
}));
vi.mock("convex/react", () => ({ useQuery_experimental: mocks.query }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () =>
    mocks.pending
      ? {
          readiness: { kind: "LOADING" },
          warehouses: [],
          selectedWarehouseId: undefined,
          queryWarehouseId: mocks.stored,
          navigationPermissions: [],
        }
      : {
          readiness: { kind: "READY_TO_QUERY" },
          warehouses: [
            { id: "wh-1", name: "Central" },
            { id: "wh-2", name: "North" },
          ],
          selectedWarehouseId: mocks.warehouse,
          queryWarehouseId: mocks.warehouse,
          navigationPermissions: mocks.warehouseGrant
            ? ["masterData.storageLayout.read"]
            : [],
        },
}));
vi.mock("@/components/shell/search/recent", () => ({
  useRecentDestinations: mocks.recent,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
const scope = { clerkOrgId: "org-a", clerkUserId: "user-a" };
const props: ComponentProps<typeof DashboardWorkQueue> = {
  clerkScope: scope,
  unreadSummary: {
    linked: true,
    total: 100,
    counts: ZERO_UNREAD_COUNTS,
    clerkScope: scope,
  },
};
const intl = { locale: "en" as const, preserveProviders: true };
function totals(awaitingStorage: number, moving: number, warehouseId = "wh-1") {
  return {
    status: "success",
    data: {
      ok: true,
      value: {
        warehouseId,
        clerkScope: scope,
        awaitingStorage,
        moving,
      },
    },
  };
}
beforeEach(() => {
  mocks.warehouse = "wh-1";
  mocks.pending = false;
  mocks.stored = undefined;
  mocks.warehouseGrant = true;
  mocks.query.mockReset();
});
afterEach(cleanup);

it("opens the filtered pallets counted in each current warehouse queue", () => {
  mocks.query.mockReturnValue(totals(8, 4));
  renderWithIntl(<DashboardWorkQueue {...props} />, intl);
  expect(
    screen.getByRole("heading", { name: "Warehouse · Central" }),
  ).toBeVisible();
  for (const [label, statuses] of [
    [/Awaiting storage 8/, ["AWAITING_PLACEMENT", "RESERVED"]],
    [/In transit 4/, ["IN_TRANSIT"]],
  ] as const) {
    const url = new URL(
      screen.getByRole("link", { name: label }).getAttribute("href")!,
      "https://example.test",
    );
    expect(url.pathname).toBe("/finished-goods");
    expect(readCatalogueState(url.search)).toMatchObject({
      tab: "pallets",
      pallets: { statuses },
    });
  }
  expect(
    screen.getByRole("link", { name: /Unread notifications 99\+/ }),
  ).toHaveAttribute("href", "/hr/notifications");
});
it("removes previous warehouse, member and organization counts during a scope change", () => {
  mocks.query.mockReturnValue(totals(8, 4));
  const view = renderWithIntl(<DashboardWorkQueue {...props} />, intl);
  mocks.warehouse = "wh-2";
  view.rerender(<DashboardWorkQueue {...props} />);
  expect(screen.queryByText("Awaiting storage")).toBeNull();
  expect(screen.getByText("Unread notifications")).toBeVisible();
  mocks.warehouse = "wh-1";
  for (const clerkScope of [
    { ...scope, clerkOrgId: "org-b" },
    { ...scope, clerkUserId: "user-b" },
  ]) {
    view.rerender(<DashboardWorkQueue {...props} clerkScope={clerkScope} />);
    expect(screen.queryByRole("heading")).toBeNull();
  }
});
it("keeps personal notifications available when inventory fails and hides empty queues", () => {
  mocks.query.mockReturnValue({ status: "error", error: new Error("offline") });
  const view = renderWithIntl(<DashboardWorkQueue {...props} />, intl);
  expect(screen.getByText("Personal")).toBeVisible();
  mocks.query.mockReturnValue(totals(0, 0));
  view.rerender(<DashboardWorkQueue {...props} unreadSummary={null} />);
  expect(screen.queryByRole("heading")).toBeNull();
  mocks.query.mockReturnValue(totals(6, 1));
  mocks.warehouseGrant = false;
  view.rerender(<DashboardWorkQueue {...props} unreadSummary={null} />);
  expect(screen.queryByRole("heading")).toBeNull();
  expect(mocks.query.mock.lastCall?.[0].args).toBe("skip");
});
it("only shows recent destinations still available to the current member", () => {
  mocks.recent.mockReturnValue([
    "hr.settings",
    "hr.today",
    "planner.finishedGoods",
  ]);
  const view = renderWithIntl(
    <DashboardRecent availableKeys={["planner.finishedGoods"]} />,
    intl,
  );
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/finished-goods");
  view.rerender(<DashboardRecent availableKeys={[]} />);
  expect(screen.queryByRole("heading")).toBeNull();
});
it("loads the stored warehouse's queue alongside the workspace read and shows it once confirmed", () => {
  mocks.pending = true;
  mocks.stored = "wh-1";
  mocks.query.mockReturnValue(totals(8, 4));
  const view = renderWithIntl(
    <DashboardWorkQueue {...props} unreadSummary={null} />,
    intl,
  );
  expect(mocks.query.mock.lastCall?.[0].args).toEqual({
    warehouseId: "wh-1",
    expectedClerkScope: scope,
  });
  expect(screen.queryByRole("heading")).toBeNull();
  mocks.pending = false;
  view.rerender(<DashboardWorkQueue {...props} unreadSummary={null} />);
  expect(mocks.query.mock.lastCall?.[0].args).toEqual({
    warehouseId: "wh-1",
    expectedClerkScope: scope,
  });
  expect(
    screen.getByRole("heading", { name: "Warehouse · Central" }),
  ).toBeVisible();
});
it("never shows a stored warehouse's queue that the workspace does not confirm", () => {
  mocks.pending = true;
  mocks.stored = "wh-revoked";
  mocks.query.mockReturnValue(totals(8, 4, "wh-revoked"));
  const view = renderWithIntl(
    <DashboardWorkQueue {...props} unreadSummary={null} />,
    intl,
  );
  expect(mocks.query.mock.lastCall?.[0].args).toMatchObject({
    warehouseId: "wh-revoked",
  });
  mocks.pending = false;
  mocks.warehouse = "wh-2";
  view.rerender(<DashboardWorkQueue {...props} unreadSummary={null} />);
  // The server's answer replaces the stored choice; the revoked
  // warehouse's totals stay hidden until the new read answers.
  expect(mocks.query.mock.lastCall?.[0].args).toMatchObject({
    warehouseId: "wh-2",
  });
  expect(screen.queryByRole("heading")).toBeNull();
  mocks.query.mockReturnValue(totals(3, 0, "wh-2"));
  view.rerender(<DashboardWorkQueue {...props} unreadSummary={null} />);
  expect(
    screen.getByRole("heading", { name: "Warehouse · North" }),
  ).toBeVisible();
});
