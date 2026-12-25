import { act, screen } from "@testing-library/react";
import { lazy, Suspense, type ComponentType } from "react";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DeskPanel } from "./DeskPanel";

/** Pages whose code has not come yet. */
const arrivals: (() => void)[] = [];
vi.mock("next/dynamic", () => ({
  // As the real one does without `loading`: whoever is around it waits.
  default: () =>
    lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) =>
          arrivals.push(() => resolve({ default: () => <p>The page</p> })),
        ),
    ),
}));
const unplaced = vi.hoisted(() => ({ truncated: false }));
const stock = vi.hoisted(() => ({ loading: true }));
vi.mock("./DeskContext", () => ({
  useDesk: () => ({
    page: { at: "move" },
    building: { id: "b1" },
    board: { stock, unplaced },
    open: vi.fn(),
  }),
}));
const loadGroups = vi.hoisted(() => vi.fn());
vi.mock("./pageGroups", async (original) => ({
  ...(await original<object>()),
  loadGroups,
}));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => "/storage-map" }));
vi.mock("./DeskMessage", () => ({ DeskMessage: () => null }));

it("keeps the map while the code of a page is on its way", async () => {
  renderWithIntl(
    <Suspense fallback="Everything is gone">
      <p>The map</p>
      <DeskPanel />
    </Suspense>,
  );
  expect(screen.getByText("The map")).toBeVisible();
  expect(screen.getByRole("status")).toBeVisible();
  await act(async () => arrivals.forEach((arrive) => arrive()));
  expect(screen.getByText("The page")).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
});

it("says on every page when more pallets wait than it can list", () => {
  const said = /^มีพาเลทที่ยังไม่มีช่องจำนวนมาก/;
  const { unmount } = renderWithIntl(<DeskPanel />);
  expect(screen.queryByText(said)).toBeNull();
  unmount();
  unplaced.truncated = true;
  renderWithIntl(<DeskPanel />);
  expect(screen.getByText(said)).toBeVisible();
});

it("reads the code of the other pages once the stock is here", () => {
  const { rerender } = renderWithIntl(<DeskPanel />, {
    preserveProviders: true,
  });
  expect(loadGroups).not.toHaveBeenCalled();
  stock.loading = false;
  rerender(<DeskPanel />);
  expect(loadGroups).toHaveBeenCalledOnce();
});
