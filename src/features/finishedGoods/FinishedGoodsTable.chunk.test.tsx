import { act, screen } from "@testing-library/react";
import { finishedGoodProduct } from "@tests/fixtures/finished-goods-ui";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ evaluated: 0 }));

// Stands in for the TanStack table chunk and counts its downloads.
vi.mock("./FinishedGoodsDesktopTable", () => {
  state.evaluated += 1;
  return {
    DesktopCatalogueTable: ({ title }: { readonly title: string }) => (
      <div role="table" aria-label={title} />
    ),
  };
});
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

const wide = window.matchMedia;

async function catalogueTableOn(viewport: "phone" | "desktop") {
  window.matchMedia = ((query: string) => ({
    ...wide(query),
    matches: viewport === "phone",
  })) as typeof window.matchMedia;
  vi.resetModules();
  const { FinishedGoodsTable } = await import("./FinishedGoodsTable");
  const products = [finishedGoodProduct];
  return renderWithIntl(
    <FinishedGoodsTable
      tab="products"
      products={products}
      pallets={[]}
      allProducts={products}
      allPallets={[]}
      canManage
      canMove
    />,
    { locale: "en" },
  );
}

beforeEach(() => {
  state.evaluated = 0;
});
afterEach(() => {
  window.matchMedia = wide;
});

it("lists cards on a phone without downloading the table engine", async () => {
  await catalogueTableOn("phone");

  expect(
    screen.getAllByRole("link", { name: new RegExp(finishedGoodProduct.name) })
      .length,
  ).toBeGreaterThan(0);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(screen.queryByRole("table")).toBeNull();
  expect(state.evaluated).toBe(0);
});

it("starts the table engine with the catalogue on a wide screen and draws the table once it arrives", async () => {
  await catalogueTableOn("desktop");

  expect(
    await screen.findByRole("table", { name: "Finished goods table" }),
  ).toBeInTheDocument();
  expect(state.evaluated).toBe(1);
});
