import { messagesFor } from "@/i18n/messages";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchDetail } from "@/lib/convex/finishedGoodsApi";

const mocks = vi.hoisted(() => ({
  query: vi.fn<(name: string, args?: unknown) => unknown>(),
  replace: vi.fn(),
  canManage: true,
}));
vi.mock("convex/react", () => {
  const convex = {
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      // A skipped query reads nothing.
      args === "skip" ? undefined : mocks.query(getFunctionName(ref), args),
  };
  return {
    ...convex,
    // The linked-warehouse gate reads its exact lookup without throwing.
    useQueries: (
      queries: Record<
        string,
        { query: Parameters<typeof convex.useQuery>[0]; args: never }
      >,
    ) =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => [
          key,
          convex.useQuery(query, args),
        ]),
      ),
  };
});
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    readiness: { kind: "READY_TO_QUERY" },
    selectedWarehouseId: "warehouse-a",
    complete: true,
    warehouses: [
      { id: "warehouse-a", code: "WH-A", name: "Warehouse A" },
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ],
    permissionsReady: true,
    navigationPermissions: mocks.canManage
      ? ["masterData.storageLayout.manage"]
      : ["masterData.storageLayout.read"],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace, back: vi.fn() }),
  usePathname: () => "/finished-goods/batches/batch-a/labels",
}));

import {
  finishedGoodPallet,
  finishedGoodProduct,
  queryDenied,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import {
  BatchLabelSheet,
  labelRows,
  unitLabelPayload,
} from "./BatchLabelSheet";

const unit = (id: string, code: string, creation: number, extra = {}) => ({
  ...finishedGoodPallet,
  _id: id,
  _creationTime: creation,
  code,
  quantity: 50,
  ...extra,
});
const detail = {
  batch: {
    _id: "batch-a",
    lot: "FO-7781",
    storageFormat: "PALLET",
  },
  product: { ...finishedGoodProduct, _id: "product-a" },
  editable: true,
  units: [
    unit("unit-b", "P-000002", 2, { lot: undefined }),
    unit("unit-a", "P-000001", 1),
    unit("unit-r", "P-000009", 3, { retiredAt: 10 }),
  ],
} as unknown as BatchDetail;
function show(outcome: unknown, locale = "en", warehouseId?: string) {
  mocks.query.mockImplementation(() => outcome);
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <BatchLabelSheet batchId="batch-a" requestedWarehouseId={warehouseId} />
    </NextIntlClientProvider>,
  );
}
beforeEach(() => {
  mocks.query.mockReset();
  mocks.replace.mockReset();
  mocks.canManage = true;
});

describe("batch package label sheet", () => {
  it("prints one label per current unit in row order with the per-unit QR payload", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    show(querySuccess(detail));
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("getBatch"),
      { warehouseId: "warehouse-a", batchId: "batch-a" },
    );
    const sheet = screen.getByRole("list", { name: "Package labels" });
    const labels = within(sheet).getAllByRole("listitem");
    expect(labels).toHaveLength(2);
    expect(labels[0]).toHaveTextContent("P-000001");
    expect(labels[0]).toHaveTextContent("Row 1/2");
    // A unit's own lot wins; otherwise the batch lot is printed.
    expect(labels[0]).toHaveTextContent("Lot LOT-001");
    expect(labels[1]).toHaveTextContent("Row 2/2");
    expect(labels[1]).toHaveTextContent("Lot FO-7781");
    expect(sheet).not.toHaveTextContent("P-000009");
    expect(
      within(labels[0]!).getByRole("img", { name: "P-000001" }),
    ).toBeVisible();
    expect(unitLabelPayload("unit-a")).toBe("ISAS:PALLET:1:unit-a");
    fireEvent.click(screen.getByRole("button", { name: "Print labels" }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it("resumes the first actionable unit from the saved batch without a browser draft", () => {
    show(
      querySuccess({
        ...detail,
        units: [
          unit("unit-a", "P-000001", 1, { status: "STORED" }),
          unit("unit-b", "P-000002", 2, {
            status: "AWAITING_PLACEMENT",
            lengthMm: 10,
            widthMm: 10,
            heightMm: 10,
          }),
        ],
      }),
    );
    expect(screen.getByText("Stored 1/2")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Continue with P-000002" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/unit-b/storage");
  });

  it("offers no resume action for another selected warehouse or a read-only member", () => {
    const { unmount } = show(querySuccess(detail), "en", "warehouse-b");
    expect(screen.queryByRole("link", { name: /Continue with/ })).toBeNull();
    unmount();
    mocks.canManage = false;
    show(querySuccess(detail));
    expect(screen.queryByRole("link", { name: /Continue with/ })).toBeNull();
  });

  it("switches to 100 × 50 mm thermal labels and sizes the printed page", () => {
    const { container } = show(querySuccess(detail));
    fireEvent.click(
      screen.getByRole("button", { name: "Thermal 100 × 50 mm" }),
    );
    expect(
      screen.getByRole("button", { name: "Thermal 100 × 50 mm" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("list", { name: "Package labels" }),
    ).toHaveAttribute("data-label-sheet", "thermal");
    expect(container.querySelector("style")?.textContent).toContain(
      "size: 100mm 50mm",
    );
    // The printed copy sits directly in <body>, outside the app layout.
    const printed = document.querySelector("body > [data-label-print]");
    expect(printed).toHaveAttribute("aria-hidden", "true");
    expect(printed?.querySelectorAll("li")).toHaveLength(2);
    expect(printed?.querySelector("[data-label-sheet]")).toHaveAttribute(
      "data-label-sheet",
      "thermal",
    );
  });

  it("excludes retired units and shows Thai copy", () => {
    expect(labelRows(detail.units).map((row) => row.code)).toEqual([
      "P-000001",
      "P-000002",
    ]);
    show(querySuccess(detail), "th");
    expect(screen.getByRole("button", { name: "พิมพ์ฉลาก" })).toBeEnabled();
    expect(screen.getByText(/ไม่รวมฉลากที่ยกเลิกแล้ว/)).toBeInTheDocument();
  });

  it("keeps the warehouse override in the label query and batch link", () => {
    show(querySuccess(detail), "en", "warehouse-b");
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("getBatch"),
      { warehouseId: "warehouse-b", batchId: "batch-a" },
    );
    expect(
      screen.getByRole("link", { name: "Preparation batch" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/batches/batch-a?warehouseId=warehouse-b",
    );
  });

  it("does not query labels for an unavailable warehouse override", () => {
    // A direct link to this sheet with a refused warehouse.
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods/batches/batch-a/labels?warehouseId=another-warehouse",
    );
    show(querySuccess(detail), "en", "another-warehouse");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Print labels" })).toBeNull();
    expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
    // Header Back goes to the batch's declared parent, without the refused warehouse.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.replace).toHaveBeenLastCalledWith(
      "/finished-goods/batches/batch-a",
    );
  });

  it("shows denial and an empty batch without a print action", () => {
    const { unmount } = show(queryDenied("req_labels"));
    expect(screen.getByRole("alert")).toHaveTextContent("req_labels");
    unmount();
    show(querySuccess({ ...detail, units: [] }));
    expect(screen.getByRole("button", { name: "Print labels" })).toBeDisabled();
    expect(
      screen.getByText("This batch has no current pallets to label."),
    ).toBeInTheDocument();
  });
});
