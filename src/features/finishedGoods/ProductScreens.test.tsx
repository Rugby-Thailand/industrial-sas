import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { messagesFor } from "@/i18n/messages";
import type * as ScanContinuationModule from "@/hooks/useScanContinuation";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import {
  batchTestResponse,
  catalogueTestResponse,
} from "@tests/fixtures/paginationTestAdapter";
import { ConvexError } from "convex/values";
import { NextIntlClientProvider } from "next-intl";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReturnType,
} from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";

const mocks = vi.hoisted(() => ({
  canManage: true,
  canReadCustomers: false,
  authLoaded: true,
  actorId: "user-a",
  warehouseId: "warehouse-a",
  extraWarehouses: [] as { id: string; code: string; name: string }[],
  selectWarehouse: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  save: vi.fn<
    (
      args: FunctionArgs<typeof fgRefs.saveProduct>,
    ) => Promise<FunctionReturnType<typeof fgRefs.saveProduct>>
  >(),
  pallet:
    vi.fn<
      (
        args: FunctionArgs<typeof fgRefs.createPallet>,
      ) => Promise<FunctionReturnType<typeof fgRefs.createPallet>>
    >(),
  query: vi.fn<(name: string, args?: unknown) => unknown>(),
}));
vi.mock("@clerk/nextjs", async (importOriginal) => {
  const actual = await importOriginal<typeof ClerkModule>();
  return {
    ...actual,
    useAuth: () => ({ isLoaded: mocks.authLoaded, userId: mocks.actorId }),
  };
});
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceModule>();
  return {
    ...actual,
    useWorkspace: () => ({
      ...finishedGoodsWorkspace,
      warehouses: [
        ...finishedGoodsWorkspace.warehouses,
        ...mocks.extraWarehouses,
      ],
      selectWarehouse: mocks.selectWarehouse,
      navigationPermissions: [
        ...(mocks.canManage
          ? finishedGoodsWorkspace.navigationPermissions
          : ["masterData.storageLayout.read"]),
        ...(mocks.canReadCustomers ? ["masterData.customer.read"] : []),
      ],
    }),
  };
});
vi.mock("@/hooks/useScanContinuation", async (importOriginal) => ({
  ...(await importOriginal<typeof ScanContinuationModule>()),
  useDebouncedSearch: (value: string) => value,
}));
vi.mock("convex/react", () => {
  const convex = {
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(ref).endsWith(":saveProduct")
        ? Object.assign(mocks.save, { withOptimisticUpdate: () => mocks.save })
        : mocks.pallet,
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      catalogueTestResponse(
        getFunctionName(ref),
        args,
        batchTestResponse(
          getFunctionName(ref),
          mocks.query(
            /:(pageProductBatches|pageLegacyUnits|productSummary)$/.test(
              getFunctionName(ref),
            )
              ? "finishedGoods/batches:listProductBatches"
              : getFunctionName(ref),
            args,
          ),
        ),
      ),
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
    children(mocks.warehouseId),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption, selectedLabel } from "@tests/fixtures/select-control";
import {
  finishedGoodsWorkspace,
  measuredPalletDetail,
  reservedPalletDetail,
  createdPalletOutcome,
  finishedGoodProduct,
  finishedGoodsList,
  querySuccess,
  savedProductOutcome,
  writeFailure,
} from "@tests/fixtures/finished-goods-ui";
import { FinishedGoodsCatalogue, ProductScreen } from "./ProductScreens";
import { ProductBatches } from "./ProductBatches";

async function chooseStatus(label: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Filters(?: \(|$)/ }));
  const dialog = screen.getByRole("dialog");
  const status = within(dialog).getByRole("group", { name: "Status" });
  for (const option of within(status).getAllByRole("checkbox")) {
    if ((option as HTMLInputElement).checked) fireEvent.click(option);
  }
  fireEvent.click(within(status).getByRole("checkbox", { name: label }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
  await screen.findByRole("button", { name: `Edit Status: ${label}` });
}
const renderProduct = (productId?: string) =>
  renderWithIntl(<ProductScreen {...(productId ? { productId } : {})} />, {
    locale: "en",
    workspace: false,
  });
const draftKey = "fg-product:user-a:warehouse-a:new";
function fillValidProduct() {
  fireEvent.change(screen.getByRole("textbox", { name: "SKU" }), {
    target: { value: "FG-001" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "Packaging cartons" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Counting unit" }), {
    target: { value: "pieces" },
  });
}
function submitProduct() {
  const form = screen.getByRole("textbox", { name: "SKU" }).closest("form");
  if (!form) throw new Error("Product form missing");
  fireEvent.submit(form);
}
const storedDraft = {
  sku: "LOCAL-01",
  name: "Recovered cartons",
  unit: "pieces",
  storageFormat: "PALLET",
  defaultQuantity: "125",
  storageCondition: "ANY",
  notes: "Keep dry",
  customerReference: "",
  productReference: "",
};

beforeEach(() => {
  clearCursorPositions();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  mocks.canManage = true;
  mocks.canReadCustomers = false;
  mocks.extraWarehouses = [];
  mocks.authLoaded = true;
  mocks.actorId = "user-a";
  mocks.warehouseId = "warehouse-a";
  mocks.selectWarehouse.mockReset();
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.save.mockReset().mockResolvedValue(savedProductOutcome);
  mocks.pallet.mockReset().mockResolvedValue(createdPalletOutcome);
  mocks.query.mockReset().mockImplementation((name) =>
    name.endsWith(":listProductBatches")
      ? querySuccess({ batches: [], legacyUnits: [] })
      : name.endsWith(":getProduct")
        ? querySuccess(finishedGoodProduct)
        : name.endsWith(":getPallet")
          ? querySuccess({
              ...measuredPalletDetail,
              pallet: {
                ...measuredPalletDetail.pallet,
                _id: "pallet-original",
              },
            })
          : querySuccess(finishedGoodsList),
  );
});

it("opens collapsed storage requirements when the write reports an invalid storage field", async () => {
  mocks.save.mockResolvedValueOnce(
    writeFailure("FIELD_INVALID", "storageCondition"),
  );
  renderProduct();
  fillValidProduct();
  const disclosure = screen
    .getByText("Storage requirements")
    .closest("details");
  expect(disclosure).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "Next: Packing" }));
  await waitFor(() => expect(disclosure).toHaveAttribute("open"));
  const condition = screen.getByRole("combobox", { name: "Storage condition" });
  expect(condition).toHaveAttribute("aria-invalid", "true");
  expect(condition).toHaveAccessibleDescription(/Enter valid values/);
  await waitFor(() => expect(condition).toHaveFocus());
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue("FG-001");
  expect(mocks.replace).not.toHaveBeenCalled();
});

it("marks and focuses the linked customer selector the write refused", async () => {
  mocks.canReadCustomers = true;
  const fallback = mocks.query.getMockImplementation()!;
  mocks.query.mockImplementation((name, args) =>
    name.endsWith(":searchCustomerOptions")
      ? querySuccess({ items: [], hasMore: false })
      : fallback(name, args),
  );
  mocks.save.mockResolvedValueOnce(writeFailure("FIELD_INVALID", "customerId"));
  renderProduct("product-a");
  const disclosure = screen
    .getByText(/^References \(optional\)/)
    .closest("details");
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() => expect(disclosure).toHaveAttribute("open"));
  const customer = screen.getByRole("combobox", { name: "Customer" });
  expect(customer).toHaveAttribute("aria-invalid", "true");
  expect(customer).toHaveAccessibleDescription(/Enter valid values/);
  await waitFor(() => expect(customer).toHaveFocus());
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});

it.each([
  ["focuses it once its options finish loading", false],
  ["keeps a control the person chose while it loaded", true],
])(
  "a customer refusal that arrives while the selector is loading %s",
  async (_title, moveFocus) => {
    mocks.canReadCustomers = true;
    let customersLoaded = false;
    const fallback = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((name, args) =>
      name.endsWith(":searchCustomerOptions")
        ? customersLoaded
          ? querySuccess({ items: [], hasMore: false })
          : undefined
        : fallback(name, args),
    );
    mocks.save.mockResolvedValueOnce(
      writeFailure("FIELD_INVALID", "customerId"),
    );
    const view = renderWithIntl(<ProductScreen productId="product-a" />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    const customer = await screen.findByRole("combobox", { name: "Customer" });
    await waitFor(() =>
      expect(customer).toHaveAttribute("aria-invalid", "true"),
    );
    // The refusal precedes the options: the selector is still disabled.
    expect(customer).toBeDisabled();
    expect(customer).not.toHaveFocus();
    const notes = screen.getByRole("textbox", { name: "Customer reference" });
    if (moveFocus) act(() => notes.focus());
    customersLoaded = true;
    view.rerender(<ProductScreen productId="product-a" />);
    await waitFor(() => expect(customer).toBeEnabled());
    if (moveFocus) expect(notes).toHaveFocus();
    else expect(customer).toHaveFocus();
    // One-shot: a later render never takes focus back.
    act(() => notes.focus());
    view.rerender(<ProductScreen productId="product-a" />);
    expect(notes).toHaveFocus();
  },
);

it("keeps a customer refusal in the form notice when the selector is not available", async () => {
  mocks.save.mockResolvedValueOnce(writeFailure("FIELD_INVALID", "customerId"));
  renderProduct("product-a");
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /Enter valid values/,
  );
  expect(screen.queryByRole("combobox", { name: "Customer" })).toBeNull();
});

it("reveals catalogue calculation scope without hiding the warehouse totals", () => {
  renderWithIntl(<FinishedGoodsCatalogue />, {
    locale: "en",
    workspace: false,
  });
  expect(screen.getByText("Stored units")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "About warehouse totals" }),
  );
  expect(
    within(
      screen.getByRole("dialog", { name: "About warehouse totals" }),
    ).getByText(/Totals cover the selected warehouse/),
  ).toBeVisible();
  expect(screen.getByText("Stored units")).toBeVisible();
  expect(mocks.save).not.toHaveBeenCalled();
});

describe("finished good creation", () => {
  it.each([
    ["en", "AMBIENT", "Ambient"],
    ["th", "AMBIENT", "อุณหภูมิห้อง"],
    ["en", "KEEP_UPRIGHT", "KEEP_UPRIGHT"],
  ] as const)(
    "displays and preserves %s storage condition %s",
    async (locale, condition, label) => {
      const fallback = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation((name, args) =>
        name.endsWith(":getProduct")
          ? querySuccess({
              ...finishedGoodProduct,
              storageCondition: condition,
            })
          : fallback(name, args),
      );
      renderWithIntl(<ProductScreen productId="product-a" />, {
        locale,
        workspace: false,
      });
      expect(
        screen.getByRole("combobox", {
          name: locale === "en" ? "Storage condition" : "เงื่อนไขการจัดเก็บ",
        }),
      ).toHaveTextContent(label);
      fireEvent.click(
        screen.getByRole("button", {
          name: locale === "en" ? "Save product details" : "บันทึกข้อมูลสินค้า",
        }),
      );
      await waitFor(() =>
        expect(mocks.save).toHaveBeenCalledWith(
          expect.objectContaining({ storageCondition: condition }),
        ),
      );
    },
  );

  it("saves product edits before packing without creating a spare pallet", async () => {
    renderProduct("product-a");
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Edited packing product" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Prepare more goods" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        expect.stringMatching(
          /^\/finished-goods\/products\/product-a\/packing\?draft=[0-9a-f-]+$/,
        ),
      ),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: "product-a",
        name: "Edited packing product",
        draft: false,
      }),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });

  it("saves an existing finished good without adding pallets", async () => {
    renderProduct("product-a");
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Renamed finished good" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/finished-goods"),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: "product-a",
        name: "Renamed finished good",
        draft: false,
      }),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });

  it("saves a product and opens packing without creating physical pallets", async () => {
    renderProduct();
    fillValidProduct();
    fireEvent.click(screen.getByRole("button", { name: "Next: Packing" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/products/product-a/packing",
      ),
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        warehouseId: "warehouse-a",
        sku: "FG-001",
        name: "Packaging cartons",
        unit: "pieces",
        draft: false,
      }),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
    expect(localStorage.getItem(draftKey)).toBeNull();
  });

  it("saves an incomplete draft without creating a physical pallet", async () => {
    renderProduct();
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Unfinished product" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/finished-goods"),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        sku: "",
        name: "Unfinished product",
        draft: true,
      }),
    );
    expect(mocks.save.mock.calls[0]?.[0]).not.toHaveProperty("defaultQuantity");
    expect(mocks.pallet).not.toHaveBeenCalled();
  });

  it.each(["SKU", "Product name", "Counting unit"])(
    "rejects an empty %s before writes",
    async (field) => {
      renderProduct();
      fillValidProduct();
      fireEvent.change(screen.getByRole("textbox", { name: field }), {
        target: { value: "" },
      });
      submitProduct();
      expect(await screen.findByRole("alert")).toBeVisible();
      const input = screen.getByRole("textbox", { name: field });
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByTestId("error-summary")).not.toBeInTheDocument();
      expect(mocks.save).not.toHaveBeenCalled();
    },
  );

  it("summarizes two empty required fields at their inputs and keeps entered values", () => {
    renderProduct();
    const sku = screen.getByRole("textbox", { name: "SKU" });
    const name = screen.getByRole("textbox", { name: "Product name" });
    const unit = screen.getByRole("textbox", { name: "Counting unit" });
    fireEvent.change(name, { target: { value: "Packaging cartons" } });
    fireEvent.change(unit, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Next: Packing" }));
    const summary = screen.getByTestId("error-summary");
    expect(summary).toHaveFocus();
    expect(summary).toHaveAccessibleName("Check 2 fields before continuing");
    expect(within(summary).getAllByRole("button")).toHaveLength(2);
    expect(sku).toHaveAccessibleDescription("Enter a SKU.");
    expect(unit).toHaveAccessibleDescription("Enter a counting unit.");
    // The focused summary announces; inline messages only describe inputs.
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    expect(sku).toHaveAttribute("aria-invalid", "true");
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(name).toHaveValue("Packaging cartons");
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(within(summary).getByRole("button", { name: /^SKU:/ }));
    expect(sku).toHaveFocus();
    fireEvent.change(sku, { target: { value: "FG-001" } });
    expect(sku).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByTestId("error-summary")).not.toBeInTheDocument();
    expect(unit).toHaveAccessibleDescription("Enter a counting unit.");
    // One remaining error, no summary: it is announced again.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a counting unit.",
    );
  });

  it("retains entered values and allows retry after mutation rejection", async () => {
    mocks.save.mockRejectedValueOnce(new Error("Connection lost"));
    renderProduct();
    fillValidProduct();
    submitProduct();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Product name" })).toHaveValue(
      "Packaging cartons",
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
    submitProduct();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/products/product-a/packing",
      ),
    );
    expect(mocks.save.mock.calls[0]?.[0].requestId).toBe(
      mocks.save.mock.calls[1]?.[0].requestId,
    );
  });

  it("shows duplicate-SKU feedback for the actual backend DUPLICATE_KEY refusal", async () => {
    mocks.save.mockResolvedValue(writeFailure("DUPLICATE_KEY", "sku"));
    renderProduct();
    fillValidProduct();
    submitProduct();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /SKU.*already exists/i,
    );
    const sku = screen.getByRole("textbox", { name: "SKU" });
    expect(sku).toHaveAccessibleDescription(/SKU.*already exists/i);
    await waitFor(() => expect(sku).toHaveFocus());
    expect(sku).toHaveValue("FG-001");
    expect(mocks.pallet).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Open existing product" }),
    ).toHaveAttribute("href", "/finished-goods/products/product-a");
  });

  it("continues an already saved product recovered from a local draft without creating pallets", async () => {
    localStorage.setItem(
      draftKey,
      JSON.stringify({ ...storedDraft, savedProductId: "product-a" }),
    );
    renderProduct();
    submitProduct();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/products/product-a/packing",
      ),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ productId: "product-a", sku: "LOCAL-01" }),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });

  it("restores local work after refresh and warns before discarding it", () => {
    localStorage.setItem(draftKey, JSON.stringify(storedDraft));
    renderProduct();
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue(
      "LOCAL-01",
    );
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("dialog", { name: "Discard unsaved changes?" }),
    ).toBeVisible();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("retains valid fields and recovers safely from malformed optional local draft values", () => {
    localStorage.setItem(
      draftKey,
      JSON.stringify({
        ...storedDraft,
        unit: null,
        notes: {},
        storageFormat: "UNKNOWN",
      }),
    );
    expect(() => renderProduct()).not.toThrow();
    expect(
      screen.getByRole("textbox", { name: "Counting unit" }),
    ).not.toHaveValue("[object Object]");
    expect(screen.getByRole("textbox", { name: "Storage notes" })).toHaveValue(
      "",
    );
    expect(
      screen.queryByRole("combobox", { name: "Storage format" }),
    ).not.toBeInTheDocument();
  });

  it("ignores invalid JSON drafts", () => {
    localStorage.setItem(draftKey, "{unfinished");
    renderProduct();
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue("");
  });

  it("keeps editing or explicitly discards unsaved work", () => {
    renderProduct();
    fillValidProduct();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue editing" }));
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue("FG-001");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(localStorage.getItem(draftKey)).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith("/finished-goods");
  });

  it("repeated product detail edits never submit packing settings or create storage units", async () => {
    renderProduct("product-a");
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Storage format" }),
    ).not.toBeInTheDocument();
    for (const name of ["First edit", "Second edit"]) {
      fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
        target: { value: name },
      });
      submitProduct();
      await waitFor(() =>
        expect(mocks.save).toHaveBeenLastCalledWith(
          expect.objectContaining({
            productId: "product-a",
            name,
            draft: false,
          }),
        ),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Save product details" }),
        ).toBeEnabled(),
      );
    }
    for (const [payload] of mocks.save.mock.calls) {
      expect(payload).not.toHaveProperty("defaultQuantity");
      expect(payload).not.toHaveProperty("storageFormat");
    }
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(mocks.pallet).not.toHaveBeenCalled();
  });
});

describe("returning to an existing measurement", () => {
  it("resumes the original pallet after saving product edits without creating another pallet", async () => {
    renderWithIntl(
      <ProductScreen productId="product-a" resumePalletId="pallet-original" />,
      { locale: "en", workspace: false },
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Updated cartons" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Return to measurement" }),
    );
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/pallets/pallet-original/measure",
      ),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: "product-a",
        name: "Updated cartons",
        draft: false,
      }),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });

  it("validates an active product's resumed Save product details before its non-draft write", async () => {
    renderWithIntl(
      <ProductScreen productId="product-a" resumePalletId="pallet-original" />,
      { locale: "en", workspace: false },
    );
    const sku = screen.getByRole("textbox", { name: "SKU" });
    const name = screen.getByRole("textbox", { name: "Product name" });
    fireEvent.change(sku, { target: { value: "" } });
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    expect(screen.getByTestId("error-summary")).toHaveFocus();
    expect(sku).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.change(sku, { target: { value: "FG-001" } });
    fireEvent.change(name, { target: { value: "Updated cartons" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Updated cartons", draft: false }),
      ),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });
});

describe("resume context validation", () => {
  it.each(["wrong-product", "RESERVED", "STORED"])(
    "does not use an invalid %s pallet as a resume target",
    (caseName) => {
      const invalid =
        caseName === "wrong-product"
          ? {
              ...measuredPalletDetail,
              pallet: {
                ...measuredPalletDetail.pallet,
                productId: "product-other",
              },
              product: { ...finishedGoodProduct, _id: "product-other" },
            }
          : {
              ...reservedPalletDetail,
              pallet: {
                ...reservedPalletDetail.pallet,
                status:
                  caseName === "RESERVED"
                    ? ("RESERVED" as const)
                    : ("STORED" as const),
              },
            };
      mocks.query.mockImplementation((name) =>
        name.endsWith(":listProductBatches")
          ? querySuccess({ batches: [], legacyUnits: [] })
          : name.endsWith(":getProduct")
            ? querySuccess(finishedGoodProduct)
            : name.endsWith(":getPallet")
              ? querySuccess(invalid)
              : querySuccess(finishedGoodsList),
      );
      renderWithIntl(
        <ProductScreen productId="product-a" resumePalletId="pallet-a" />,
        { locale: "en", workspace: false },
      );
      expect(
        screen.queryByRole("button", { name: "Return to measurement" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Add pallet & measure" }),
      ).not.toBeInTheDocument();
      expect(mocks.save).not.toHaveBeenCalled();
      expect(mocks.pallet).not.toHaveBeenCalled();
    },
  );
});

describe("product authorization", () => {
  it("keeps the authorization request id visible when product access is denied", () => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getProduct")
        ? {
            ok: false,
            requestId: "req_product_denied",
            denial: {
              kind: "AUTHORIZATION_DENIED",
              code: "FORBIDDEN",
              requestId: "req_product_denied",
              message: "Access denied",
            },
          }
        : querySuccess(finishedGoodsList),
    );

    renderWithIntl(<ProductScreen productId="product-a" />, {
      locale: "en",
      workspace: false,
    });

    expect(screen.getByRole("alert")).toHaveTextContent("req_product_denied");
  });
});

describe("read-only product access", () => {
  beforeEach(() => {
    clearCursorPositions();
    mocks.canManage = false;
  });
  it("shows the catalogue without offering creation", () => {
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    const search = screen.getByRole("textbox", {
      name: "Search finished goods",
    });
    const access = screen.getByText("View-only access");
    expect(search.compareDocumentPosition(access)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Add finished good" }),
    ).not.toBeInTheDocument();
  });
  it("keeps empty catalogue read-only", () => {
    mocks.query.mockReturnValue(querySuccess({ products: [], pallets: [] }));
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(
      screen.queryByRole("link", { name: "Create product" }),
    ).not.toBeInTheDocument();
  });
  it("gates a direct new-product URL", () => {
    renderProduct();
    expect(
      screen.queryByRole("textbox", { name: "SKU" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Next: Packing" }),
    ).not.toBeInTheDocument();
  });
  it("retains readable product values but cannot save or create a pallet", () => {
    renderProduct("product-a");
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue("FG-001");
    expect(
      screen.getByRole("textbox", { name: "Product name" }),
    ).toBeDisabled();
    const add = screen.queryByRole("button", { name: "Prepare more goods" });
    if (add) expect(add).toBeDisabled();
    submitProduct();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.pallet).not.toHaveBeenCalled();
  });
  it("updates read-only product fields while retaining the open batch view", async () => {
    const product = <ProductScreen productId="product-a" />;
    let saved = finishedGoodProduct;
    const batch = {
      _id: "batch-view",
      totalQuantity: 50,
      storageFormat: "BOX",
      status: "CREATED",
      lot: "LOT-1",
    };
    const units = [
      {
        ...measuredPalletDetail.pallet,
        status: "STORED",
        productId: finishedGoodProduct._id,
      },
    ];
    const original = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((endpoint, args) => {
      if (endpoint.endsWith(":getProduct")) return querySuccess(saved);
      if (endpoint.endsWith("batchManagement:get"))
        return querySuccess({ batch, units, product: saved });
      if (endpoint.endsWith(":listProductBatches"))
        return querySuccess({
          batches: [{ batch, units, history: [], editable: false }],
          legacyUnits: [],
        });
      return original(endpoint, args);
    });
    const view = renderWithIntl(product, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const name = screen.getByRole("textbox", { name: "Product name" });
    expect(name).toHaveValue(finishedGoodProduct.name);
    fireEvent.click(screen.getByRole("button", { name: /^View storage/ }));
    const dialog = await screen.findByRole("dialog", {}, { timeout: 5000 });
    saved = {
      ...saved,
      name: "Updated product",
      updatedAt: saved.updatedAt + 1,
    };
    view.rerender(<ProductScreen productId="product-a" />);
    expect(name).toHaveValue("Updated product");
    expect(name).toBeDisabled();
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("restores product drafts on a live edit grant and shows saved values after revocation", () => {
    const productDraftKey = "fg-product:user-a:warehouse-a:product-a";
    localStorage.setItem(productDraftKey, JSON.stringify(storedDraft));
    const product = () => <ProductScreen productId="product-a" />;
    const view = renderWithIntl(product(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const name = () => screen.getByRole("textbox", { name: "Product name" });
    expect(name()).toBeDisabled();
    expect(name()).toHaveValue(finishedGoodProduct.name);

    mocks.canManage = true;
    view.rerender(product());
    expect(name()).toBeEnabled();
    expect(name()).toHaveValue(storedDraft.name);

    mocks.canManage = false;
    view.rerender(product());
    expect(name()).toBeDisabled();
    expect(name()).toHaveValue(finishedGoodProduct.name);
    expect(localStorage.getItem(productDraftKey)).toBe(
      JSON.stringify(storedDraft),
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("product async save safety", () => {
  it("protects edits while a save is in progress", async () => {
    let finish:
      | ((value: FunctionReturnType<typeof fgRefs.saveProduct>) => void)
      | undefined;
    mocks.save.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderProduct();
    fillValidProduct();
    submitProduct();
    expect(
      screen.getByRole("textbox", { name: "Product name" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("combobox", { name: "Storage condition" }),
    ).toBeDisabled();
    await act(async () => {
      finish?.(savedProductOutcome);
    });
  });

  it("retains the product request identity across refresh after an uncertain save without adding pallets", async () => {
    mocks.save.mockRejectedValueOnce(
      new Error("Response lost after server committed"),
    );
    const first = renderProduct();
    fillValidProduct();
    submitProduct();
    expect(await screen.findByRole("alert")).toBeVisible();
    const firstRequest = mocks.save.mock.calls[0]?.[0].requestId;
    expect(firstRequest).toBeTruthy();
    first.unmount();
    renderProduct();
    submitProduct();
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0].requestId).toBe(firstRequest);
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/products/product-a/packing",
      ),
    );
    expect(mocks.pallet).not.toHaveBeenCalled();
  });
});

describe("finished goods catalogue", () => {
  const renderCatalogue = () =>
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
  it("restores search, status, tab and table layout after returning to the catalogue", async () => {
    const first = renderCatalogue();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "Packaging cartons" } },
    );
    await chooseStatus("Awaiting measurement");
    first.unmount();
    renderCatalogue();
    expect(
      screen.getByRole("textbox", { name: "Search finished goods" }),
    ).toHaveValue("Packaging cartons");
    expect(
      screen.getByRole("button", { name: "Storage units" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Table view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", {
        name: "Edit Status: Awaiting measurement",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
  });

  it("keeps catalogue context separate for each actor and warehouse", () => {
    const element = () => (
      <NextIntlClientProvider
        locale="en"
        messages={messagesFor("en")}
        timeZone="Asia/Bangkok"
      >
        <FinishedGoodsCatalogue />
      </NextIntlClientProvider>
    );
    const view = render(element());
    const search = () =>
      screen.getByRole("textbox", { name: "Search finished goods" });
    fireEvent.change(search(), { target: { value: "Actor A warehouse A" } });
    mocks.actorId = "user-b";
    view.rerender(element());
    expect(search()).toHaveValue("");
    fireEvent.change(search(), { target: { value: "Actor B warehouse A" } });
    mocks.warehouseId = "warehouse-b";
    view.rerender(element());
    expect(search()).toHaveValue("");
    fireEvent.change(search(), { target: { value: "Actor B warehouse B" } });
    mocks.warehouseId = "warehouse-a";
    view.rerender(element());
    expect(search()).toHaveValue("Actor B warehouse A");
    mocks.actorId = "user-a";
    view.rerender(element());
    expect(search()).toHaveValue("Actor A warehouse A");
    mocks.authLoaded = false;
    view.rerender(element());
    expect(
      screen.queryByRole("textbox", { name: "Search finished goods" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    "{broken",
    "null",
    "[]",
    JSON.stringify({
      tab: "unknown",
      search: 42,
      status: "STORED",
      layout: "unknown",
    }),
  ])("recovers invalid saved catalogue context %s", (saved) => {
    localStorage.setItem("fg-catalogue:user-a:warehouse-a", saved);
    renderCatalogue();
    expect(
      screen.getByRole("textbox", { name: "Search finished goods" }),
    ).toHaveValue("");
    expect(screen.getByRole("button", { name: "Products" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Table view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.queryByRole("button", { name: /^Remove filter Status/ }),
    ).not.toBeInTheDocument();
  });

  it("persists cleared filters while preserving the chosen tab and layout", async () => {
    const first = renderCatalogue();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    await chooseStatus("Stored");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      {
        target: { value: "No such unit" },
      },
    );
    // Clear filters keeps the search; its own action clears it separately.
    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter Status" }),
    );
    first.unmount();
    renderCatalogue();
    expect(
      screen.getByRole("textbox", { name: "Search finished goods" }),
    ).toHaveValue("No such unit");
    expect(
      screen.queryByRole("button", { name: /^Remove filter Status/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      screen.getByRole("button", { name: "Storage units" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
  });

  it("restores the same view when the catalogue is reopened in Thai", () => {
    const first = renderCatalogue();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "Packaging cartons" } },
    );
    first.unmount();
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "th",
      workspace: false,
    });
    expect(
      screen.getByRole("textbox", { name: "ค้นหาสินค้าสำเร็จรูป" }),
    ).toHaveValue("Packaging cartons");
    expect(
      screen.getByRole("table", { name: "ตารางหน่วยจัดเก็บ" }),
    ).toBeVisible();
  });

  it("continues filtering when browser storage cannot be read or written", () => {
    const read = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("Storage unavailable");
      });
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("Storage unavailable");
      });
    try {
      renderCatalogue();
      fireEvent.change(
        screen.getByRole("textbox", { name: "Search finished goods" }),
        {
          target: { value: "No such unit" },
        },
      );
      expect(
        screen.getByRole("heading", { name: "No matching records" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Clear filters" }),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(
        screen.getByRole("link", { name: "Packaging cartons" }),
      ).toBeVisible();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("shows a useful empty state and creation link", () => {
    mocks.query.mockReturnValue(querySuccess({ products: [], pallets: [] }));
    renderCatalogue();
    expect(
      screen.getByRole("heading", {
        name: "Your first finished good starts here",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Create product" }),
    ).toHaveAttribute("href", "/finished-goods/new");
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    expect(
      screen.getByRole("heading", { name: "No storage units yet" }),
    ).toBeVisible();
  });

  it("opens existing products from the empty storage units tab even with a previous product filter", async () => {
    mocks.query.mockReturnValue(
      querySuccess({ ...finishedGoodsList, pallets: [] }),
    );
    renderCatalogue();
    await chooseStatus("Draft");
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare from a product" }),
    );
    expect(screen.getByRole("button", { name: "Products" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toHaveAttribute("href", "/finished-goods/products/product-a");
  });

  it("filters product names and statuses and can clear no-match results", async () => {
    renderCatalogue();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "not found" } },
    );
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    expect(screen.getByText("Try a different search term.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toBeVisible();
    await chooseStatus("Draft");
    expect(
      screen.getByText("Remove a condition to broaden the results."),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    await chooseStatus("Ready");
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toBeVisible();
  });

  it("finds a pallet by its product name and sends unmeasured pallets to scanning", () => {
    renderCatalogue();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "Packaging cartons" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    const name = screen.getByRole("heading", { name: "Packaging cartons" });
    const card = name.closest("article");
    if (!card) throw new Error("Pallet card missing");
    expect(
      within(card).getByRole("link", { name: "Scan Packages P-001" }),
    ).toHaveAttribute("href", "/finished-goods/packages/scan?unitId=pallet-a");
    expect(within(card).getByRole("link", { name: "P-001" })).toHaveAttribute(
      "href",
      "/finished-goods/pallets/pallet-a",
    );
  });
});

describe("draft privacy on shared warehouse devices", () => {
  it("remounts when the signed-in actor changes and restores only that actor's draft", () => {
    const element = () => (
      <NextIntlClientProvider
        locale="en"
        messages={messagesFor("en")}
        timeZone="Asia/Bangkok"
      >
        <ProductScreen />
      </NextIntlClientProvider>
    );
    const view = render(element());
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Actor A private draft" },
    });
    mocks.actorId = "user-b";
    view.rerender(element());
    expect(screen.getByRole("textbox", { name: "Product name" })).toHaveValue(
      "",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Actor B private draft" },
    });
    mocks.actorId = "user-a";
    view.rerender(element());
    expect(screen.getByRole("textbox", { name: "Product name" })).toHaveValue(
      "Actor A private draft",
    );
  });
  it("ignores legacy drafts without an owner and waits for a known signed-in actor", () => {
    localStorage.setItem(
      "fg-product:warehouse-a:new",
      JSON.stringify(storedDraft),
    );
    mocks.authLoaded = false;
    const pending = renderProduct();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(
      screen.queryByRole("textbox", { name: "SKU" }),
    ).not.toBeInTheDocument();
    pending.unmount();
    mocks.authLoaded = true;
    renderProduct();
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue("");
  });
  it("does not reuse another actor's uncertain command for identical product input", async () => {
    mocks.save.mockRejectedValue(new Error("Connection lost"));
    const first = renderProduct();
    fillValidProduct();
    submitProduct();
    await screen.findByRole("alert");
    const firstRequest = mocks.save.mock.calls[0]?.[0].requestId;
    first.unmount();
    mocks.actorId = "user-b";
    renderProduct();
    fillValidProduct();
    submitProduct();
    await screen.findByRole("alert");
    expect(mocks.save.mock.calls[1]?.[0].requestId).not.toBe(firstRequest);
  });
});

it("shows the actual structured Convex error instead of treating its wrapper message as a code", async () => {
  mocks.save.mockRejectedValue(
    new ConvexError({ code: "CAPACITY_DATA_LIMIT" }),
  );
  renderProduct();
  fillValidProduct();
  submitProduct();
  expect(await screen.findByRole("alert")).toHaveTextContent(/too many|limit/i);
  expect(mocks.pallet).not.toHaveBeenCalled();
});

it("can save a product when storage is blocked", async () => {
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
  try {
    renderProduct();
    fillValidProduct();
    submitProduct();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/products/product-a/packing",
      ),
    );
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.pallet).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
    write.mockRestore();
    remove.mockRestore();
  }
});

describe("catalogue table view", () => {
  it("switches layouts and keeps search, pallet navigation and empty states working", () => {
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    const table = screen.getByRole("table", { name: "Finished goods table" });
    expect(
      within(table).getByRole("link", {
        name: "Packaging cartons",
      }),
    ).toHaveAttribute("href", "/finished-goods/products/product-a");
    expect(
      within(table).getByRole("link", { name: "Edit FG-001" }),
    ).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "missing-sku" } },
    );
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("table")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
    expect(
      within(screen.getByRole("table")).getByRole("link", {
        name: finishedGoodsList.pallets[0]!.code,
      }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/finished-goods/pallets/"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("offers view links instead of edit actions to read-only users", () => {
    mocks.canManage = false;
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(
      screen.queryByRole("link", { name: "Edit FG-001" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View FG-001" })).toHaveAttribute(
      "href",
      "/finished-goods/products/product-a",
    );
  });
});

describe("pallet relocation in catalogue", () => {
  it("shows moving pallets separately from stored stock in cards, tables and filters", async () => {
    const pallet = finishedGoodsList.pallets[0]!;
    mocks.query.mockReturnValue(
      querySuccess({
        ...finishedGoodsList,
        pallets: [{ ...pallet, status: "STORED", moveStatus: "IN_TRANSIT" }],
      }),
    );
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByText("Moving units: 1")).toBeVisible();
    expect(screen.getByText("Stored units").parentElement).toHaveTextContent(
      "Stored units0",
    );
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    expect(screen.getByText("Moving", { exact: true })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(within(screen.getByRole("table")).getByText("Moving")).toBeVisible();
    await chooseStatus("Stored");
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    await chooseStatus("Moving");
    expect(screen.getByRole("table")).toBeVisible();
  });
});

describe("product quantity and recorded pallet count", () => {
  it("separates the saved total from the default quantity in cards and tables", () => {
    const product = {
      ...finishedGoodsList.products[0]!,
      defaultQuantity: 50,
      unit: "pieces",
    };
    const pallet = finishedGoodsList.pallets[0]!;
    mocks.query.mockReturnValue(
      querySuccess({
        products: [product],
        pallets: Array.from({ length: 4 }, (_, i) => ({
          ...pallet,
          _id: `pallet-${i}`,
          productId: product._id,
          quantity: 100,
        })),
      }),
    );
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    expect(
      screen.getByText("Total in storage units: 400 pieces"),
    ).toBeVisible();
    expect(screen.getByText("4 pallets")).toBeVisible();
    expect(
      screen.queryByText("Default per storage unit: 50 pieces"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(
      within(screen.getByRole("table")).getByText("400 pieces"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("table")).queryByText("Default: 50 pieces"),
    ).not.toBeInTheDocument();
  });
  it("shows 100 pieces and two pallets when two 50-piece pallets are recorded", () => {
    const product = {
      ...finishedGoodsList.products[0]!,
      defaultQuantity: 100,
      unit: "pieces",
    };
    const pallet = finishedGoodsList.pallets[0]!;
    mocks.query.mockReturnValue(
      querySuccess({
        products: [product],
        pallets: [
          { ...pallet, _id: "pallet-1", productId: product._id, quantity: 50 },
          { ...pallet, _id: "pallet-2", productId: product._id, quantity: 50 },
        ],
      }),
    );
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    expect(
      screen.getByText("Total in storage units: 100 pieces"),
    ).toBeVisible();
    expect(screen.getByText("2 pallets")).toBeVisible();
  });
});

describe("preparation batches and legacy review", () => {
  const renderBatches = (value: unknown, locale: "en" | "th" = "en") => {
    mocks.query.mockReturnValue(querySuccess(value));
    return renderWithIntl(
      <ProductBatches
        warehouseId="warehouse-a"
        product={finishedGoodProduct}
      />,
      { locale, workspace: false },
    );
  };
  const unit = {
    ...measuredPalletDetail.pallet,
    quantity: 50,
    storageFormat: "BOX",
    productId: finishedGoodProduct._id,
  };
  const batch = {
    _id: "batch-one",
    totalQuantity: 100,
    storageFormat: "BOX",
    status: "CREATED",
    lot: "LOT-QA",
  };
  it("separates saved batches, resumable drafts and legacy records without counting draft rows", () => {
    renderBatches({
      batches: [
        {
          batch,
          units: [unit, { ...unit, _id: "unit-2", code: "U-2" }],
          history: [],
          editable: true,
        },
        {
          batch: {
            ...batch,
            _id: "batch-draft",
            status: "DRAFT",
            totalQuantity: 900,
          },
          units: [],
          history: [],
          editable: true,
        },
      ],
      legacyUnits: [
        {
          ...unit,
          _id: "legacy-1",
          code: "OLD-1",
          quantity: 25,
          storageFormat: "OTHER",
        },
      ],
    });
    expect(
      screen.getByText(
        "Total in storage units: 125 pieces · 2 boxes · 1 storage unit",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Edit available units atch-one" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Resume draft" })).toHaveAttribute(
      "href",
      "/finished-goods/batches/batch-draft",
    );
    expect(
      screen.getByRole("heading", { name: "Legacy units — no recorded batch" }),
    ).toBeVisible();
    expect(screen.getByText("Storage unit · OLD-1")).toBeVisible();
  });
  it("reviews exact before and after totals and requires a reason before cancelling a legacy record", async () => {
    renderBatches({
      batches: [],
      legacyUnits: [unit, { ...unit, _id: "unit-2", code: "U-2" }],
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Review cancellation" })[0]!,
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("100 pieces · 2 storage units"),
    ).toBeVisible();
    expect(
      within(dialog).getByText("50 pieces · 1 storage unit"),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Confirm cancellation" }),
    ).toBeDisabled();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Cancellation reason" }),
      { target: { value: "Duplicate entered by mistake" } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm cancellation" }),
    );
    await waitFor(() =>
      expect(mocks.pallet).toHaveBeenCalledWith(
        expect.objectContaining({
          palletId: unit._id,
          expectedUpdatedAt: unit.updatedAt,
          reason: "Duplicate entered by mistake",
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
  it("protects reserved and moving records and keeps read-only batch actions hidden", () => {
    mocks.canManage = false;
    renderBatches({
      batches: [
        {
          batch,
          units: [{ ...unit, status: "STORED", moveStatus: "IN_TRANSIT" }],
          history: [],
          editable: false,
          blockedReason: "BATCH_NOT_EDITABLE",
        },
      ],
      legacyUnits: [
        { ...unit, status: "RESERVED" },
        {
          ...unit,
          _id: "moving-legacy",
          status: "STORED",
          moveStatus: "IN_TRANSIT",
        },
      ],
    });
    expect(
      screen.getByRole("button", { name: "View storage atch-one" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Edit available units atch-one" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Review cancellation" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Edit packing" }),
    ).not.toBeInTheDocument();
  });
  it("shows Thai batch counts and loads packing history on demand", async () => {
    renderBatches(
      {
        batches: [
          {
            batch,
            units: [unit],
            history: [
              {
                ...batch,
                _id: "revision-one",
                revision: 1,
                palletIds: ["old-1", "old-2"],
                packages: [{ quantity: 50 }, { quantity: 50 }],
              },
            ],
            editable: true,
          },
        ],
        legacyUnits: [],
      },
      "th",
    );
    expect(screen.getByText(/100 pieces · 1 กล่อง/)).toBeVisible();
    expect(screen.queryByText(/OTHER/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("ประวัติการแบ่งบรรจุ (1)"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ดูการจัดเก็บ atch-one" }),
    ).toBeVisible();
  });
});

describe("column filter interactions", () => {
  const catalogue = () =>
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
  it("applies and cancels header filters, shows chips and preserves filters between layouts", () => {
    catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(
      screen.getAllByRole("button", { name: /^Filter and sort/ }),
    ).toHaveLength(5);
    fireEvent.click(
      screen.getByRole("button", { name: "Filter and sort Product" }),
    );
    fireEvent.click(screen.getByText("Advanced record filter"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Product name or SKU contains" }),
      {
        target: { value: "missing" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("table")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Filter and sort Product" }),
    );
    fireEvent.click(screen.getByText("Advanced record filter"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Product name or SKU contains" }),
      {
        target: { value: "FG-001" },
      },
    );
    chooseOption("Sort by", "SKU · Descending");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      screen
        .getByRole("button", { name: "Filter and sort Product" })
        .closest("th"),
    ).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    expect(
      screen.getByRole("button", { name: "Edit Record text: FG-001" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Packaging cartons" }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter Record text" }),
    );
    expect(
      screen.queryByRole("group", { name: "Active filters" }),
    ).not.toBeInTheDocument();
    // Removing a condition keeps the column's sort.
    expect(selectedLabel("Sort order")).toBe("SKU · Descending");
  });
  it("Clear all filters keeps the search, sort, layout and the other tab", async () => {
    catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    await chooseStatus("Stored");
    fireEvent.click(screen.getByRole("button", { name: "Products" }));
    chooseOption("Sort order", "SKU · Descending");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "Packaging" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Ready" }));
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Boxes" }));
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Pallets" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Apply" }));
    // Pallets and Boxes together are one Format condition.
    expect(
      await screen.findByRole("button", { name: "Filters (2)" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(
      screen.queryByRole("group", { name: "Active filters" }),
    ).not.toBeInTheDocument();
    const saved = JSON.parse(
      new URLSearchParams(window.location.search).get("fg")!,
    );
    expect(saved).toEqual({
      layout: "cards",
      search: "Packaging",
      products: { sort: "sku:desc" },
      pallets: { statuses: ["STORED"] },
    });
  });
  it("blocks invalid quantity ranges and applies valid ranges from the shared sheet", async () => {
    catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(
      screen.getByRole("spinbutton", { name: "Quantity minimum" }),
    ).toBeDisabled();
    chooseOption("Counting unit", "pieces");
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Quantity minimum (pieces)" }),
      { target: { value: "100" } },
    );
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Quantity maximum (pieces)" }),
      { target: { value: "50" } },
    );
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Quantity maximum (pieces)" }),
      { target: { value: "500" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      await screen.findByRole("link", { name: "Packaging cartons" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Edit Quantity: 100–500 pieces",
      }),
    ).toBeVisible();
  });
  it("migrates saved view preferences and restores them from a plain catalogue link", () => {
    localStorage.setItem(
      "fg-catalogue:user-a:warehouse-a",
      JSON.stringify({
        tab: "pallets",
        layout: "table",
        search: "LOT",
        status: "AWAITING_MEASUREMENT",
      }),
    );
    const first = catalogue();
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Edit Status: Awaiting measurement",
      }),
    ).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "FG-001" } },
    );
    first.unmount();
    window.history.replaceState(null, "", "/finished-goods");
    catalogue();
    expect(
      screen.getByRole("textbox", { name: "Search finished goods" }),
    ).toHaveValue("FG-001");
  });
  it("lets Next synchronize external history updates instead of reusing its internal update markers", () => {
    window.history.replaceState(
      { __NA: true, _N: true, retained: true },
      "",
      "/finished-goods",
    );
    const push = vi.spyOn(window.history, "pushState");
    catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Card view" }));
    const data = push.mock.calls.at(-1)?.[0];
    expect(data).toMatchObject({ retained: true });
    expect(data.__NA).toBeUndefined();
    expect(data._N).toBeUndefined();
    push.mockRestore();
  });
  it("applies storage-unit dimensions and sorting after changing tabs", () => {
    catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Filter and sort Dimensions (m)" }),
    );
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Length (m) maximum" }),
      { target: { value: "0.5" } },
    );
    chooseOption("Sort by", "Length (m) · Ascending");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      screen.getByRole("heading", { name: "No matching records" }),
    ).toBeVisible();
    const saved = JSON.parse(
      new URLSearchParams(window.location.search).get("fg")!,
    );
    expect(saved.pallets.length.max).toBe("0.5");
    expect(saved.pallets.sort).toBe("length:asc");
  });
  it("restores search, sorting, tab and layout on remount and browser navigation", () => {
    window.history.replaceState(
      { retained: true },
      "",
      "/finished-goods?other=keep#records",
    );
    const view = catalogue();
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "LOT-001" } },
    );
    const saved = window.location.href;
    expect(new URL(saved).searchParams.get("other")).toBe("keep");
    expect(window.location.hash).toBe("#records");
    expect(window.history.state).toMatchObject({ retained: true });
    view.unmount();
    catalogue();
    expect(
      screen.getByRole("textbox", { name: "Search finished goods" }),
    ).toHaveValue("LOT-001");
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
    act(() => {
      window.history.replaceState(
        { fgCatalogueScope: "fg-catalogue:user-a:warehouse-a" },
        "",
        "/finished-goods",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("button", { name: "Table view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    act(() => {
      window.history.replaceState(null, "", saved);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(
      screen.getByRole("table", { name: "Storage units table" }),
    ).toBeVisible();
  });
});

describe("direct catalogue unit actions", () => {
  it.each([
    [
      "AWAITING_MEASUREMENT",
      "Scan Packages",
      "/finished-goods/packages/scan?unitId=pallet-a",
    ],
    [
      "AWAITING_PLACEMENT",
      "Choose storage",
      "/finished-goods/pallets/pallet-a/storage",
    ],
    ["RESERVED", "Continue placement", "/finished-goods/pallets/pallet-a"],
    ["STORED", "View details", "/finished-goods/pallets/pallet-a"],
  ] as const)(
    "shows the same explicit action for %s in cards and tables",
    (status, label, href) => {
      mocks.query.mockReturnValue(
        querySuccess({
          ...finishedGoodsList,
          pallets: [{ ...finishedGoodsList.pallets[0]!, status }],
        }),
      );
      renderWithIntl(<FinishedGoodsCatalogue />, {
        locale: "en",
        workspace: false,
      });
      fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
      expect(
        screen.getByRole("link", { name: `${label} P-001` }),
      ).toHaveAttribute("href", href);
      expect(screen.getByRole("link", { name: "P-001" })).toHaveAttribute(
        "href",
        "/finished-goods/pallets/pallet-a",
      );
      fireEvent.click(screen.getByRole("button", { name: "Table view" }));
      expect(
        screen.getByRole("link", { name: `${label} P-001` }),
      ).toHaveAttribute("href", href);
      expect(screen.getByRole("link", { name: "P-001" })).toHaveAttribute(
        "href",
        "/finished-goods/pallets/pallet-a",
      );
    },
  );

  it("sends unmeasured preparation batches directly to scanning", () => {
    mocks.query.mockReturnValue(
      querySuccess({
        ...finishedGoodsList,
        pallets: [
          { ...finishedGoodsList.pallets[0]!, preparationBatchId: "batch-a" },
        ],
      }),
    );
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    expect(
      screen.getByRole("link", { name: "Scan Packages P-001" }),
    ).toHaveAttribute("href", "/finished-goods/packages/scan?unitId=pallet-a");
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(
      screen.getByRole("link", { name: "Scan Packages P-001" }),
    ).toHaveAttribute("href", "/finished-goods/packages/scan?unitId=pallet-a");
  });

  it("resumes moves directly but keeps read-only users on unit details", () => {
    mocks.query.mockReturnValue(
      querySuccess({
        ...finishedGoodsList,
        pallets: [
          {
            ...finishedGoodsList.pallets[0]!,
            status: "STORED",
            moveStatus: "IN_TRANSIT",
          },
        ],
      }),
    );
    const view = renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Storage units" }));
    expect(
      screen.getByRole("link", { name: "Continue move P-001" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-a/move");
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(
      screen.getByRole("link", { name: "Continue move P-001" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-a/move");
    view.unmount();
    mocks.canManage = false;
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(
      screen.queryByRole("link", { name: "Continue move P-001" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "View details P-001" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-a");
  });
});

describe("server catalogue pages", () => {
  const records = Array.from({ length: 41 }, (_, index) => ({
    ...finishedGoodsList.products[0]!,
    _id: `paged-${index}`,
    sku: `PAGE-${String(index).padStart(3, "0")}`,
    name: `Paged product ${index}`,
    updatedAt: 1000 - index,
  }));
  it("shares page position between cards and tables and restores it after opening details", () => {
    mocks.query.mockReturnValue(
      querySuccess({ products: records, pallets: [] }),
    );
    const first = renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByText("Paged product 0")).toBeVisible();
    expect(screen.queryByText("Paged product 20")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2")).toBeVisible();
    expect(screen.getByText("Paged product 20")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.getByText("Paged product 20")).toBeVisible();
    first.unmount();
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByText("Page 2")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("Paged product 0")).toBeVisible();
  });
  it("searches all records, resets page size, and steps back after the last page is deleted", () => {
    mocks.query.mockReturnValue(
      querySuccess({ products: records, pallets: [] }),
    );
    const view = renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Paged product 40")).toBeVisible();
    mocks.query.mockReturnValue(
      querySuccess({ products: records.slice(0, 40), pallets: [] }),
    );
    view.rerender(
      <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
        <FinishedGoodsCatalogue />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Page 2")).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search finished goods" }),
      { target: { value: "Paged product 39" } },
    );
    expect(screen.getByText("Page 1")).toBeVisible();
    expect(screen.getByText("Paged product 39")).toBeVisible();
    chooseOption("Records per page", "50");
    expect(screen.getByText("Page 1")).toBeVisible();
  });
});

it("continues a bounded scan without displaying an empty result", () => {
  const scanning = {
    status: "scanning",
    products: [],
    pallets: [],
    page: [],
    isDone: false,
    continueCursor: "",
    scanCursor: "scan-next",
    scanned: 100,
  };
  mocks.query.mockImplementation((name) =>
    querySuccess(name.endsWith(":page") ? scanning : finishedGoodsList),
  );
  const view = renderWithIntl(<FinishedGoodsCatalogue />, {
    locale: "en",
    workspace: false,
  });
  expect(
    screen.queryByRole("heading", { name: "No matching records" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  expect(screen.queryByText("0 records on this page")).not.toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("catalogue:page"),
    expect.objectContaining({ scanCursor: "scan-next" }),
  );
  mocks.query.mockReturnValue(querySuccess(finishedGoodsList));
  view.rerender(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <FinishedGoodsCatalogue />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText(finishedGoodsList.products[0]!.name)).toBeVisible();
});

it("resets each scan cursor once when catalogue criteria change", async () => {
  const phases = new Map<string, "initial" | "scanning" | "reset">();
  const resetKeys: string[] = [];
  mocks.query.mockImplementation((name, rawArgs) => {
    if (!name.endsWith(":page")) return querySuccess(finishedGoodsList);
    const args = rawArgs as { search?: string; scanCursor?: string };
    const key = args.search ?? "";
    const phase = phases.get(key) ?? "initial";
    if (args.scanCursor) {
      expect(phase).toBe("scanning");
      phases.set(key, "reset");
      resetKeys.push(key);
      return querySuccess({
        status: "reset",
        products: [],
        pallets: [],
        page: [],
        isDone: false,
        continueCursor: "",
        scanned: 0,
      });
    }
    if (phase === "initial" || phase === "scanning") {
      phases.set(key, "scanning");
      return querySuccess({
        status: "scanning",
        products: [],
        pallets: [],
        page: [],
        isDone: false,
        continueCursor: "",
        scanCursor: `scan-${key || "all"}`,
        scanned: 100,
      });
    }
    if (key !== "") return querySuccess(finishedGoodsList);
    return querySuccess({
      status: "reset",
      products: [],
      pallets: [],
      page: [],
      isDone: false,
      continueCursor: "",
      scanned: 0,
    });
  });

  renderWithIntl(<FinishedGoodsCatalogue />, {
    locale: "en",
    workspace: false,
  });
  await waitFor(() => expect(resetKeys).toContain(""));

  const searchBox = screen.getAllByRole("textbox")[0]!;
  fireEvent.change(searchBox, {
    target: { value: "Packaging" },
  });
  expect(searchBox).toHaveValue("Packaging");
  await waitFor(() => expect(resetKeys).toContain("Packaging"));
  expect(resetKeys).toEqual(["", "Packaging"]);
  await waitFor(() =>
    expect(screen.getByText(finishedGoodsList.products[0]!.name)).toBeVisible(),
  );
});

it("reports an invalid first-page cursor without entering a reset loop", () => {
  const reset = {
    status: "reset",
    products: [],
    pallets: [],
    page: [],
    isDone: false,
    continueCursor: "",
    scanned: 0,
  };
  mocks.query.mockImplementation((name) =>
    querySuccess(name.endsWith(":page") ? reset : finishedGoodsList),
  );
  renderWithIntl(<FinishedGoodsCatalogue />, {
    locale: "en",
    workspace: false,
  });
  expect(
    screen.getByText("Records could not be loaded. Please try again."),
  ).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "No matching records" }),
  ).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.length).toBeLessThan(12);
});

describe("stale finished-good save lifecycle", () => {
  it("does not navigate or clear the draft when the product save resolves after unmount", async () => {
    let resolveSave!: (value: typeof savedProductOutcome) => void;
    mocks.save.mockReset().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const view = renderProduct();
    fillValidProduct();
    fireEvent.click(screen.getByRole("button", { name: "Next: Packing" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(localStorage.getItem(draftKey)).not.toBeNull();
    view.unmount();
    await act(async () => {
      resolveSave(savedProductOutcome);
      await Promise.resolve();
    });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(localStorage.getItem(draftKey)).not.toBeNull();
  });
});

it("retains stale product edits and merges only locally changed fields into the reviewed server version", async () => {
  mocks.save.mockRejectedValueOnce(new Error("VERSION_CONFLICT"));
  const view = renderProduct("product-a");
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "My product name" },
  });
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getProduct")
      ? querySuccess({
          ...finishedGoodProduct,
          notes: "Server notes",
          updatedAt: finishedGoodProduct.updatedAt + 1,
        })
      : name.endsWith(":listProductBatches")
        ? querySuccess({ batches: [], legacyUnits: [] })
        : querySuccess(finishedGoodsList),
  );
  view.rerender(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <ProductScreen productId="product-a" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole("textbox", { name: "Product name" })).toHaveValue(
    "My product name",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]?.[0]).toEqual(
    expect.objectContaining({
      expectedUpdatedAt: finishedGoodProduct.updatedAt,
    }),
  );
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Apply reviewed values" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Apply reviewed values" }),
  );
  expect(screen.getByRole("textbox", { name: "Storage notes" })).toHaveValue(
    "Server notes",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedUpdatedAt: finishedGoodProduct.updatedAt + 1,
        name: "My product name",
        notes: "Server notes",
      }),
    ),
  );
});

it("guards a merged product draft when browser storage fails during conflict resolution", async () => {
  const view = renderWithIntl(
    <NavigationGuardProvider>
      <ProductScreen productId="product-a" />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false, preserveProviders: true },
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "My product name" },
  });
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getProduct")
      ? querySuccess({
          ...finishedGoodProduct,
          notes: "Server notes",
          updatedAt: finishedGoodProduct.updatedAt + 1,
        })
      : name.endsWith(":listProductBatches")
        ? querySuccess({ batches: [], legacyUnits: [] })
        : querySuccess(finishedGoodsList),
  );
  view.rerender(
    <NavigationGuardProvider>
      <ProductScreen productId="product-a" />
    </NavigationGuardProvider>,
  );
  const storage = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
  fireEvent.click(
    screen.getByRole("button", { name: "Apply reviewed values" }),
  );
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Product name" })).toHaveValue(
    "My product name",
  );
  expect(leave).not.toHaveBeenCalled();
  storage.mockRestore();
});

it("resolves product conflicts field by field and clears selections for a newer saved version", async () => {
  let live = { ...finishedGoodProduct };
  const query = mocks.query.getMockImplementation()!;
  mocks.query.mockImplementation((name, args) =>
    name.endsWith(":getProduct") ? querySuccess(live) : query(name, args),
  );
  const view = renderWithIntl(<ProductScreen productId="product-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "My name" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "SKU" }), {
    target: { value: "MY-SKU" },
  });
  fireEvent.click(screen.getByText("Storage requirements"));
  fireEvent.change(screen.getByRole("textbox", { name: "Storage notes" }), {
    target: { value: "My notes" },
  });
  live = {
    ...live,
    name: "Saved name",
    sku: "SAVED-SKU",
    updatedAt: live.updatedAt + 1,
  };
  view.rerender(<ProductScreen productId="product-a" />);
  fireEvent.click(screen.getByRole("radio", { name: "Yours · My name" }));
  fireEvent.click(screen.getByRole("radio", { name: "Saved · SAVED-SKU" }));
  live = { ...live, sku: "NEW-SKU", updatedAt: live.updatedAt + 1 };
  view.rerender(<ProductScreen productId="product-a" />);
  expect(
    screen.getByRole("radio", { name: "Yours · My name" }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("radio", { name: "Saved · NEW-SKU" }),
  ).not.toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Yours · My name" }));
  fireEvent.click(screen.getByRole("radio", { name: "Saved · NEW-SKU" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Apply reviewed values" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "My name",
        sku: "NEW-SKU",
        notes: "My notes",
        expectedUpdatedAt: live.updatedAt,
      }),
    ),
  );
});

it("retries a committed product edit with its original request after a lost response advances the live version", async () => {
  mocks.save.mockRejectedValueOnce(
    new Error("Response lost after server committed"),
  );
  const view = renderProduct("product-a");
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "Committed new name" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  await screen.findByRole("alert");
  const firstRequest = mocks.save.mock.calls[0]![0].requestId;
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getProduct")
      ? querySuccess({
          ...finishedGoodProduct,
          name: "Committed new name",
          updatedAt: finishedGoodProduct.updatedAt + 1,
        })
      : name.endsWith(":listProductBatches")
        ? querySuccess({ batches: [], legacyUnits: [] })
        : querySuccess(finishedGoodsList),
  );
  view.rerender(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <ProductScreen productId="product-a" />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save product details" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![0].requestId).toBe(firstRequest);
});

it.each(["summary", "page"] as const)(
  "recovers the catalogue %s after a second invalidation during scanning",
  async (surface) => {
    const resets = new Set<string>();
    mocks.query.mockImplementation((name, rawArgs) => {
      if (!name.endsWith(`:${surface}`)) return querySuccess(finishedGoodsList);
      const args = rawArgs as { scanCursor?: string };
      if (args.scanCursor && resets.size < 2) resets.add(args.scanCursor);
      if (args.scanCursor && resets.has(args.scanCursor))
        return querySuccess({ status: "reset" });
      if (resets.size === 2)
        return surface === "page"
          ? querySuccess(finishedGoodsList)
          : querySuccess({
              status: "ready",
              totals: {
                products: 105,
                awaitingMeasurement: 0,
                awaitingStorage: 0,
                stored: 0,
                moving: 0,
                units: [],
              },
            });
      return querySuccess({
        status: "scanning",
        scanCursor: `generation-${resets.size}`,
      });
    });
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    await waitFor(() => {
      expect(resets.size).toBe(2);
      expect(
        screen.getByText(
          surface === "summary" ? "105" : finishedGoodsList.products[0]!.name,
        ),
      ).toBeVisible();
    });
    expect(
      screen.queryByText(
        surface === "summary"
          ? "Warehouse totals could not be loaded. Refresh to try again."
          : "Records could not be loaded. Please try again.",
      ),
    ).not.toBeInTheDocument();
  },
);

it.each(["summary", "page"] as const)(
  "bounds catalogue %s recovery despite partial progress and allows explicit retry",
  async (surface) => {
    const invalidated = new Set<string>();
    let settled = false;
    mocks.query.mockImplementation((name, rawArgs) => {
      if (!name.endsWith(`:${surface}`)) return querySuccess(finishedGoodsList);
      const { scanCursor } = rawArgs as { scanCursor?: string };
      if (settled && !scanCursor) return querySuccess(finishedGoodsList);
      if (scanCursor?.endsWith("-end")) {
        invalidated.add(scanCursor);
        return querySuccess({ status: "reset" });
      }
      return querySuccess({
        status: "scanning",
        scanCursor: scanCursor
          ? `${scanCursor}-end`
          : `generation-${invalidated.size}`,
      });
    });
    renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(invalidated.size).toBe(4);
    expect(mocks.query.mock.calls.length).toBeLessThan(60);
    expect(screen.queryByText("No matching records")).not.toBeInTheDocument();
    settled = true;
    fireEvent.click(retry);
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Try again" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(
          surface === "summary"
            ? "Warehouse totals could not be loaded. Refresh to try again."
            : "Records could not be loaded. Please try again.",
        ),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText(finishedGoodsList.products[0]!.name)).toBeVisible();
  },
);

it.each(["warehouse", "actor"] as const)(
  "isolates exhausted catalogue recovery and totals when the %s changes",
  async (scope) => {
    const invalidated = new Set<string>();
    let nextScope = false;
    mocks.query.mockImplementation((name, rawArgs) => {
      if (!name.endsWith(":summary")) return querySuccess(finishedGoodsList);
      const { scanCursor } = rawArgs as { scanCursor?: string };
      if (nextScope && !scanCursor) return querySuccess(finishedGoodsList);
      if (scanCursor) {
        invalidated.add(scanCursor);
        return querySuccess({ status: "reset" });
      }
      return querySuccess({
        status: "scanning",
        scanCursor: `old-${invalidated.size}`,
      });
    });
    const view = renderWithIntl(<FinishedGoodsCatalogue />, {
      locale: "en",
      workspace: false,
    });
    await screen.findByRole("button", { name: "Try again" });
    expect(invalidated.size).toBe(4);
    const previousCalls = mocks.query.mock.calls.length;
    nextScope = true;
    if (scope === "warehouse") mocks.warehouseId = "warehouse-b";
    else mocks.actorId = "user-b";
    view.rerender(
      <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
        <FinishedGoodsCatalogue />
      </NextIntlClientProvider>,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Try again" }),
      ).not.toBeInTheDocument(),
    );
    for (const [name, args] of mocks.query.mock.calls.slice(previousCalls)) {
      if (name.endsWith(":summary"))
        expect(args).not.toHaveProperty("scanCursor");
    }
    expect(screen.getByText(finishedGoodsList.products[0]!.name)).toBeVisible();
  },
);

describe("product screen customer v2 linking", () => {
  it("opens cross-warehouse product links using requestedWarehouseId when authorized", () => {
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    renderWithIntl(
      <ProductScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { locale: "en", workspace: false },
    );
    expect(mocks.query).toHaveBeenCalledWith(
      "finishedGoods/workflow:getProduct",
      {
        warehouseId: "warehouse-b",
        productId: "product-a",
      },
    );
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  });

  it("preserves frozen customerLink and requestId when retrying saveProduct after a lost response even if live product updates", async () => {
    mocks.canReadCustomers = true;
    let liveProduct = { ...finishedGoodProduct };
    const fallback = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((name, args) => {
      if (name.endsWith(":getProduct")) return querySuccess(liveProduct);
      if (name.endsWith(":searchCustomerOptions")) {
        return querySuccess({
          items: [
            {
              customerId: "cust-1",
              code: "C-0001",
              name: "Acme Packaging",
              status: "ACTIVE",
            },
          ],
          hasMore: false,
        });
      }
      return fallback(name, args);
    });
    mocks.save
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce(savedProductOutcome);

    const view = renderWithIntl(<ProductScreen productId="product-a" />, {
      locale: "en",
      workspace: false,
    });
    // Expand references and select customer cust-1.
    fireEvent.click(screen.getByText(/^References \(optional\)/));
    chooseOption("Customer", "Acme Packaging (C-0001)");

    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(mocks.save).toHaveBeenCalledTimes(1);
    const firstArgs = mocks.save.mock.calls[0]![0];
    expect(firstArgs).toMatchObject({
      customerLink: { action: "SET", customerId: "cust-1" },
    });

    // Simulate live subscription advancing with the server-applied customerId
    // before the user retries the lost response.
    liveProduct = {
      ...finishedGoodProduct,
      customerId: "cust-1",
      customerLinkSource: "MANUAL",
      updatedAt: finishedGoodProduct.updatedAt + 1000,
    };
    view.rerender(
      <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
        <ProductScreen productId="product-a" />
      </NextIntlClientProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    const retryArgs = mocks.save.mock.calls[1]![0];
    expect(retryArgs.requestId).toBe(firstArgs.requestId);
    expect(retryArgs).toMatchObject({
      customerLink: { action: "SET", customerId: "cust-1" },
    });
  });

  it("keeps cross-warehouse product links into packing when the shared selection changes", async () => {
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods/products/product-a?warehouseId=warehouse-b",
    );
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    const view = renderWithIntl(
      <ProductScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { locale: "en", workspace: false, preserveProviders: true },
    );

    // Resolved locally: the shared selection is never promoted.
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
    expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
      "Working in WH-B · Warehouse B",
    );
    expect(mocks.query).toHaveBeenCalledWith(
      "finishedGoods/workflow:getProduct",
      {
        warehouseId: "warehouse-b",
        productId: "product-a",
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Prepare more goods" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        expect.stringMatching(
          /^\/finished-goods\/products\/product-a\/packing\?draft=[0-9a-f-]+&warehouseId=warehouse-b$/,
        ),
      ),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        warehouseId: "warehouse-b",
        productId: "product-a",
      }),
    );

    // Duplicate SKU link preserves cross-warehouse context while honoring the request.
    fireEvent.change(screen.getByRole("textbox", { name: "SKU" }), {
      target: { value: "EXISTING-SKU" },
    });
    mocks.save.mockResolvedValueOnce(writeFailure("DUPLICATE_KEY", "sku"));
    const fallback = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((name, args) =>
      name.endsWith(":findSku")
        ? querySuccess({ ...finishedGoodProduct, _id: "product-existing" })
        : fallback(name, args),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save product details" }),
    );
    expect(
      await screen.findByRole("link", { name: "Open existing product" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/products/product-existing?warehouseId=warehouse-b",
    );

    // Another tab or a hub changes the shared selection; the link still binds.
    mocks.query.mockClear();
    mocks.save.mockClear().mockResolvedValue(savedProductOutcome);
    mocks.replace.mockClear();
    mocks.warehouseId = "warehouse-c";
    view.rerender(
      <ProductScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
    );
    expect(window.location.search).toBe("?warehouseId=warehouse-b");
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
    expect(
      mocks.query.mock.calls.filter(
        ([, args]) =>
          args !== "skip" &&
          (args as { warehouseId?: string }).warehouseId !== "warehouse-b",
      ),
    ).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Prepare more goods" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        expect.stringMatching(
          /^\/finished-goods\/products\/product-a\/packing\?draft=[0-9a-f-]+&warehouseId=warehouse-b$/,
        ),
      ),
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        warehouseId: "warehouse-b",
        productId: "product-a",
      }),
    );
  });

  it("refuses a product link to a warehouse the member cannot open", async () => {
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods/products/product-a?warehouseId=warehouse-z",
    );
    renderWithIntl(
      <ProductScreen
        productId="product-a"
        requestedWarehouseId="warehouse-z"
      />,
      { locale: "en", workspace: false },
    );
    expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenLastCalledWith("/finished-goods"),
    );
    expect(mocks.query).not.toHaveBeenCalledWith(
      "finishedGoods/workflow:getProduct",
      expect.anything(),
    );
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  });

  it("shows resolved customer names in product conflict diffs only when customer read access is granted", async () => {
    mocks.canReadCustomers = true;
    let liveProduct = { ...finishedGoodProduct };
    const fallback = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((name, args) => {
      if (name.endsWith(":getProduct")) return querySuccess(liveProduct);
      if (name.endsWith(":getCustomer")) {
        return querySuccess({
          _id: "cust-2",
          customerId: "cust-2",
          code: "C-0002",
          name: "Thai Box",
          status: "ACTIVE",
        });
      }
      if (name.endsWith(":searchCustomerOptions")) {
        return querySuccess({
          items: [
            {
              customerId: "cust-1",
              code: "C-0001",
              name: "Acme Packaging",
              status: "ACTIVE",
            },
          ],
          hasMore: false,
        });
      }
      return fallback(name, args);
    });

    const view = renderWithIntl(<ProductScreen productId="product-a" />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    liveProduct = {
      ...finishedGoodProduct,
      customerId: "cust-2",
      customerLinkSource: "MANUAL",
      updatedAt: finishedGoodProduct.updatedAt + 100,
    };
    view.rerender(<ProductScreen productId="product-a" />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Customer");
    expect(alert).toHaveTextContent("Not linked → Thai Box (C-0002)");
    view.unmount();

    // Without customer read permission, customerId conflict is hidden and getCustomer is not queried.
    mocks.canReadCustomers = false;
    mocks.query.mockClear();
    liveProduct = { ...finishedGoodProduct };
    const restricted = renderWithIntl(<ProductScreen productId="product-a" />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    liveProduct = {
      ...finishedGoodProduct,
      customerId: "cust-2",
      updatedAt: finishedGoodProduct.updatedAt + 200,
    };
    restricted.rerender(<ProductScreen productId="product-a" />);
    const restrictedAlert = screen.getByRole("alert");
    expect(restrictedAlert).not.toHaveTextContent(/Customer|Thai Box|cust-2/i);
    expect(
      mocks.query.mock.calls.some(([name]) => name.endsWith(":getCustomer")),
    ).toBe(false);
  });
});
