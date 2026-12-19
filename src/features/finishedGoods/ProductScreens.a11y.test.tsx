import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { getFunctionName } from "convex/server";
import { catalogueTestResponse } from "@tests/fixtures/paginationTestAdapter";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { fireEvent, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs", async (importOriginal) => {
  const actual = await importOriginal<typeof ClerkModule>();
  return { ...actual, useAuth: () => ({ isLoaded: true, userId: "user-a" }) };
});
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceModule>();
  return { ...actual, useWorkspace: () => finishedGoodsWorkspace };
});
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).workspaceGrantsModule(
    original,
  ),
);
vi.mock("convex/react", () => ({
  useMutation: () =>
    Object.assign(async () => savedProductOutcome, {
      withOptimisticUpdate: () => async () => savedProductOutcome,
    }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    catalogueTestResponse(
      getFunctionName(ref),
      args,
      querySuccess(finishedGoodsList),
    ),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn() }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodsWorkspace,
  finishedGoodsList,
  querySuccess,
  savedProductOutcome,
} from "@tests/fixtures/finished-goods-ui";
import { FinishedGoodsCatalogue } from "./FinishedGoodsCatalogue";
import { NewProductScreen } from "./NewProductScreen";
import { preloadDesktopCatalogueTable } from "./FinishedGoodsTable";

// The wide-screen table is its own chunk: load it before the first render.
beforeAll(() => preloadDesktopCatalogueTable());

beforeEach(() => {
  clearCursorPositions();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it.each(["en", "th"] as const)(
  "keeps the complete %s product form and summary accessible",
  async (locale) => {
    const { container } = renderWithIntl(<NewProductScreen />, {
      locale,
      workspace: false,
    });
    expect(await axe(container)).toHaveNoViolations();
  },
);

it("keeps catalogue search, status filters, and record navigation accessible", async () => {
  const { container } = renderWithIntl(<FinishedGoodsCatalogue />, {
    locale: "en",
    workspace: false,
  });
  expect(await axe(container)).toHaveNoViolations();
  fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
  expect(await axe(container)).toHaveNoViolations();
});

it("names the discard dialog and its available actions", async () => {
  renderWithIntl(<NewProductScreen />, { locale: "en", workspace: false });
  fireEvent.change(screen.getByRole("textbox", { name: "SKU" }), {
    target: { value: "DRAFT" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const dialog = screen.getByRole("dialog", {
    name: "Discard unsaved changes?",
  });
  expect(dialog).toHaveAccessibleDescription(
    "Your last server-saved version will remain available.",
  );
  expect(await axe(dialog)).toHaveNoViolations();
});

it.each(["en", "th"] as const)(
  "keeps %s product and storage unit table views accessible",
  async (locale) => {
    const { container } = renderWithIntl(<FinishedGoodsCatalogue />, {
      locale,
      workspace: false,
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Table view" : "มุมมองตาราง",
      }),
    );
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Storage units" : "รายการหน่วยจัดเก็บ",
      }),
    );
    expect(await axe(container)).toHaveNoViolations();
  },
);

it.each(["en", "th"] as const)(
  "keeps %s header popovers and filter sheet accessible",
  async (locale) => {
    renderWithIntl(<FinishedGoodsCatalogue />, { locale, workspace: false });
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Table view" : "มุมมองตาราง",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name:
          locale === "en" ? "Filter and sort Product" : "กรองและเรียง สินค้า",
      }),
    );
    expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Cancel" : "ยกเลิก",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Filters" : "ตัวกรอง",
      }),
    );
    expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
  },
);
