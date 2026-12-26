import { messagesFor } from "@/i18n/messages";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { productPalletSummary } from "./productPalletSummary";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import type * as SharedModule from "./shared";
import { beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import {
  finishedGoodProduct,
  measuredPallet,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";

const mocks = vi.hoisted(() => ({
  canManage: true,
  query: vi.fn<(name: string, args: unknown) => unknown>(),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    batchResponse(getFunctionName(ref), args),
  useMutation: () => vi.fn(),
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => mocks.canManage }));
vi.mock("./shared", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedModule>()),
  useDraftKey: () => "user-a:batches",

  useOperation: () => ({
    busy: false,
    error: "",
    setError: vi.fn(),
    run: vi.fn(),
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock("./BatchManager", () => ({
  BatchManager: ({
    batchId,
    warehouseId,
    mode,
    onClose,
  }: {
    batchId: string;
    warehouseId: string;
    mode: string;
    onClose: () => void;
  }) => {
    const [draft, setDraft] = useState("");
    return (
      <div role="dialog" aria-label="Batch editor">
        <output>{`${warehouseId}/${batchId}/${mode}`}</output>
        <input
          aria-label="Local editor draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button onClick={onClose}>Close editor</button>
      </div>
    );
  },
}));

import { ProductBatches } from "./ProductBatches";
const unit = {
  ...measuredPallet,
  _id: "unit-a",
  code: "P-A",
  preparationBatchId: "batch-a",
  editable: true,
};
function batches(editable = true, shippedQuantity?: number) {
  return querySuccess({
    batches: [
      {
        batch: {
          _id: "batch-a",
          totalQuantity: 500,
          ...(shippedQuantity ? { shippedQuantity } : {}),
          storageFormat: "PALLET",
          status: "CREATED",
        },
        units: [{ ...unit, editable }],
        history: [],
        editable,
      },
    ],
    legacyUnits: [],
  });
}
function batchResponse(name: string, args: unknown): unknown {
  if (args === "skip") return undefined;
  const result = mocks.query(name, args) as
    ReturnType<typeof batches> | undefined;
  if (!result?.ok) return result;
  const value = result.value;
  const page = {
    status: "ready",
    isDone: true,
    continueCursor: "",
    scanned: 1,
  };
  if (name.endsWith(":pageProductBatches"))
    return querySuccess({
      ...page,
      page: value.batches.map((entry) => ({
        batch: entry.batch,
        unitCount: entry.units.length,
      })),
    });
  if (name.endsWith(":pageLegacyUnits"))
    return querySuccess({ ...page, page: value.legacyUnits });
  if (name.endsWith(":productSummary"))
    return querySuccess(
      productPalletSummary(
        finishedGoodProduct._id,
        [
          ...value.batches.flatMap((entry) => entry.units),
          ...value.legacyUnits,
        ],
        finishedGoodProduct.storageFormat,
      ),
    );
  return result;
}
function component(warehouseId = "warehouse-a", product = finishedGoodProduct) {
  return (
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <ProductBatches warehouseId={warehouseId} product={product} />
    </NextIntlClientProvider>
  );
}
function navigate(search: string) {
  window.history.replaceState(
    { marker: "keep" },
    "",
    `/en/finished-goods/products/product-a${search}`,
  );
}
beforeEach(() => {
  clearCursorPositions();
  vi.clearAllMocks();
  mocks.canManage = true;
  navigate("");
  mocks.query.mockReturnValue(batches());
});
it.each([true, false])(
  "loads batch units on demand for management permission %s",
  async (canManage) => {
    mocks.canManage = canManage;
    render(component());
    expect(screen.queryByRole("link", { name: /P-A/ })).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "View storage batch-a" }),
    );
    // The editor's code loads on the first use.
    expect(await screen.findByText("warehouse-a/batch-a/view")).toBeVisible();
  },
);
it("opens a unit without a batch on the storage map", () => {
  mocks.query.mockReturnValue(
    querySuccess({
      batches: [],
      legacyUnits: [
        {
          ...unit,
          preparationBatchId: undefined,
          status: "AWAITING_MEASUREMENT",
        },
      ],
    }),
  );
  render(component());
  expect(screen.getByRole("link", { name: /P-A/ })).toHaveAttribute(
    "href",
    "/storage-map?at=pallet&id=unit-a",
  );
});
it("mounts a fresh manager for a different requested mode", () => {
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "View storage batch-a" }));
  fireEvent.change(
    screen.getByRole("textbox", { name: "Local editor draft" }),
    { target: { value: "View state" } },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Edit available units batch-a" }),
  );
  expect(screen.getByText("warehouse-a/batch-a/edit")).toBeVisible();
  expect(
    screen.getByRole("textbox", { name: "Local editor draft" }),
  ).toHaveValue("");
});

it("shows what is left of a batch, with what has shipped beside it", async () => {
  const shipped = batches(true, 200);
  mocks.query.mockImplementation((name) =>
    name.endsWith(":pageBatchRevisions")
      ? querySuccess({
          page: [
            {
              _id: "revision-2",
              revision: 2,
              totalQuantity: 500,
              shippedQuantity: 200,
              storageFormat: "PALLET",
              palletIds: ["unit-a"],
              packages: [],
            },
          ],
          isDone: true,
          continueCursor: "",
        })
      : shipped,
  );
  render(component());
  expect(
    screen.getByText(/^300 pieces · 1 \S+ · No longer here: 200 pieces$/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Packing history" }));
  expect(
    await screen.findByText(
      /^Revision 2 · 300 pieces · 1 \S+ · No longer here: 200 pieces/,
    ),
  ).toBeVisible();
});
it("loads revision history only when expanded and pages without changing locale query or hash", async () => {
  navigate("?filter=keep#history");
  mocks.query.mockImplementation((name, args) => {
    if (name.endsWith(":pageBatchRevisions")) {
      const cursor = (args as { cursor?: string }).cursor;
      return querySuccess({
        page: [
          {
            _id: cursor ? "revision-1" : "revision-2",
            revision: cursor ? 1 : 2,
            totalQuantity: 500,
            storageFormat: "PALLET",
            palletIds: ["unit-a"],
            packages: [],
          },
        ],
        isDone: !!cursor,
        continueCursor: "older",
      });
    }
    return batches();
  });
  render(component());
  expect(
    mocks.query.mock.calls.some(([name]) =>
      name.endsWith(":pageBatchRevisions"),
    ),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Packing history" }));
  await screen.findByText(/Revision 2/);
  const history = screen
    .getByRole("button", { name: "Packing history" })
    .closest("div")!;
  const historyNext = Array.from(history.querySelectorAll("button")).find(
    (button) => button.getAttribute("aria-label") === "Next page",
  )!;
  fireEvent.click(historyNext);
  await screen.findByText(/Revision 1/);
  expect(window.location.pathname).toContain("/en/");
  expect(window.location.search).toBe("?filter=keep");
  expect(window.location.hash).toBe("#history");
  expect(
    mocks.query.mock.calls.some(([name]) => name.endsWith(":getBatch")),
  ).toBe(false);
});
