import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { PageBoundary } from "./PageBoundary";
import type { DeskPage } from "./pages";

const now = vi.hoisted(() => ({
  page: { at: "pallet", id: "cut-off" } as DeskPage,
  broken: true,
  back: vi.fn(),
}));
vi.mock("./DeskContext", () => ({
  useDesk: () => ({
    page: now.page,
    building: { id: "b1" },
    back: now.back,
  }),
  useParentPage: () => {},
  usePanelMemory: () => null,
}));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => "/storage-map" }));
const record = vi.hoisted(() => vi.fn());
vi.mock("@/components/providers/ObservabilityProvider", () => ({
  useObservability: () => ({ record }),
}));

/** A page whose question to the server is refused. */
function Page() {
  if (now.broken) throw new Error("ArgumentValidationError");
  return <p>The page</p>;
}
const desk = () => (
  <>
    <p>The map</p>
    <PageBoundary>
      <Page />
    </PageBoundary>
  </>
);
beforeEach(() => {
  now.page = { at: "pallet", id: "cut-off" };
  now.broken = true;
  record.mockClear();
  now.back.mockClear();
  // React says every error that a boundary caught.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("keeps the map, and a way back, when a page fails", async () => {
  renderWithIntl(desk());
  expect(screen.getByText("The map")).toBeVisible();
  expect(screen.getByRole("alert")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "ย้อนกลับ" }));
  expect(now.back).toHaveBeenCalledOnce();
  // Told once, without what the error says.
  expect(record).toHaveBeenCalledOnce();
  expect(JSON.stringify(record.mock.calls)).not.toContain("Argument");
});

it("opens the page after another try", async () => {
  renderWithIntl(desk());
  await userEvent.click(screen.getByRole("button", { name: "ลองใหม่" }));
  expect(screen.getByRole("alert")).toBeVisible();
  now.broken = false;
  await userEvent.click(screen.getByRole("button", { name: "ลองใหม่" }));
  expect(screen.getByText("The page")).toBeVisible();
});

it("does not stand in the way of the next page", () => {
  const { rerender } = renderWithIntl(desk(), { preserveProviders: true });
  expect(screen.getByRole("alert")).toBeVisible();
  now.broken = false;
  now.page = { at: "todo" };
  rerender(desk());
  expect(screen.getByText("The page")).toBeVisible();
});
