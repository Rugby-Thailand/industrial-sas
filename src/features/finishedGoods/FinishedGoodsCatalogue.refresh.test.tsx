import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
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
/** While set, the page query answers as a scan a warehouse write restarted. */
const rescan = vi.hoisted(() => ({ on: false }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    if (rescan.on && args !== "skip" && name.endsWith(":page"))
      return querySuccess({
        status: "scanning",
        scanCursor: "restarted",
        page: [],
        isDone: false,
        continueCursor: "",
        scanned: 0,
      });
    return catalogueTestResponse(name, args, querySuccess(finishedGoodsList));
  },
}));

let stop: (() => void) | undefined;
beforeEach(() => {
  rescan.on = false;
  clearCursorPositions();
  localStorage.clear();
  history.replaceState({ appNavigationIndex: 0 }, "", "/en/finished-goods");
  stop = trackAppHistory();
});
afterEach(() => {
  cleanup();
  stop?.();
  clearCursorPositions();
});

const product = () => screen.queryByText("Packaging cartons");
const loading = () => screen.queryByText("Loading finished goods…");

it("keeps the last rows of the same query while a write restarts its scan", () => {
  const view = renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(product()).toBeVisible();

  rescan.on = true;
  view.rerender(<FinishedGoodsCatalogue />);
  expect(product()).toBeVisible();
  expect(loading()).toBeNull();
  expect(screen.getByText("Page 1 …")).toBeVisible();

  // Another query never shows the previous query's rows.
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search finished goods" }),
    { target: { value: "Packaging" } },
  );
  expect(product()).toBeNull();
  expect(loading()).toBeVisible();
});

it("starts another tab from the loading state while the scan restarts", () => {
  const view = renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(product()).toBeVisible();
  rescan.on = true;
  view.rerender(<FinishedGoodsCatalogue />);
  fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
  expect(product()).toBeNull();
  expect(loading()).toBeVisible();

  rescan.on = false;
  view.rerender(<FinishedGoodsCatalogue />);
  expect(loading()).toBeNull();
  expect(screen.getAllByText("P-001")[0]).toBeVisible();
});

it("shows loading while searching before any page is ready", () => {
  rescan.on = true;
  renderWithIntl(<FinishedGoodsCatalogue />, {
    finishedGoodsWorkflow: "catalogue",
    locale: "en",
    workspace: false,
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search finished goods" }),
    { target: { value: "Packaging" } },
  );
  expect(loading()).toBeVisible();
});
