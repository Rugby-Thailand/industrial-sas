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
vi.mock("./DeskContext", () => ({
  useDesk: () => ({ page: { at: "move" }, open: vi.fn() }),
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
