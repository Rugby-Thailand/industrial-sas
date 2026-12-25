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
vi.mock("./DeskContext", () => ({
  useDesk: () => ({ page: { at: "move" }, board: { unplaced }, open: vi.fn() }),
}));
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
