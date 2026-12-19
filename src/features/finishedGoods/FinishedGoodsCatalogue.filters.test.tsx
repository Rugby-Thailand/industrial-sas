import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { messagesFor } from "@/i18n/messages";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import {
  finishedGoodsAtLocationPath,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { catalogueTestResponse } from "@tests/fixtures/paginationTestAdapter";
import {
  finishedGoodsList,
  finishedGoodsWorkspace,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FinishedGoodsCatalogue } from "@/features/finishedGoods/FinishedGoodsCatalogue";
import { preloadDesktopCatalogueTable } from "./FinishedGoodsTable";

// The wide-screen table is its own chunk: load it before the first render.
beforeAll(() => preloadDesktopCatalogueTable());

vi.mock("@clerk/nextjs", async (original) => ({
  ...(await original<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => finishedGoodsWorkspace,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const query = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    query(getFunctionName(ref), args);
    return catalogueTestResponse(
      getFunctionName(ref),
      args,
      querySuccess({
        products: Array.from({ length: 61 }, (_, index) => ({
          ...finishedGoodsList.products[0]!,
          _id: `paged-${index}`,
          name: `Paged product ${index}`,
          sku: `PAGE-${String(index).padStart(3, "0")}`,
          status: "ACTIVE",
          updatedAt: 1000 - index,
        })),
        pallets: [],
      }),
    );
  },
}));

let stop: (() => void) | undefined;
beforeEach(() => {
  query.mockClear();
  clearCursorPositions();
  localStorage.clear();
  history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods?other=keep#records",
  );
  stop = trackAppHistory();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  stop?.();
  clearCursorPositions();
});

it.each([
  { code: "masterData.storageLayout.read", visible: false },
  { code: "finishedGoods.scanRecords.read", visible: true },
])("checks the scanned-records link against $code", ({ code, visible }) => {
  renderWithIntl(
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: [code] }}>
      <FinishedGoodsCatalogue />
    </EffectiveGrantsProvider>,
    { finishedGoodsWorkflow: "catalogue", locale: "en", workspace: false },
  );
  const link = screen.queryByRole("link", { name: "Scanned finished goods" });
  if (visible) expect(link).toHaveAttribute("href", jobScanRecordsPath());
  else expect(link).toBeNull();
});

it("opens the spot link as Storage units and restores its exact location after clearing on Back", async () => {
  const href = finishedGoodsAtLocationPath("warehouse-a", {
    locationId: "spotid",
    code: "F1-L16-2",
  });
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/en${href}#records`,
  );
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  expect(screen.getByRole("button", { name: "Storage units" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByText("Location F1-L16-2")).toBeVisible();
  expect(query).toHaveBeenCalledWith(
    "finishedGoods/catalogue:page",
    expect.objectContaining({
      warehouseId: "warehouse-a",
      locationId: "spotid",
      tab: "pallets",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Clear location filter" }),
  );
  expect(screen.queryByText("Location F1-L16-2")).toBeNull();
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await pop;
  });
  expect(screen.getByText("Location F1-L16-2")).toBeVisible();
  expect(window.location.hash).toBe("#records");
});

it("keeps a spot link scoped to its own warehouse until the filter is cleared", () => {
  const href = finishedGoodsAtLocationPath("warehouse-b", {
    locationId: "spotid",
    code: "F1-L16-2",
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", `/en${href}`);
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Location F1-L16-2 belongs to another warehouse.",
  );
  expect(query).not.toHaveBeenCalledWith(
    "finishedGoods/catalogue:page",
    expect.any(Object),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Clear location filter" }),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(query).toHaveBeenCalledWith(
    "finishedGoods/catalogue:page",
    expect.objectContaining({ warehouseId: "warehouse-a", tab: "pallets" }),
  );
});

function openPageThree() {
  const view = renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Page 3")).toBeVisible();
  expect(screen.getByText("Paged product 40")).toBeVisible();
  return view;
}
function chooseReady() {
  fireEvent.click(
    screen.getByRole("button", { name: "Filter and sort Status" }),
  );
  const popover = screen.getByRole("dialog", { name: "Status" });
  fireEvent.click(within(popover).getByRole("checkbox", { name: "Ready" }));
  fireEvent.click(within(popover).getByRole("button", { name: "Apply" }));
  expect(screen.getByText("Page 1")).toBeVisible();
}

it.each([false, true])(
  "a fresh filter choice starts at page one with intermediate paging=%s",
  (pageIntermediate) => {
    openPageThree();
    chooseReady();
    if (pageIntermediate)
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter Status" }),
    );
    expect(history.state.appNavigationIndex).toBe(2);
    expect(location.search).toBe("?other=keep");
    expect(location.hash).toBe("#records");
    expect(screen.getByText(/^Page \d/)).toHaveTextContent(/^Page 1$/);
    expect(screen.getByText("Paged product 0")).toBeVisible();
  },
);

it("native Back restores the original filter entry's page", async () => {
  openPageThree();
  chooseReady();
  await act(async () => {
    const moved = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    history.back();
    await moved;
  });
  expect(history.state.appNavigationIndex).toBe(0);
  expect(screen.getByText("Page 3")).toBeVisible();
  expect(screen.getByText("Paged product 40")).toBeVisible();
});

it("clearing a fresh typed search starts at page one", async () => {
  // Rendering time on a shared machine is not a pause between keystrokes.
  vi.spyOn(Date, "now").mockReturnValue(1000);
  openPageThree();
  const search = screen.getByRole("textbox", { name: "Search finished goods" });
  fireEvent.change(search, { target: { value: "Paged" } });
  await waitFor(() =>
    expect(screen.getByText("Paged product 0")).toBeVisible(),
  );
  expect(screen.getByText(/^Page \d/)).toHaveTextContent(/^Page 1$/);
  fireEvent.change(search, { target: { value: "" } });
  expect(history.state.appNavigationIndex).toBe(1);
  await waitFor(() =>
    expect(screen.getByText(/^Page \d/)).not.toHaveTextContent("…"),
  );
  expect(screen.getByText(/^Page \d/)).toHaveTextContent(/^Page 1$/);
  expect(screen.getByText("Paged product 0")).toBeVisible();
});

it("bounds a pasted unit search before writing it alongside the lot filter", async () => {
  const params = new URLSearchParams(location.search);
  params.set(
    "fg",
    JSON.stringify({
      tab: "pallets",
      pallets: { lot: "LOT-42" },
    }),
  );
  history.replaceState(history.state, "", `?${params}${location.hash}`);
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  const search = screen.getByRole("textbox", { name: "Search finished goods" });
  const text = "A".repeat(200);
  query.mockClear();
  fireEvent.change(search, { target: { value: text + "B".repeat(12000) } });

  await waitFor(() =>
    expect(query).toHaveBeenCalledWith(
      "finishedGoods/catalogue:page",
      expect.objectContaining({
        tab: "pallets",
        search: text,
        filters: expect.objectContaining({ lot: "LOT-42" }),
      }),
    ),
  );
  expect(search).toHaveValue(text);
  expect(JSON.parse(new URLSearchParams(location.search).get("fg")!)).toEqual({
    tab: "pallets",
    search: text,
    pallets: { lot: "LOT-42" },
  });
});

async function traverse(direction: "back" | "forward") {
  await act(async () => {
    const moved = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    history[direction]();
    await moved;
  });
  expect(location.pathname).toBe("/en/finished-goods");
  expect(new URLSearchParams(location.search).get("other")).toBe("keep");
  expect(location.hash).toBe("#records");
}

it("restores each filter entry's page through Back, Forward and a cold remount", async () => {
  const view = openPageThree();
  chooseReady();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Page 2")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove filter Status" }));
  expect(screen.getByText("Page 1")).toBeVisible();

  await traverse("back");
  expect(screen.getByText("Page 2")).toBeVisible();
  expect(screen.getByText("Paged product 20")).toBeVisible();
  await traverse("back");
  expect(screen.getByText("Page 3")).toBeVisible();
  expect(screen.getByText("Paged product 40")).toBeVisible();
  await traverse("forward");
  expect(screen.getByText("Page 2")).toBeVisible();
  await traverse("forward");
  expect(screen.getByText("Page 1")).toBeVisible();

  // Drop the hook's memory as a refresh would, retaining only this entry.
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  const saved = history.state;
  view.unmount();
  clearCursorPositions();
  history.replaceState(saved, "");
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  expect(screen.getByText("Page 2")).toBeVisible();
  expect(screen.getByText("Paged product 20")).toBeVisible();
  expect(location.search).toBe("?other=keep");
  expect(location.hash).toBe("#records");
});

async function nativeBack() {
  await act(async () => {
    history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}

it("a chip editor closes on native Back without applying, and Cancel then Back restores the earlier entry", async () => {
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  chooseReady();
  const filtered = history.state.appNavigationIndex;
  const edit = () => screen.getByRole("button", { name: "Edit Status: Ready" });

  fireEvent.click(edit());
  const editor = screen.getByRole("dialog", { name: "Status" });
  fireEvent.click(within(editor).getByRole("checkbox", { name: "Draft" }));
  await nativeBack();
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Status" })).toBeNull(),
  );
  expect(edit()).toBeVisible();
  expect(history.state.appNavigationIndex).toBe(filtered);

  fireEvent.click(edit());
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Status" })).getByRole("button", {
      name: "Cancel",
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Status" })).toBeNull(),
  );
  await waitFor(() => expect(history.state.appNavigationIndex).toBe(filtered));
  await nativeBack();
  expect(history.state.appNavigationIndex).toBe(0);
  expect(
    screen.queryByRole("button", { name: "Edit Status: Ready" }),
  ).toBeNull();
  expect(location.search).toBe("?other=keep");
  expect(location.hash).toBe("#records");
});

it("applies a sheet draft to a new catalogue entry after consuming the editor", async () => {
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const editor = screen.getByRole("dialog", { name: "Filters" });
  fireEvent.click(within(editor).getByRole("checkbox", { name: "Ready" }));
  fireEvent.click(within(editor).getByRole("button", { name: "Apply" }));
  await screen.findByRole("button", { name: "Edit Status: Ready" });
  expect(
    [...new URLSearchParams(location.search).keys()].some((key) =>
      key.startsWith("overlay"),
    ),
  ).toBe(false);
  await traverse("back");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Edit Status: Ready" }),
  ).toBeNull();
  await traverse("forward");
  expect(
    await screen.findByRole("button", { name: "Edit Status: Ready" }),
  ).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["en", "th"] as const)(
  "a filtered mismatch offers Clear all filters that keeps search and lands on it (%s)",
  async (locale) => {
    const copy = messagesFor(locale).FinishedGoods.copy;
    history.replaceState(
      history.state,
      "",
      `/${locale}/finished-goods?other=keep&fg=${encodeURIComponent(
        JSON.stringify({
          tab: "pallets",
          search: "STOCK",
          pallets: { lot: "LOT-42", sort: "code:desc" },
        }),
      )}#records`,
    );
    renderWithIntl(<FinishedGoodsCatalogue />, { locale, workspace: false });
    expect(await screen.findByText(copy["no-matching-records"])).toBeVisible();
    const search = screen.getByRole("textbox", {
      name: copy["search-finished-goods"],
    });
    fireEvent.click(
      screen.getByRole("button", { name: copy["clear-all-filters"] }),
    );
    expect(search).toHaveFocus();
    expect(search).toHaveValue("STOCK");
    // Conditions go; search, sort, tab and the outer URL stay.
    expect(JSON.parse(new URLSearchParams(location.search).get("fg")!)).toEqual(
      { tab: "pallets", search: "STOCK", pallets: { sort: "code:desc" } },
    );
    expect(new URLSearchParams(location.search).get("other")).toBe("keep");
    expect(location.hash).toBe("#records");
    expect(
      screen.queryByRole("button", { name: copy["clear-all-filters"] }),
    ).toBeNull();
  },
);

it("returns focus to Filter by location after the location filter is cleared", () => {
  const href = finishedGoodsAtLocationPath("warehouse-a", {
    locationId: "spotid",
    code: "F1-L16-2",
  });
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/en${href}#records`,
  );
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  const clear = screen.getByRole("button", { name: "Clear location filter" });
  clear.focus();
  fireEvent.click(clear);
  expect(screen.queryByText("Location F1-L16-2")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Filter by location" }),
  ).toHaveFocus();
});
