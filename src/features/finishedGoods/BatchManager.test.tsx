import { messagesFor } from "@/i18n/messages";
import { batchTestResponse } from "@tests/fixtures/paginationTestAdapter";
import { axe } from "jest-axe";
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
import { useState, type ComponentProps, type ReactNode } from "react";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { PalletDetail } from "@/lib/convex/finishedGoodsApi";
import type { ManagedBatch } from "@/lib/convex/batchManagementApi";
import type { writeSuccess } from "@tests/fixtures/finished-goods-ui";

const mocks = vi.hoisted(() => ({
  canManage: true,
  search: new URLSearchParams(),
  authLoaded: true,
  actorId: "user-a",
  push: vi.fn(),
  replace: vi.fn(),
  close: vi.fn(),
  query: vi.fn<(name: string) => unknown>(),
  write:
    vi.fn<
      (name: string, args: unknown) => Promise<ReturnType<typeof writeSuccess>>
    >(),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.search }));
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
      navigationPermissions: mocks.canManage
        ? finishedGoodsWorkspace.navigationPermissions
        : ["masterData.storageLayout.read"],
    }),
  };
});
vi.mock("convex/react", () => ({
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      mocks.write(getFunctionName(ref), args),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" || getFunctionName(ref).endsWith(":replacementLabels")
      ? undefined
      : batchTestResponse(
          getFunctionName(ref),
          mocks.query(
            /:(pageProductBatches|pageLegacyUnits|productSummary|resolveUnitBatch)$/.test(
              getFunctionName(ref),
            )
              ? "finishedGoods/batches:listProductBatches"
              : getFunctionName(ref),
          ),
          args,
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
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: () => window.history.back(),
  }),
}));

import {
  finishedGoodsWorkspace,
  finishedGoodProduct,
  measuredPalletDetail,
  reservedPalletDetail,
  querySuccess,
  writeSuccess as success,
  writeFailure as failedWrite,
} from "@tests/fixtures/finished-goods-ui";
import { BatchManager } from "./BatchManager";
import { BatchMeasurementDefaults } from "./BatchMeasurementDefaults";
import { ProductBatches } from "./ProductBatches";
let data: ManagedBatch;
let detail: PalletDetail;
function component(
  mode: "view" | "edit" = "view",
  locale = "en",
  unitId?: string,
) {
  return (
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      <BatchManager
        warehouseId="warehouse-a"
        batchId="batch-a"
        mode={mode}
        unitId={unitId}
        onClose={mocks.close}
      />
    </NextIntlClientProvider>
  );
}
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
  localStorage.clear();
  mocks.search = new URLSearchParams();
  window.history.replaceState(
    null,
    "",
    "/en/finished-goods/products/product-a",
  );
  mocks.canManage = true;
  data = {
    product: finishedGoodProduct,
    batch: {
      _id: "batch-a",
      _creationTime: 1000,
      orgId: "org-a",
      warehouseId: "warehouse-a",
      productId: "product-a",
      revision: 1,
      status: "CREATED",
      totalQuantity: 110,
      storageFormat: "BOX",
      splitMode: "MANUAL",
      packages: [],
      createdAt: 1000,
      updatedAt: 1000,
      createdByUserId: "user-a",
      updatedByUserId: "user-a",
    },
    units: [
      {
        ...measuredPalletDetail.pallet,
        _id: "stored",
        code: "P-001",
        quantity: 50,
        status: "STORED",
        editable: false,
        lockReason: "STORED",
      },
      {
        ...measuredPalletDetail.pallet,
        _id: "free-a",
        code: "P-002",
        quantity: 50,
        editable: true,
        lockReason: null,
      },
      {
        ...measuredPalletDetail.pallet,
        _id: "free-b",
        code: "P-003",
        quantity: 10,
        editable: true,
        lockReason: null,
      },
    ],
  };
  detail = {
    ...reservedPalletDetail,
    pallet: data.units[0]!,
    placement: { ...reservedPalletDetail.placement!, status: "STORED" },
  };
  mocks.query.mockImplementation((name) =>
    querySuccess(name.includes("batchManagement") ? data : detail),
  );
  mocks.write.mockResolvedValue(success("receipt-a"));
});
function checkDimensions() {
  screen.getAllByRole("checkbox").forEach((c) => fireEvent.click(c));
}
it("shows the exact stored location in 2D/3D and links to its move workflow", () => {
  render(component());
  expect(screen.getByText("BLDG-A / Floor 4 / FG-1")).toBeVisible();
  expect(screen.getByRole("link", { name: "Move unit" })).toHaveAttribute(
    "href",
    "/finished-goods/pallets/stored/move",
  );
  fireEvent.click(screen.getByRole("button", { name: "2D plan" }));
  expect(screen.getByRole("button", { name: "2D plan" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
it("selects available units and shows an honest empty position", () => {
  detail = { ...measuredPalletDetail, pallet: data.units[1]! };
  render(component());
  fireEvent.click(screen.getByRole("button", { name: /^P-002/ }));
  expect(screen.getByText("No storage position yet")).toBeVisible();
  expect(screen.getByRole("link", { name: "Find storage" })).toHaveAttribute(
    "href",
    "/finished-goods/pallets/free-a/storage",
  );
});
it("protects supporting units and offers their details instead of move", () => {
  detail = {
    ...detail,
    stackChildren: [
      {
        ...reservedPalletDetail.placement!,
        palletId: "upper",
        _id: "above",
        status: "STORED",
        zMm: 1400,
      },
    ],
  };
  render(component());
  expect(
    screen.queryByRole("link", { name: "Move unit" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText("Move the upper unit before moving this support."),
  ).toBeVisible();
});
it("edits only the free 60 and requires review plus measurement confirmation", async () => {
  render(component("edit"));
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "30" },
  });
  fireEvent.change(screen.getByLabelText("Quantity · 2"), {
    target: { value: "30" },
  });
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  expect(mocks.write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(mocks.write).toHaveBeenCalledWith(
      "finishedGoods/batchManagement:repackAvailable",
      expect.objectContaining({
        expectedRevision: 1,
        unitIds: ["free-a", "free-b"],
        packages: [
          expect.objectContaining({ quantity: 30 }),
          expect.objectContaining({ quantity: 30 }),
        ],
      }),
    ),
  );
  expect(await screen.findByText("Packing updated")).toBeVisible();
});
it("opens a unit correction directly and focuses its identifiable replacement row", async () => {
  mocks.search = new URLSearchParams("editUnit=free-b");
  window.history.replaceState(
    null,
    "",
    "/en/finished-goods/products/product-a?editUnit=free-b",
  );
  mocks.query.mockImplementation((name) =>
    querySuccess(
      name.includes("listProductBatches")
        ? {
            batches: [
              {
                batch: data.batch,
                units: data.units.map((unit) => ({
                  ...unit,
                  preparationBatchId: "batch-a",
                })),
                history: [],
                editable: false,
                blockedReason: "BATCH_NOT_EDITABLE",
              },
            ],
            legacyUnits: [],
          }
        : name.includes("batchManagement")
          ? data
          : detail,
    ),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <ProductBatches warehouseId="warehouse-a" product={finishedGoodProduct} />
    </NextIntlClientProvider>,
  );
  expect(
    screen.queryByRole("button", { name: "Edit packing and dimensions P-001" }),
  ).not.toBeInTheDocument();

  expect(screen.queryByText("P-002 · Replacement")).not.toBeInTheDocument();
  expect(await screen.findByText("P-003 · Replacement")).toBeVisible();
  await waitFor(() =>
    expect(screen.getByLabelText("P-003", { selector: "div" })).toHaveFocus(),
  );
  expect(
    screen.getByText(
      "Only this unit will be replaced. All other units, their codes, measurements and stored positions stay unchanged.",
    ),
  ).toBeVisible();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("submits only the directly selected unit and conserves its own quantity", async () => {
  render(component("edit", "en", "free-b"));
  expect(
    screen.getByRole("heading", { name: "Correcting unit · P-003" }),
  ).toBeVisible();
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(10);
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "60" },
  });
  checkDimensions();
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "10" },
  });
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(mocks.write).toHaveBeenCalledWith(
      "finishedGoods/batchManagement:repackAvailable",
      expect.objectContaining({
        unitIds: ["free-b"],
        packages: [expect.objectContaining({ quantity: 10, lengthMm: 800 })],
      }),
    ),
  );
});
it("names the scoped edit tab and preserves that scope when another unit is previewed", () => {
  render(component("edit", "en", "free-b"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  fireEvent.click(screen.getByRole("button", { name: /^P-002/ }));
  fireEvent.click(screen.getByRole("button", { name: "Edit unit · P-003" }));
  expect(
    screen.getByRole("heading", { name: "Correcting unit · P-003" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(10);
});
it.each(["missing", "stored", ""])(
  "never broadens an unavailable direct correction (%s) to other units",
  (unitId) => {
    render(component("edit", "en", unitId));
    expect(
      screen.getByText(/This unit is no longer available for correction/),
    ).toBeVisible();
    expect(screen.queryByLabelText("Quantity · 1")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Review changes" }),
    ).not.toBeInTheDocument();
    expect(mocks.write).not.toHaveBeenCalled();
  },
);
it("blocks a direct correction if its selected unit becomes locked without selecting other available units", () => {
  const view = render(component("edit", "en", "free-b"));
  checkDimensions();
  data = {
    ...data,
    units: data.units.map((unit) =>
      unit._id === "free-b"
        ? { ...unit, editable: false, lockReason: "RESERVED" }
        : unit,
    ),
  };
  view.rerender(component("edit", "en", "free-b"));
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(10);
  expect(screen.queryByText("P-002 · Replacement")).not.toBeInTheDocument();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("does not expose a row correction when its physical hold makes it ineligible", () => {
  mocks.query.mockImplementation(() =>
    querySuccess({
      batches: [
        {
          batch: data.batch,
          units: data.units.map((unit) => ({
            ...unit,
            preparationBatchId: "batch-a",
            editable: false,
          })),
          history: [],
          editable: false,
        },
      ],
      legacyUnits: [],
    }),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <ProductBatches warehouseId="warehouse-a" product={finishedGoodProduct} />
    </NextIntlClientProvider>,
  );
  expect(
    screen.queryByRole("button", { name: /Edit packing and dimensions/ }),
  ).not.toBeInTheDocument();
});
it("keeps new split rows distinct from original unit codes", () => {
  render(component("edit", "en", "free-b"));
  fireEvent.change(screen.getByLabelText("Quantity per unit"), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Split" }));
  expect(screen.getByText("New unit 1")).toBeVisible();
  expect(screen.getByText("New unit 2")).toBeVisible();
  expect(screen.queryByText("P-003 · Replacement")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
});
it("blocks incorrect totals, blank dimensions and unconfirmed measurements", () => {
  render(component("edit"));
  checkDimensions();
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "49" },
  });
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "50" },
  });
  fireEvent.change(screen.getByLabelText("Height (m) · 1"), {
    target: { value: "" },
  });
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("keeps unsaved edits while switching between storage and packing", () => {
  render(component("edit"));
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit available units" }));
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(30);
  expect(mocks.write).not.toHaveBeenCalled();
});
it("rejects a stale draft when an available unit becomes reserved", () => {
  const view = render(component("edit"));
  checkDimensions();
  data = {
    ...data,
    units: data.units.map((u) =>
      u._id === "free-a"
        ? { ...u, editable: false, lockReason: "RESERVED" }
        : u,
    ),
  };
  view.rerender(component("edit"));
  expect(
    screen.getByText(
      "This batch or its storage state changed. Close and reopen to load current units.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
});
it("explains a protected unit without selecting it or hiding the workflow notice", () => {
  render(component("view", "en", "free-a"));
  const selected = screen.getByRole("button", { name: /^P-002/ });
  expect(selected).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(
    screen.getByRole("button", { name: "Why packing is locked · P-001" }),
  );
  const explanation = screen.getByRole("dialog", {
    name: "Why packing is locked · P-001",
  });
  expect(
    within(explanation).getByText(/This unit is already stored/),
  ).toBeVisible();
  expect(selected).toHaveAttribute("aria-pressed", "true");
  expect(
    screen.queryByRole("button", { name: "Why packing is locked · P-002" }),
  ).not.toBeInTheDocument();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("does not advertise packing locks to a view-only operator", () => {
  mocks.canManage = false;
  render(component());
  expect(
    screen.queryByRole("button", { name: /Why packing is locked/ }),
  ).not.toBeInTheDocument();
});

it("shows a useful all-protected state", () => {
  data = { ...data, units: data.units.map((u) => ({ ...u, editable: false })) };
  render(component("edit"));
  expect(
    screen.getByText(/All units are stored, reserved, moving/),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Review changes" }),
  ).not.toBeInTheDocument();
});
it("preserves input on failure and reuses the same request on retry", async () => {
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  render(component("edit"));
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirm repacking" }),
    ).toBeEnabled(),
  );
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(50);
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await screen.findByText("Packing updated");
  expect(mocks.write.mock.calls[0]![1]).toEqual(mocks.write.mock.calls[1]![1]);
});
it("read-only users can view storage but cannot edit or move", () => {
  mocks.canManage = false;
  render(component());
  expect(
    screen.queryByRole("button", { name: "Edit available units" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Move unit" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Unit details" })).toBeVisible();
});
it.each(["en", "th"])("keeps the editor accessible in %s", async (locale) => {
  render(component("edit", locale));
  expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
});

it.each(["close", "escape"])(
  "closes an untouched editor without a discard step via %s",
  async (method) => {
    render(component("edit"));
    if (method === "close")
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    else fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole("dialog", { name: "Discard packing changes?" }),
    ).not.toBeInTheDocument();
  },
);
it("protects dirty corrections on Escape, keeps the draft on cancel, and discards only explicitly", async () => {
  render(component("edit", "en", "free-b"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(
    screen.getByRole("dialog", { name: "Discard packing changes?" }),
  ).toBeVisible();
  expect(mocks.close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await waitFor(() =>
    expect(
      [...new URLSearchParams(window.location.search).keys()].filter((key) =>
        key.startsWith("overlay"),
      ),
    ).toHaveLength(1),
  );
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(mocks.write).not.toHaveBeenCalled();
});
it("does not warn after a dimension correction is restored to its original value", async () => {
  render(component("edit", "en", "free-b"));
  const input = screen.getByLabelText("Length (m) · 1");
  const original = (data.units[2]!.lengthMm! / 1000).toString();
  fireEvent.change(input, { target: { value: "0.8" } });
  fireEvent.change(input, { target: { value: original } });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
});
it("preserves dirty packing through storage tabs and still protects closing there", () => {
  render(component("edit"));
  fireEvent.change(screen.getByLabelText("Quantity per unit"), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  expect(
    screen.queryByRole("dialog", { name: "Discard packing changes?" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit available units" }));
  expect(screen.getByLabelText("Quantity per unit")).toHaveValue(30);
  expect(mocks.close).not.toHaveBeenCalled();
});
it("prevents dialog dismissal and tab changes during save and permits close after success", async () => {
  let resolveSave!: (value: ReturnType<typeof success>) => void;
  mocks.write.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
  );
  render(component("edit"));
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Storage" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Edit available units" }),
  ).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Close" }),
  ).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(mocks.close).not.toHaveBeenCalled();
  const pendingLink = screen.getByRole("link", {
    name: "Unit details",
    hidden: true,
  });
  expect(fireEvent.click(pendingLink)).toBe(false);
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
  resolveSave(success("receipt-a"));
  await screen.findByText("Packing updated");
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(
    screen.queryByRole("dialog", { name: "Discard packing changes?" }),
  ).not.toBeInTheDocument();
});
it("keeps failed corrections protected while allowing an idempotent retry", async () => {
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  render(component("edit", "en", "free-b"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirm repacking" }),
    ).toBeEnabled(),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await waitFor(() =>
    expect(
      [...new URLSearchParams(window.location.search).keys()].filter((key) =>
        key.startsWith("overlay"),
      ),
    ).toHaveLength(1),
  );
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
  expect(
    screen.getByRole("region", { name: "Confirm repacking" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await screen.findByText("Packing updated");
  expect(mocks.write.mock.calls[0]![1]).toEqual(mocks.write.mock.calls[1]![1]);
  expect(mocks.close).not.toHaveBeenCalled();
});

it("intercepts outside dismissal without losing a dirty correction", async () => {
  render(component("edit"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  // Radix registers its document pointer handler after the opening event.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fireEvent(
    document.body,
    new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
  );
  fireEvent.click(document.body);
  expect(
    await screen.findByRole("dialog", { name: "Discard packing changes?" }),
  ).toBeVisible();
  expect(mocks.close).not.toHaveBeenCalled();
  fireEvent.keyDown(
    screen.getByRole("dialog", { name: "Discard packing changes?" }),
    { key: "Escape" },
  );
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
  expect(mocks.close).not.toHaveBeenCalled();
});

it("keeps edits on cancelled Storage navigation and discards to the exact chosen destination", async () => {
  render(component("edit", "en", "free-b"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  fireEvent.click(screen.getByRole("button", { name: /^P-001/ }));
  fireEvent.click(screen.getByRole("link", { name: "Move unit" }));
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await waitFor(() =>
    expect(
      [...new URLSearchParams(window.location.search).keys()].filter((key) =>
        key.startsWith("overlay"),
      ),
    ).toHaveLength(1),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit unit · P-003" }));
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  fireEvent.click(screen.getByRole("link", { name: "Move unit" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith(
      "/finished-goods/pallets/stored/move",
    ),
  );
  await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
  expect(mocks.write).not.toHaveBeenCalled();
});
it("warns before browser unload only while corrections are dirty", async () => {
  render(component("edit"));
  const clean = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  const dirty = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(dirty);
  expect(dirty.defaultPrevented).toBe(true);
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await screen.findByText("Packing updated");
  await screen.findByRole("button", { name: "Close" });
  await waitFor(() => {
    const saved = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(saved);
    expect(saved.defaultPrevented).toBe(false);
  });
});

it("rejects sub-millimetre corrections instead of silently rounding measurements", () => {
  render(component("edit", "en", "free-a"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.5004" },
  });
  checkDimensions();
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
  expect(screen.getByText(/nearest millimetre/)).toBeVisible();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("retains measured weight when correcting only dimensions", async () => {
  data = {
    ...data,
    units: data.units.map((unit) => ({ ...unit, weightKg: 25 })),
  };
  render(component("edit", "en", "free-a"));
  fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
    target: { value: "0.8" },
  });
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(mocks.write).toHaveBeenCalledWith(
      "finishedGoods/batchManagement:repackAvailable",
      expect.objectContaining({
        packages: [expect.objectContaining({ weightKg: 25, lengthMm: 800 })],
      }),
    ),
  );
});

it("drops old weights when available quantities are redistributed without changing the total", async () => {
  data = {
    ...data,
    units: data.units.map((unit) => ({ ...unit, weightKg: 25 })),
  };
  render(component("edit"));
  for (const index of [1, 2]) {
    fireEvent.change(screen.getByLabelText(`Quantity · ${index}`), {
      target: { value: "30" },
    });
  }
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(mocks.write).toHaveBeenCalledWith(
      "finishedGoods/batchManagement:repackAvailable",
      expect.objectContaining({
        packages: [
          expect.not.objectContaining({ weightKg: 25 }),
          expect.not.objectContaining({ weightKg: 25 }),
        ],
      }),
    ),
  );
});

it("does not clear the pending request when the repack commit resolves after unmount", async () => {
  const requestKey = "fg-requests:batch-available:user-a:warehouse-a:batch-a";
  const view = render(component("edit"));
  fireEvent.change(screen.getByLabelText("Quantity · 1"), {
    target: { value: "30" },
  });
  fireEvent.change(screen.getByLabelText("Quantity · 2"), {
    target: { value: "30" },
  });
  checkDimensions();
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  let resolveWrite!: (value: ReturnType<typeof success>) => void;
  mocks.write.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveWrite = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
  await waitFor(() =>
    expect(mocks.write).toHaveBeenCalledWith(
      "finishedGoods/batchManagement:repackAvailable",
      expect.anything(),
    ),
  );
  expect(localStorage.getItem(requestKey)).not.toBeNull();
  view.unmount();
  await act(async () => {
    resolveWrite(success("receipt-a"));
    await Promise.resolve();
  });
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(localStorage.getItem(requestKey)).not.toBeNull();
});

it("undo restores measured correction rows after splitting them", () => {
  render(component("edit"));
  const original = screen.getByLabelText("Length (m) · 1");
  expect(original).toHaveValue(1.2);
  fireEvent.change(screen.getByLabelText("Quantity per unit"), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Split" }));
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Undo row change" }));
  expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(1.2);
  expect(screen.getByLabelText("Quantity · 1")).toHaveValue(50);
});

function OwnedManager({
  mode,
  unitId,
}: {
  mode: "view" | "edit";
  unitId?: string;
}) {
  const [open, setOpen] = useState(true);
  return open ? (
    <BatchManager
      warehouseId="warehouse-a"
      batchId="batch-a"
      mode={mode}
      unitId={unitId}
      onClose={() => {
        mocks.close();
        setOpen(false);
      }}
    />
  ) : (
    <p>Manager closed</p>
  );
}
function ownedTree(mode: "view" | "edit", unitId?: string) {
  return (
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <NavigationGuardProvider>
        <OwnedManager mode={mode} {...(unitId ? { unitId } : {})} />
      </NavigationGuardProvider>
    </NextIntlClientProvider>
  );
}
function showOwned(mode: "view" | "edit", unitId?: string) {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods?origin=kept#catalogue",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/products/product-a?filter=kept#batches",
  );
  const view = render(ownedTree(mode, unitId));
  return { view, stop };
}
it("native Back closes an untouched batch modal before leaving its product page", async () => {
  const { view, stop } = showOwned("view");
  try {
    act(() => window.history.back());
    await screen.findByText("Manager closed");
    expect(window.location.pathname).toBe(
      "/en/finished-goods/products/product-a",
    );
    expect(window.location.search + window.location.hash).toBe(
      "?filter=kept#batches",
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods"),
    );
  } finally {
    view.unmount();
    stop();
  }
});
it("native Back dismisses batch repack review and retains its measured draft", async () => {
  const { view, stop } = showOwned("edit");
  try {
    checkDimensions();
    fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
    expect(new URLSearchParams(window.location.search).has("batchReview")).toBe(
      true,
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Confirm repacking" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(
      data.units[1]!.lengthMm! / 1000,
    );
    expect(screen.getByRole("dialog", { name: "Batch details" })).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});
it("successful batch repack consumes review before Close and the next native Back", async () => {
  const { view, stop } = showOwned("edit");
  try {
    checkDimensions();
    fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    await screen.findByText("Packing updated");
    expect(new URLSearchParams(window.location.search).has("batchReview")).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("dialog", { name: "Discard packing changes?" }),
    ).toBeNull();
    await screen.findByText("Manager closed");
    expect(window.location.search + window.location.hash).toBe(
      "?filter=kept#batches",
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods"),
    );
    expect(window.location.search + window.location.hash).toBe(
      "?origin=kept#catalogue",
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("native Back retains dirty batch corrections when leaving is canceled", async () => {
  const { view, stop } = showOwned("edit");
  try {
    fireEvent.change(screen.getByLabelText("Length (m) · 1"), {
      target: { value: "0.8" },
    });
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText("Length (m) · 1")).toHaveValue(0.8);
    expect(window.location.pathname).toBe(
      "/en/finished-goods/products/product-a",
    );
    expect(mocks.close).not.toHaveBeenCalled();
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});

function sameSizeBatch() {
  const base = data.units[1]!;
  const { lengthMm, widthMm, heightMm, ...unsized } = base;
  void [lengthMm, widthMm, heightMm];
  const unmeasured = (
    id: string,
    code: string,
    extra: Partial<typeof base> = {},
  ): typeof base => ({
    ...unsized,
    _id: id,
    code,
    quantity: 10,
    editable: true,
    lockReason: null,
    ...extra,
  });
  data = {
    ...data,
    units: [
      unmeasured("u-1", "P-101", { weightKg: 42 }),
      unmeasured("u-2", "P-102", { status: "AWAITING_MEASUREMENT" }),
      unmeasured("u-3", "P-103", { lengthMm: 1100 }),
      unmeasured("u-4", "P-104", {
        status: "RESERVED",
        editable: false,
        lockReason: "RESERVED",
      }),
      { ...base, _id: "u-5", code: "P-105", quantity: 10 },
    ],
  };
}
function fillSameSize() {
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all 3 units" }));
  fireEvent.change(screen.getByLabelText(/^Length \(m\)(?! ·)/), {
    target: { value: "1.2" },
  });
  fireEvent.change(screen.getByLabelText(/^Width \(m\)(?! ·)/), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText(/^Height \(m\)(?! ·)/), {
    target: { value: "0.9" },
  });
}
const sameSizeReceipt = {
  ok: true as const,
  requestId: "test-write",
  value: {
    written: true as const,
    documentId: "receipt-m",
    replayed: false,
    revision: 2,
    applied: ["u-1", "u-2"],
    skipped: [{ unitId: "u-3", reason: "MOVING" }],
  },
};
it("applies one verified same-size measurement to the selected unmeasured units in one write", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  render(component());
  fillSameSize();
  expect(
    screen.getByText("3 available units still need dimensions"),
  ).toBeVisible();
  const review = screen.getByRole("button", { name: "Review dimensions" });
  expect(review).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "All selected units are the same size, and I checked these actual outside dimensions",
    }),
  );
  fireEvent.click(review);
  const region = screen.getByRole("region", {
    name: "Confirm same-size dimensions",
  });
  expect(
    within(region).getByText("Apply 1.2 m × 1 m × 0.9 m to 3 units"),
  ).toBeVisible();
  expect(within(region).getByText("Units: P-101, P-102, P-103")).toBeVisible();
  fireEvent.click(
    within(region).getByRole("button", { name: "Apply to 3 units" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write).toHaveBeenCalledTimes(1);
  const [name, args] = mocks.write.mock.calls[0]!;
  expect(name).toBe("finishedGoods/batchManagement:applyMeasurementDefault");
  expect(args).toMatchObject({
    warehouseId: "warehouse-a",
    batchId: "batch-a",
    expectedRevision: 1,
    unitIds: ["u-1", "u-2", "u-3"],
    lengthMm: 1200,
    widthMm: 1000,
    heightMm: 900,
    dimensionsChecked: true,
  });
  // Weight was not opted into, so existing weights are kept.
  expect(args).not.toHaveProperty("weightKg");
  expect(screen.getByText("1 unit was skipped")).toBeVisible();
  expect(screen.getByText("P-103 · Has an active move")).toBeVisible();
});
it("distinguishes older awaiting-measurement units from label-ready units and leaves measured or held units unchanged", () => {
  sameSizeBatch();
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(screen.getByText("Older record · awaiting measurement")).toBeVisible();
  expect(screen.getByText("Ready by label · no dimensions")).toBeVisible();
  expect(
    screen.getByText("Ready by label · dimensions incomplete"),
  ).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: /P-104/ })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /P-105/ })).toBeNull();
  expect(
    screen.getByText("P-104 · Has a storage reservation"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("P-105 · Already measured: its own dimensions are kept"),
  ).toBeInTheDocument();
});
it("sends a same-size weight only when the operator opts into it", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  render(component());
  fillSameSize();
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "Also set the weight of each selected unit",
    }),
  );
  fireEvent.change(screen.getByLabelText(/^Weight \(kg\)/), {
    target: { value: "55" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /All selected units/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write.mock.calls[0]![1]).toMatchObject({ weightKg: 55 });
});
it("keeps a failed same-size measurement for an exact retry", async () => {
  sameSizeBatch();
  mocks.write
    .mockRejectedValueOnce(new Error("OFFLINE"))
    .mockResolvedValueOnce(sameSizeReceipt);
  render(component());
  fillSameSize();
  fireEvent.click(screen.getByRole("checkbox", { name: /All selected units/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Retry confirmed request" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Retry confirmed request" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write.mock.calls[0]![1]).toEqual(mocks.write.mock.calls[1]![1]);
});
it("shows same-size measurement in Thai", () => {
  sameSizeBatch();
  render(component("view", "th"));
  fireEvent.click(screen.getByRole("button", { name: "ขนาดเท่ากันทั้งชุด" }));
  expect(screen.getByText("ยังมี 3 หน่วยที่ต้องใส่ขนาด")).toBeVisible();
  expect(screen.getByText("ข้อมูลเดิม · รอวัดขนาด")).toBeVisible();
  expect(
    screen.getByRole("checkbox", {
      name: "ทุกหน่วยที่เลือกขนาดเท่ากัน และตรวจขนาดภายนอกจริงนี้แล้ว",
    }),
  ).toBeVisible();
});
it("native Back dismisses same-size measurement review and retains its selection and size", async () => {
  sameSizeBatch();
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /All selected units/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    expect(
      new URLSearchParams(window.location.search).has("batchMeasureReview"),
    ).toBe(true);
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(1.2);
    expect(screen.getByRole("checkbox", { name: /P-101/ })).toBeChecked();
    expect(screen.getByRole("dialog", { name: "Batch details" })).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});
it("successful same-size measurement consumes review before Close and the next native Back", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /All selected units/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    await screen.findByText("Dimensions applied to 2 units");
    expect(
      new URLSearchParams(window.location.search).has("batchMeasureReview"),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("dialog", { name: "Discard packing changes?" }),
    ).toBeNull();
    await screen.findByText("Manager closed");
    expect(window.location.search + window.location.hash).toBe(
      "?filter=kept#batches",
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods"),
    );
  } finally {
    view.unmount();
    stop();
  }
});
it("native Back protects a dirty same-size draft when leaving is canceled", async () => {
  sameSizeBatch();
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(1.2);
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});

function confirmSameSize() {
  fireEvent.click(screen.getByRole("checkbox", { name: /All selected units/ }));
}
function measureLive(
  ids: string[],
  extra: Partial<ManagedBatch["units"][number]> = {},
) {
  data = {
    ...data,
    batch: { ...data.batch, revision: data.batch.revision + 1 },
    units: data.units.map((unit) =>
      ids.includes(unit._id)
        ? { ...unit, lengthMm: 1200, widthMm: 1000, heightMm: 900, ...extra }
        : unit,
    ),
  };
}
it("replays the exact pinned request after a lost response and a live update, then consumes Back", async () => {
  sameSizeBatch();
  mocks.write
    .mockRejectedValueOnce(new Error("OFFLINE"))
    .mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    confirmSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    await screen.findByRole("button", { name: "Retry confirmed request" });
    // The write landed: the live batch now shows a new revision and measured units.
    measureLive(["u-1", "u-2"]);
    view.rerender(ownedTree("view"));
    act(() => window.history.back());
    const pending = await screen.findByRole("region", {
      name: "A confirmed request may already be saved",
    });
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Review dimensions" }),
    ).toBeNull();
    fireEvent.click(
      within(pending).getByRole("button", {
        name: /^Review confirmed request/,
      }),
    );
    const region = screen.getByRole("region", {
      name: "Confirm same-size dimensions",
    });
    expect(
      within(region).getByText("Units: P-101, P-102, P-103"),
    ).toBeVisible();
    fireEvent.click(
      within(region).getByRole("button", { name: "Retry confirmed request" }),
    );
    await screen.findByText("Dimensions applied to 2 units");
    expect(mocks.write).toHaveBeenCalledTimes(2);
    const [first, second] = mocks.write.mock.calls.map((call) => call[1]);
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      expectedRevision: 1,
      unitIds: ["u-1", "u-2", "u-3"],
    });
    expect(screen.getByText("P-101, P-102")).toBeVisible();
    expect(screen.getByText("P-103 · Has an active move")).toBeVisible();
    expect(
      new URLSearchParams(window.location.search).has("batchMeasureReview"),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Manager closed");
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods"),
    );
  } finally {
    view.unmount();
    stop();
  }
});
it("sends the exact reviewed units even when one becomes held before confirmation", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const view = render(component());
  fillSameSize();
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  data = {
    ...data,
    units: data.units.map((unit) =>
      unit._id === "u-3"
        ? {
            ...unit,
            status: "RESERVED",
            editable: false,
            lockReason: "RESERVED",
          }
        : unit,
    ),
  };
  view.rerender(component());
  expect(screen.getByRole("checkbox", { name: /P-103/ })).toBeChecked();
  expect(screen.getByText("Units: P-101, P-102, P-103")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write.mock.calls[0]![1]).toMatchObject({
    unitIds: ["u-1", "u-2", "u-3"],
  });
});
it("reports an all-skipped refusal per unit with its reviewed label and writes nothing", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce({
    ok: true,
    requestId: "test-write",
    value: {
      written: false,
      error: {
        code: "NO_ELIGIBLE_UNITS",
        field: "unitIds",
        reason: JSON.stringify([
          { unitId: "u-1", reason: "MOVING" },
          { unitId: "u-2", reason: "NOT_CURRENT" },
        ]),
      },
    },
  });
  const view = render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /P-101/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /P-102/ }));
  fireEvent.change(screen.getByLabelText(/^Length \(m\)(?! ·)/), {
    target: { value: "1.2" },
  });
  fireEvent.change(screen.getByLabelText(/^Width \(m\)(?! ·)/), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText(/^Height \(m\)(?! ·)/), {
    target: { value: "0.9" },
  });
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  // P-102 leaves the batch before the operator confirms.
  data = { ...data, units: data.units.filter((unit) => unit._id !== "u-2") };
  view.rerender(component());
  fireEvent.click(screen.getByRole("button", { name: "Apply to 2 units" }));
  await screen.findByText("No unit was changed");
  expect(screen.getByText("P-101 · Has an active move")).toBeVisible();
  expect(
    screen.getByText("P-102 · No longer part of this batch"),
  ).toBeVisible();
  expect(screen.queryByText(/Dimensions applied/)).toBeNull();
});
it("requires the dimension confirmation again after the units or dimensions change", () => {
  sameSizeBatch();
  render(component());
  fillSameSize();
  const confirm = screen.getByRole("checkbox", { name: /All selected units/ });
  fireEvent.click(confirm);
  expect(confirm).toBeChecked();
  fireEvent.change(screen.getByLabelText(/^Height \(m\)(?! ·)/), {
    target: { value: "0.95" },
  });
  expect(confirm).not.toBeChecked();
  fireEvent.click(confirm);
  fireEvent.click(screen.getByRole("checkbox", { name: /P-103/ }));
  expect(confirm).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Review dimensions" }),
  ).toBeDisabled();
});
it("keeps an open same-size review visible by locking the batch tabs", () => {
  sameSizeBatch();
  render(component());
  fillSameSize();
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  expect(screen.getByRole("button", { name: "Storage" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Edit available units" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("region", { name: "Confirm same-size dimensions" }),
  ).toBeVisible();
});
it("reaches same-size dimensions from a direct unit entry without preselecting the unit", async () => {
  sameSizeBatch();
  const { view, stop } = showOwned("view", "u-1");
  try {
    fireEvent.click(
      screen.getByRole("button", { name: "Measure same-size units" }),
    );
    const row = screen.getByRole("checkbox", { name: /P-101/ });
    expect(row).not.toBeChecked();
    expect(screen.getByText("Opened unit")).toBeVisible();
    fireEvent.click(row);
    fireEvent.change(screen.getByLabelText(/^Length \(m\)(?! ·)/), {
      target: { value: "1.2" },
    });
    fireEvent.change(screen.getByLabelText(/^Width \(m\)(?! ·)/), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText(/^Height \(m\)(?! ·)/), {
      target: { value: "0.9" },
    });
    confirmSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    expect(screen.getByText("Units: P-101")).toBeVisible();
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
      ).toBeNull(),
    );
    expect(screen.getByRole("checkbox", { name: /P-101/ })).toBeChecked();
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});
it("locks same-size dimensions while repack corrections are dirty and native Back still protects them", async () => {
  const { view, stop } = showOwned("edit");
  try {
    fireEvent.change(screen.getByLabelText("Quantity per unit"), {
      target: { value: "5" },
    });
    expect(
      screen.getByRole("button", { name: "Same-size dimensions" }),
    ).toBeDisabled();
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText("Quantity per unit")).toHaveValue(5);
    expect(mocks.close).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});
it("locks repack editing while a same-size draft is dirty and unlocks it once the measurement settles", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    const repack = screen.getByRole("button", { name: "Edit available units" });
    expect(repack).toBeDisabled();
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(1.2);
    confirmSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    await screen.findByText("Dimensions applied to 2 units");
    expect(
      screen.getByRole("button", { name: "Edit available units" }),
    ).toBeEnabled();
    // The settled measurement leaves nothing to protect: Close does not prompt.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Manager closed");
  } finally {
    view.unmount();
    stop();
  }
});
it("never opens an empty or hidden same-size review from a direct marker, remount or Forward", async () => {
  sameSizeBatch();
  window.history.replaceState(
    null,
    "",
    "/en/finished-goods/products/product-a?batchMeasureReview=1",
  );
  const direct = render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(
    screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
  ).toBeNull();
  direct.unmount();
  const { view, stop } = showOwned("view");
  try {
    fillSameSize();
    confirmSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    expect(
      screen.getByRole("region", { name: "Confirm same-size dimensions" }),
    ).toBeVisible();
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
      ).toBeNull(),
    );
    act(() => window.history.forward());
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).has("batchMeasureReview"),
      ).toBe(true),
    );
    // Dismissal unfroze the unsent snapshot: Forward cannot restore a stale review.
    expect(
      screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
    ).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
    view.rerender(<p>remounting</p>);
    view.rerender(ownedTree("view"));
    expect(
      screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
    ).toBeNull();
  } finally {
    view.unmount();
    stop();
  }
});

const PIN_PREFIX =
  "fg-batch-measure-pin:batch-measure:user-a:org-a:warehouse-a:batch-a:";
const PIN_ID = "11111111-1111-1111-1111-111111111111";
const PIN_KEY = PIN_PREFIX + PIN_ID;
function storedPins() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(PIN_PREFIX))
    .map(
      (key) => JSON.parse(localStorage.getItem(key)!) as { requestId: string },
    );
}
function reviewAllSameSize() {
  fillSameSize();
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
}
it("recovers an uncertain same-size request after reload and replays it only on explicit review", async () => {
  sameSizeBatch();
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  const first = showOwned("view");
  reviewAllSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
  await screen.findByRole("button", { name: "Retry confirmed request" });
  const sentArgs = mocks.write.mock.calls[0]![1];
  expect(storedPins()).toHaveLength(1);
  expect(storedPins()[0]).toMatchObject({
    v: 1,
    actor: "batch-measure:user-a",
    orgId: "org-a",
    labels: { "u-1": "P-101", "u-2": "P-102", "u-3": "P-103" },
  });
  // The tab closes and reopens on the stale review URL.
  first.view.unmount();
  first.stop();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}&batchMeasureReview=1${window.location.hash}`,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Same-size dimensions" }),
    );
    const pending = screen.getByRole("region", {
      name: "A confirmed request may already be saved",
    });
    expect(
      screen.queryByRole("region", { name: "Confirm same-size dimensions" }),
    ).toBeNull();
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toBeDisabled();
    fireEvent.click(
      within(pending).getByRole("button", {
        name: /^Review confirmed request/,
      }),
    );
    expect(screen.getByText("Units: P-101, P-102, P-103")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry confirmed request" }),
    );
    await screen.findByText("Dimensions applied to 2 units");
    expect(mocks.write.mock.calls[1]![1]).toEqual(sentArgs);
    expect(storedPins()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Manager closed");
  } finally {
    view.unmount();
    stop();
  }
});
it("never restores another account's or a tampered same-size request", () => {
  sameSizeBatch();
  const pin = {
    v: 1,
    actor: "batch-measure:user-a",
    orgId: "org-a",
    kind: "default",
    labels: { "u-1": "P-101" },
    requestId: PIN_ID,
    args: {
      warehouseId: "warehouse-a",
      batchId: "batch-a",
      expectedRevision: 1,
      lengthMm: 1200,
      widthMm: 1000,
      heightMm: 900,
      dimensionsChecked: true,
      unitIds: ["u-1"],
      expectedUnitVersions: [{ unitId: "u-1", updatedAt: 1 }],
      reviewedAt: Date.now(),
    },
  };
  localStorage.setItem(
    PIN_KEY,
    JSON.stringify({
      ...pin,
      key: JSON.stringify({ ...pin.args, lengthMm: 1 }),
    }),
  );
  const tampered = render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(
    screen.queryByRole("region", {
      name: "A confirmed request may already be saved",
    }),
  ).toBeNull();
  tampered.unmount();
  localStorage.setItem(
    PIN_KEY,
    JSON.stringify({ ...pin, key: JSON.stringify(pin.args) }),
  );
  mocks.actorId = "user-b";
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(
    screen.queryByRole("region", {
      name: "A confirmed request may already be saved",
    }),
  ).toBeNull();
  expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toBeEnabled();
  // The other account's recovery copy is left for that account.
  expect(localStorage.getItem(PIN_KEY)).not.toBeNull();
  mocks.actorId = "user-a";
});
it("treats a stale refusal as answered: it unpins the request and offers a fresh review", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce(failedWrite("STALE_REVISION"));
  const { view, stop } = showOwned("view");
  try {
    reviewAllSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    await screen.findByText("Nothing was changed");
    expect(storedPins()).toEqual([]);
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).has("batchMeasureReview"),
      ).toBe(false),
    );
    expect(
      screen.queryByRole("button", { name: "Retry confirmed request" }),
    ).toBeNull();
    // The answered review is consumed: the unsaved draft is still protected.
    expect(screen.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(1.2);
    measureLive([]);
    view.rerender(ownedTree("view"));
    fireEvent.click(
      screen.getByRole("button", { name: "Load current and review again" }),
    );
    confirmSameSize();
    mocks.write.mockResolvedValueOnce(sameSizeReceipt);
    fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    await screen.findByText("Dimensions applied to 2 units");
    const [stale, fresh] = mocks.write.mock.calls.map(
      (call) => call[1] as { requestId: string; expectedRevision: number },
    );
    expect(fresh!.expectedRevision).toBe(2);
    expect(fresh!.requestId).not.toBe(stale!.requestId);
  } finally {
    view.unmount();
    stop();
  }
});
it("keeps a replaced selected unit's label and requires removing it before a new review", () => {
  sameSizeBatch();
  const view = render(component());
  fillSameSize();
  // Another repack replaced P-101 with a new unit and advanced the revision.
  data = {
    ...data,
    batch: { ...data.batch, revision: 2 },
    units: data.units.map((unit) =>
      unit._id === "u-1" ? { ...unit, _id: "u-9", code: "P-109" } : unit,
    ),
  };
  view.rerender(component());
  fireEvent.click(
    screen.getByRole("button", { name: "Use the current batch" }),
  );
  const removed = screen.getByRole("checkbox", { name: /P-101/ });
  expect(removed).toBeChecked();
  expect(
    screen.getByText(
      "No longer part of this batch: remove it before reviewing",
    ),
  ).toBeVisible();
  confirmSameSize();
  expect(
    screen.getByRole("button", { name: "Review dimensions" }),
  ).toBeDisabled();
  fireEvent.click(removed);
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  expect(screen.getByText("Units: P-102, P-103")).toBeVisible();
});
it("explains why a batch tab is locked next to the tabs", () => {
  sameSizeBatch();
  render(component());
  fillSameSize();
  const repack = screen.getByRole("button", { name: "Edit available units" });
  expect(repack).toBeDisabled();
  expect(repack).toHaveAccessibleDescription(
    "Finish or clear the same-size measurement before editing packing.",
  );
});
it("corrects one measured unit in place through the versioned override", async () => {
  sameSizeBatch();
  mocks.write.mockResolvedValueOnce({
    ...sameSizeReceipt,
    value: { ...sameSizeReceipt.value, applied: ["u-5"], skipped: [] },
  } as typeof sameSizeReceipt);
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  fireEvent.click(screen.getByRole("button", { name: "Correct size · P-105" }));
  expect(screen.getByLabelText(/^Height \(m\)(?! ·)/)).toHaveValue(1.4);
  fireEvent.change(screen.getByLabelText(/^Height \(m\)(?! ·)/), {
    target: { value: "1.3" },
  });
  confirmSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Review dimensions" }));
  expect(
    screen.getByText("Correct P-105 to 1.2 m × 1 m × 1.3 m"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Correct P-105" }));
  await screen.findByText("P-105 corrected");
  const [name, args] = mocks.write.mock.calls[0]!;
  expect(name).toBe("finishedGoods/batchManagement:overrideUnitMeasurement");
  expect(args).toMatchObject({
    unitId: "u-5",
    expectedUnitVersion: data.units[4]!.updatedAt,
    contractVersion: 1,
    lengthMm: 1200,
    widthMm: 1000,
    heightMm: 1300,
    dimensionsChecked: true,
  });
  expect(args).not.toHaveProperty("weightKg");
});
it("suggests the batch's known size without applying or confirming it", () => {
  sameSizeBatch();
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(
    screen.getByText("Suggested size from P-105: 1.2 m × 1 m × 1.4 m"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Use suggested size" }));
  expect(screen.getByLabelText(/^Height \(m\)(?! ·)/)).toHaveValue(1.4);
  expect(
    screen.getByRole("checkbox", { name: /All selected units/ }),
  ).not.toBeChecked();
  expect(mocks.write).not.toHaveBeenCalled();
});

function otherTabPin(requestId: string, unitId: string, code: string) {
  const args = {
    warehouseId: "warehouse-a",
    batchId: "batch-a",
    expectedRevision: 1,
    lengthMm: 1100,
    widthMm: 1000,
    heightMm: 900,
    dimensionsChecked: true,
    unitIds: [unitId],
    expectedUnitVersions: [{ unitId, updatedAt: 1000 }],
    reviewedAt: Date.now(),
  };
  const pin = {
    v: 1,
    actor: "batch-measure:user-a",
    orgId: "org-a",
    kind: "default",
    labels: { [unitId]: code },
    requestId,
    args,
    key: JSON.stringify(args),
  };
  localStorage.setItem(PIN_PREFIX + requestId, JSON.stringify(pin));
  return { ...args, requestId };
}
it("keeps another tab's pending request when this tab's request completes, then recovers it explicitly", async () => {
  sameSizeBatch();
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  const first = showOwned("view");
  reviewAllSameSize();
  fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
  await screen.findByRole("button", { name: "Retry confirmed request" });
  // Tab B pinned its own uncertain request for this batch meanwhile.
  const tabB = otherTabPin(
    "22222222-2222-2222-2222-222222222222",
    "u-3",
    "P-103",
  );
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry confirmed request" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  expect(storedPins().map((pin) => pin.requestId)).toEqual([tabB.requestId]);
  first.view.unmount();
  first.stop();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    fireEvent.click(
      screen.getByRole("button", { name: "Same-size dimensions" }),
    );
    const pending = screen.getByRole("region", {
      name: "A confirmed request may already be saved",
    });
    expect(within(pending).getAllByRole("listitem")).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Review dimensions" }),
    ).toBeNull();
    fireEvent.click(
      within(pending).getByRole("button", {
        name: "Review confirmed request · P-103",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry confirmed request" }),
    );
    await screen.findByText("Dimensions applied to 2 units");
    expect(mocks.write.mock.calls.at(-1)![1]).toEqual(tabB);
    expect(storedPins()).toEqual([]);
  } finally {
    view.unmount();
    stop();
  }
});
it("lists several pending requests and resolves them one at a time", async () => {
  sameSizeBatch();
  const a = otherTabPin("33333333-3333-3333-3333-333333333333", "u-1", "P-101");
  const b = otherTabPin("44444444-4444-4444-4444-444444444444", "u-2", "P-102");
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  const pending = screen.getByRole("region", {
    name: "A confirmed request may already be saved",
  });
  expect(within(pending).getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(
    within(pending).getByRole("button", {
      name: "Discard and start again · P-101",
    }),
  );
  expect(storedPins().map((pin) => pin.requestId)).toEqual([b.requestId]);
  fireEvent.click(
    screen.getByRole("button", { name: "Review confirmed request · P-102" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Retry confirmed request" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write.mock.calls[0]![1]).toEqual(b);
  expect(mocks.write.mock.calls.some((call) => call[1] === a)).toBe(false);
  expect(storedPins()).toEqual([]);
});
it("re-offers an answered request whose cleanup failed, only to its own account, and replays it", async () => {
  sameSizeBatch();
  const pin = otherTabPin(
    "55555555-5555-5555-5555-555555555555",
    "u-1",
    "P-101",
  );
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new Error("QUOTA");
    });
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  const first = render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Review confirmed request · P-101" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Retry confirmed request" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  remove.mockRestore();
  expect(storedPins()).toHaveLength(1);
  first.unmount();
  mocks.actorId = "user-b";
  const other = render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  expect(
    screen.queryByRole("region", {
      name: "A confirmed request may already be saved",
    }),
  ).toBeNull();
  other.unmount();
  mocks.actorId = "user-a";
  mocks.write.mockResolvedValueOnce({
    ...sameSizeReceipt,
    value: { ...sameSizeReceipt.value, replayed: true },
  });
  render(component());
  fireEvent.click(screen.getByRole("button", { name: "Same-size dimensions" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Review confirmed request · P-101" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Retry confirmed request" }),
  );
  await screen.findByText("Dimensions applied to 2 units");
  expect(mocks.write.mock.calls[1]![1]).toEqual(pin);
  expect(storedPins()).toEqual([]);
});

function panel() {
  return (
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <BatchMeasurementDefaults
        data={data}
        warehouseId="warehouse-a"
        visible
        onStateChange={() => {}}
        onSaved={() => {}}
      />
    </NextIntlClientProvider>
  );
}
const pendingIn = (root: HTMLElement) =>
  within(root).queryByRole("region", {
    name: "A confirmed request may already be saved",
  });
it("keeps two mounted views of one batch in step as pins are added and removed, in this tab and others", async () => {
  sameSizeBatch();
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  const one = render(panel());
  const two = render(panel());
  const first = within(one.container);
  fireEvent.click(first.getByRole("button", { name: "Select all 3 units" }));
  for (const [field, value] of [
    ["Length", "1.2"],
    ["Width", "1"],
    ["Height", "0.9"],
  ] as const)
    fireEvent.change(first.getByLabelText(new RegExp(`^${field} \\(m\\)`)), {
      target: { value },
    });
  fireEvent.click(first.getByRole("checkbox", { name: /All selected units/ }));
  fireEvent.click(first.getByRole("button", { name: "Review dimensions" }));
  fireEvent.click(first.getByRole("button", { name: "Apply to 3 units" }));
  await first.findByRole("button", { name: "Retry confirmed request" });
  // The other view learns of the pending request at once and locks itself.
  expect(pendingIn(two.container)).not.toBeNull();
  expect(
    within(two.container).queryByRole("button", { name: "Review dimensions" }),
  ).toBeNull();
  mocks.write.mockResolvedValueOnce(sameSizeReceipt);
  fireEvent.click(
    first.getByRole("button", { name: "Retry confirmed request" }),
  );
  await first.findByText("Dimensions applied to 2 units");
  await waitFor(() => expect(pendingIn(two.container)).toBeNull());
  // Another tab pins a request; this tab hears the storage event.
  const other = otherTabPin(
    "66666666-6666-6666-6666-666666666666",
    "u-3",
    "P-103",
  );
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: PIN_PREFIX + other.requestId }),
    );
  });
  expect(
    within(pendingIn(two.container)!).getByRole("button", {
      name: "Review confirmed request · P-103",
    }),
  ).toBeVisible();
  // An unrelated scope's event is ignored.
  localStorage.setItem(
    "fg-batch-measure-pin:batch-measure:user-a:org-a:warehouse-a:batch-z:x",
    "{}",
  );
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "unrelated" }));
  });
  expect(
    within(pendingIn(two.container)!).getAllByRole("listitem"),
  ).toHaveLength(1);
});
it("never resends a recovery copy once it is past the server replay window", async () => {
  sameSizeBatch();
  const DAY = 24 * 60 * 60 * 1000;
  mocks.write.mockRejectedValueOnce(new Error("OFFLINE"));
  const start = Date.now();
  const view = render(panel());
  const ui = within(view.container);
  fireEvent.click(ui.getByRole("button", { name: "Select all 3 units" }));
  fireEvent.click(ui.getByRole("button", { name: "Use suggested size" }));
  fireEvent.click(ui.getByRole("checkbox", { name: /All selected units/ }));
  fireEvent.click(ui.getByRole("button", { name: "Review dimensions" }));
  fireEvent.click(ui.getByRole("button", { name: "Apply to 3 units" }));
  await ui.findByRole("button", { name: "Retry confirmed request" });
  const clock = vi.spyOn(Date, "now").mockReturnValue(start + 30 * DAY);
  try {
    view.rerender(panel());
    const retry = ui.getByRole("button", { name: "Retry confirmed request" });
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    view.unmount();
    const later = render(panel());
    const pending = pendingIn(later.container)!;
    expect(
      within(pending).getByText(
        "Too old to confirm safely: check the batch, then discard this request",
      ),
    ).toBeVisible();
    expect(
      within(pending).queryByRole("button", {
        name: /^Review confirmed request/,
      }),
    ).toBeNull();
    fireEvent.click(
      within(pending).getByRole("button", { name: /^Discard and start again/ }),
    );
    expect(storedPins()).toEqual([]);
    expect(mocks.write).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});
it("resets the form and recovery when the live actor changes, keeping each actor's copies on disk", () => {
  sameSizeBatch();
  const mine = otherTabPin(
    "77777777-7777-7777-7777-777777777777",
    "u-1",
    "P-101",
  );
  const view = render(panel());
  const ui = within(view.container);
  expect(pendingIn(view.container)).not.toBeNull();
  fireEvent.click(
    ui.getByRole("button", { name: /^Review confirmed request/ }),
  );
  expect(
    ui.getByRole("region", { name: "Confirm same-size dimensions" }),
  ).toBeVisible();
  mocks.actorId = "user-b";
  view.rerender(panel());
  expect(pendingIn(view.container)).toBeNull();
  expect(
    ui.queryByRole("region", { name: "Confirm same-size dimensions" }),
  ).toBeNull();
  expect(ui.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(null);
  fireEvent.change(ui.getByLabelText(/^Length \(m\)(?! ·)/), {
    target: { value: "0.5" },
  });
  expect(storedPins().map((pin) => pin.requestId)).toEqual([mine.requestId]);
  // Signing out also clears the visible draft.
  mocks.authLoaded = false;
  view.rerender(panel());
  expect(ui.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(null);
  mocks.authLoaded = true;
  mocks.actorId = "user-a";
  view.rerender(panel());
  expect(
    within(pendingIn(view.container)!).getByRole("button", {
      name: "Review confirmed request · P-101",
    }),
  ).toBeVisible();
  expect(ui.getByLabelText(/^Length \(m\)(?! ·)/)).toHaveValue(null);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("retries a lost same-size response in place and consumes the review before the next native Back", async () => {
  sameSizeBatch();
  mocks.write
    .mockRejectedValueOnce(new Error("OFFLINE"))
    .mockResolvedValueOnce(sameSizeReceipt);
  const { view, stop } = showOwned("view");
  try {
    reviewAllSameSize();
    fireEvent.click(screen.getByRole("button", { name: "Apply to 3 units" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Retry confirmed request" }),
    );
    await screen.findByText("Dimensions applied to 2 units");
    expect(mocks.write.mock.calls[1]![1]).toEqual(
      mocks.write.mock.calls[0]![1],
    );
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).has("batchMeasureReview"),
      ).toBe(false),
    );
    expect(mocks.close).not.toHaveBeenCalled();
    expect(storedPins()).toEqual([]);
  } finally {
    view.unmount();
    stop();
  }
});
