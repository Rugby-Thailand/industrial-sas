import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodProduct,
  measuredPalletDetail,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { onNavigationBlocked } from "@/lib/navigationGuard";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { batchTestResponse } from "@tests/fixtures/paginationTestAdapter";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  write: vi.fn(),
  organizationId: "org-a",
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceModule>();
  return {
    ...actual,
    useWorkspace: () => ({
      ...actual.useWorkspace(),
      organization: { id: mocks.organizationId, name: "Warehouse team" },
    }),
  };
});
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: (scope: string) => `${scope}:audit-user`,
}));
vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => true }));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : batchTestResponse(
          getFunctionName(ref),
          mocks.query(getFunctionName(ref), args),
          args,
        ),
  useMutation: () =>
    Object.assign(mocks.write, { withOptimisticUpdate: () => mocks.write }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        window.addEventListener("app-query-state", listener);
        window.addEventListener("popstate", listener);
        return () => {
          window.removeEventListener("app-query-state", listener);
          window.removeEventListener("popstate", listener);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(search);
  },
}));
vi.mock("@/i18n/navigation", () => {
  const navigate = (href: string, mode: "pushState" | "replaceState") => {
    window.history[mode](
      {},
      "",
      /^\/(en|th)(\/|$)/.test(href)
        ? href
        : `/${window.location.pathname.split("/")[1]}${href}`,
    );
    window.dispatchEvent(new Event("app-query-state"));
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => ({
      push: (href: string) => navigate(href, "pushState"),
      replace: (href: string) => navigate(href, "replaceState"),
    }),
  };
});
import { PackingScreen } from "./PackingScreen";
import { ProductScreen } from "./ProductScreen";
import { ProductBatches } from "./ProductBatches";
const unit = {
  ...measuredPalletDetail.pallet,
  _id: "unit-a",
  code: "P-A",
  preparationBatchId: "batch-a",
  editable: true,
  lockReason: null,
};
const batch = {
  _id: "batch-a",
  productId: "product-a",
  status: "CREATED",
  revision: 1,
  totalQuantity: 50,
  storageFormat: "PALLET",
  splitMode: "MANUAL",
  packages: [],
};
let stopHistory: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.organizationId = "org-a";
  clearCursorPositions();
  mocks.write.mockReset();
  mocks.query.mockImplementation((name: string) =>
    name.endsWith(":getProduct")
      ? querySuccess(finishedGoodProduct)
      : name.endsWith(":get")
        ? querySuccess({ product: finishedGoodProduct, batch, units: [unit] })
        : querySuccess({
            batches: [{ batch, units: [unit], history: [], editable: true }],
            legacyUnits: [],
          }),
  );
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/warehouse?search=origin#stock",
  );
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  stopHistory?.();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
const url = () =>
  window.location.pathname + window.location.search + window.location.hash;
async function back() {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
}
function show(ui: ReactNode) {
  return renderWithIntl(
    <NavigationGuardProvider>{ui}</NavigationGuardProvider>,
    { locale: "en", workspace: false, preserveProviders: true },
  );
}
function packingReview() {
  fireEvent.click(
    screen.getByRole("button", { name: "Exact measurements (optional)" }),
  );
  const fields: [string, string][] = [
    ["Batch total quantity", "50"],
    ["Quantity per pallet", "50"],
    ["Length (m)", "1"],
    ["Width (m)", "1"],
    ["Height (m)", "1"],
  ];
  for (const [name, value] of fields)
    fireEvent.change(screen.getByRole("spinbutton", { name }), {
      target: { value },
    });
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I checked this unit/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Review and create" }));
}
it("native Back closes Packing review before page departure and retains draft", async () => {
  const path =
    "/en/finished-goods/products/product-a/packing?search=keep#units";
  window.history.pushState({}, "", path);
  show(<PackingScreen productId="product-a" />);
  packingReview();
  expect(
    screen.getByRole("dialog", { name: "Review storage units" }),
  ).toBeVisible();
  await back();
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Review storage units" }),
    ).not.toBeInTheDocument(),
  );
  expect(url()).toBe(path);
  expect(
    screen.getByRole("spinbutton", { name: "Batch total quantity" }),
  ).toHaveValue(50);
});
it("explicit Packing review Close consumes its entry before the next Back", async () => {
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/products/product-a/packing?search=keep#units",
  );
  show(<PackingScreen productId="product-a" />);
  packingReview();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});
it("pristine product Cancel consumes its task entry and restores catalogue state", async () => {
  window.history.pushState(
    {},
    "",
    "/th/finished-goods?search=kept&tab=products#catalogue",
  );
  window.history.pushState({}, "", "/en/finished-goods/new");
  show(<ProductScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(url()).toBe("/th/finished-goods?search=kept&tab=products#catalogue"),
  );
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});
it("ProductBatches Forward after conditional manager closure removes its invisible foreground entry", async () => {
  const path = "/en/finished-goods/products/product-a?search=keep#batches";
  window.history.pushState({}, "", path);
  show(
    <ProductBatches warehouseId="warehouse-a" product={finishedGoodProduct} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "View storage batch-a" }),
  );
  expect(await screen.findByRole("dialog")).toBeVisible();
  await back();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await act(async () => {
    window.history.forward();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
  await waitFor(() => expect(url()).toBe(path));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});

it("Packing Forward and remount restore the retained batch draft without writing", async () => {
  const path =
    "/en/finished-goods/products/product-a/packing?search=keep#units";
  window.history.pushState({}, "", path);
  const view = show(<PackingScreen productId="product-a" />);
  packingReview();
  await back();
  await act(async () => {
    window.history.forward();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
  expect(
    await screen.findByRole("dialog", { name: "Review storage units" }),
  ).toBeVisible();
  await back();
  view.unmount();
  show(<PackingScreen productId="product-a" />);
  expect(
    screen.getByRole("spinbutton", { name: "Batch total quantity" }),
  ).toHaveValue(50);
  expect(mocks.write).not.toHaveBeenCalled();
  expect(url()).toBe(path);
});

it("ProductBatches explicit manager Close consumes its entry before the next Back", async () => {
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/products/product-a?search=keep#batches",
  );
  show(
    <ProductBatches warehouseId="warehouse-a" product={finishedGoodProduct} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "View storage batch-a" }),
  );
  expect(await screen.findByRole("dialog")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});

it("direct pristine product Cancel uses the validated catalogue parent", async () => {
  stopHistory?.();
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/finished-goods/new?search=task#new",
  );
  stopHistory = trackAppHistory();
  show(<ProductScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(url()).toBe("/en/finished-goods"));
  expect(window.history.state?.appNavigationIndex).toBe(0);
});

it("Packing native Back protects the pending create and the successful receipt consumes its review entry", async () => {
  let resolveWrite: ((value: unknown) => void) | undefined;
  const pending = new Promise<unknown>((resolve) => {
    resolveWrite = resolve;
  });
  mocks.write.mockReturnValue(pending);
  const path =
    "/en/finished-goods/products/product-a/packing?search=keep#units";
  window.history.pushState({}, "", path);
  show(<PackingScreen productId="product-a" />);
  packingReview();
  fireEvent.click(screen.getByRole("button", { name: /^Confirm create/ }));
  await waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  const blocked = vi.fn();
  const unsubscribe = onNavigationBlocked(blocked);
  try {
    await back();
    await waitFor(() => expect(blocked).toHaveBeenCalled());
    expect(url()).toContain("/en/finished-goods/products/product-a/packing");
    expect(
      screen.getByRole("dialog", { name: "Review storage units" }),
    ).toBeVisible();
  } finally {
    unsubscribe();
  }
  await act(async () => {
    resolveWrite?.({
      ok: true,
      requestId: "request-a",
      value: {
        written: true,
        documentId: "batch-a",
        batchId: "batch-a",
        revision: 1,
        replayed: false,
        palletIds: ["unit-a"],
      },
    });
    await pending;
  });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Review or edit this batch" }),
    ).toBeVisible(),
  );
  expect(
    screen.queryByRole("dialog", { name: "Review storage units" }),
  ).not.toBeInTheDocument();
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});
const lockedDoc = (id: string, editable: boolean) => ({
  ...unit,
  _id: id,
  code: `P-${id}`,
  quantity: 25,
  lengthMm: 1000,
  widthMm: 1000,
  heightMm: 1000,
  weightKg: undefined,
  fillPercent: undefined,
  editable,
});
/** Edit unit B while editable, then reopen after unit A was locked. */
function openLockedAvailableReview() {
  const shared = {
    quantity: 25,
    lengthMm: 1000,
    widthMm: 1000,
    heightMm: 1000,
  };
  const created = {
    ...batch,
    totalQuantity: 50,
    packages: [
      { ...shared, dimensionsChecked: true },
      { ...shared, dimensionsChecked: true },
    ],
  };
  const answer = (locked: boolean) => (name: string) =>
    name.endsWith(":getBatch")
      ? querySuccess({
          batch: created,
          product: finishedGoodProduct,
          units: [lockedDoc("A", !locked), lockedDoc("B", true)],
          editable: !locked,
        })
      : name.endsWith(":replacementLabels")
        ? querySuccess({
            revision: 2,
            retired: [{ id: "B", code: "P-B", quantity: 25 }],
            replacements: [{ id: "C", code: "P-C", quantity: 25 }],
          })
        : querySuccess(finishedGoodProduct);
  mocks.query.mockImplementation(answer(false));
  const path = "/en/finished-goods/batches/batch-a?search=keep#units";
  window.history.pushState({}, "", path);
  const first = show(<PackingScreen batchId="batch-a" />);
  fireEvent.click(
    screen.getByRole("button", { name: "pallet 2", pressed: false }),
  );
  fireEvent.change(screen.getByRole("spinbutton", { name: "Length (m)" }), {
    target: { value: "1.1" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I checked this unit/ }),
  );
  first.unmount();
  mocks.query.mockImplementation(answer(true));
  show(<PackingScreen batchId="batch-a" />);
  fireEvent.click(
    screen.getByRole("button", { name: "Review available unit changes" }),
  );
  expect(
    screen.getByRole("dialog", { name: "Save available units" }),
  ).toBeVisible();
  return path;
}
it("native Back closes the available-units review before page departure and retains the locked draft", async () => {
  const path = openLockedAvailableReview();
  await back();
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Save available units" }),
    ).not.toBeInTheDocument(),
  );
  expect(url()).toBe(path);
  expect(
    screen.getByRole("button", { name: "Review available unit changes" }),
  ).toBeEnabled();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("explicit available-units review Close consumes its entry before the next Back", async () => {
  openLockedAvailableReview();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});
it("the accepted available-units save consumes its review entry before the next Back", async () => {
  openLockedAvailableReview();
  let resolveWrite: ((value: unknown) => void) | undefined;
  const pending = new Promise<unknown>((resolve) => {
    resolveWrite = resolve;
  });
  mocks.write.mockReturnValue(pending);
  fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
  await waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  // While the partial repack is in flight, Back stays on the review.
  const blocked = vi.fn();
  const unsubscribe = onNavigationBlocked(blocked);
  try {
    await back();
    await waitFor(() => expect(blocked).toHaveBeenCalled());
    expect(
      screen.getByRole("dialog", { name: "Save available units" }),
    ).toBeVisible();
  } finally {
    unsubscribe();
  }
  await act(async () => {
    resolveWrite?.({
      ok: true,
      requestId: "repack",
      value: { written: true, documentId: "receipt-2", replayed: false },
    });
    await pending;
  });
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Available units saved" }),
    ).toBeVisible(),
  );
  expect(mocks.write.mock.calls[0]?.[0]).toMatchObject({
    unitIds: ["B"],
    expectedRevision: 1,
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  // Labels are listed only once the receipt's revision is the live one.
  expect(
    screen.getByText(
      "Waiting for the saved version to load. Editing resumes when it arrives.",
    ),
  ).toBeVisible();
  expect(screen.queryByRole("link", { name: "P-C" })).not.toBeInTheDocument();
  await back();
  await waitFor(() => expect(url()).toBe("/en/warehouse?search=origin#stock"));
});
const packingSaveCopy = {
  en: {
    total: "Batch total quantity",
    perUnit: "Quantity per pallet",
    save: "Save draft",
    saving: "Saving…",
    hint: "Retry the same request to recover the result safely. Do not start a new batch.",
    retry: "Retry saved request",
    stale:
      "This record changed in another session. Reload the latest version before saving.",
    saved: "Draft saved. No storage units have been created.",
    keep: "Keep editing",
  },
  th: {
    total: "จำนวนสินค้ารวมของชุดนี้",
    perUnit: /^จำนวนต่อ/,
    save: "บันทึกฉบับร่าง",
    saving: "กำลังบันทึก…",
    hint: "ลองคำขอเดิมเพื่อตรวจสอบผลอย่างปลอดภัย อย่าเริ่มชุดใหม่",
    retry: "ลองคำขอเดิมอีกครั้ง",
    stale:
      "ข้อมูลนี้เปลี่ยนจากการใช้งานอื่นแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก",
    saved: "บันทึกฉบับร่างแล้ว ยังไม่ได้สร้างหน่วยจัดเก็บ",
    keep: "แก้ไขต่อ",
  },
};
function packingDraft(locale: "en" | "th") {
  const text = packingSaveCopy[locale];
  window.history.pushState(
    {},
    "",
    `/${locale}/finished-goods/products/product-a/packing?search=keep#units`,
  );
  renderWithIntl(
    <NavigationGuardProvider>
      <PackingScreen productId="product-a" />
    </NavigationGuardProvider>,
    { locale, workspace: false, preserveProviders: true },
  );
  fireEvent.change(screen.getByRole("spinbutton", { name: text.total }), {
    target: { value: "100" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: text.perUnit }), {
    target: { value: "50" },
  });
  return text;
}
it.each(["en", "th"] as const)(
  "%s: Packing save draft receipt: native Back during pending stays, a lost response keeps the exact retry, and a stale retry is refused (UX-176)",
  async (locale) => {
    let lose!: (error: Error) => void;
    mocks.write
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          lose = reject;
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        requestId: "request-a",
        value: { written: false, error: { code: "STALE_REVISION" } },
      });
    const text = packingDraft(locale);
    const page = url();
    fireEvent.click(screen.getByRole("button", { name: text.save }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
    const sending = screen
      .getAllByText(text.saving)
      .find((node) => node.closest("[role=status]"));
    expect(sending).toBeVisible();
    const blocked = vi.fn();
    const unsubscribe = onNavigationBlocked(blocked);
    try {
      await back();
      await waitFor(() => expect(blocked).toHaveBeenCalled());
      expect(url()).toBe(page);
    } finally {
      unsubscribe();
    }
    await act(async () => lose(new Error("Lost response")));
    // Settled, the blocked Back asks about the dirty draft; keep editing.
    fireEvent.click(await screen.findByRole("button", { name: text.keep }));
    const retry = await screen.findByRole("button", { name: text.retry });
    const uncertain = retry.closest("[tabindex='-1']") as HTMLElement;
    expect(uncertain).toHaveTextContent(text.hint);
    expect(
      JSON.parse(
        localStorage.getItem(
          "fg-batch-packing:audit-user:warehouse-a:new:product-a",
        )!,
      ).pending,
    ).toBeDefined();
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
    expect(mocks.write.mock.calls[1]?.[0]).toEqual(
      mocks.write.mock.calls[0]?.[0],
    );
    await waitFor(() =>
      expect(within(uncertain).getByRole("alert")).toHaveTextContent(
        text.stale,
      ),
    );
    // A definite refusal releases the command and its retry; focus stays here.
    expect(
      screen.queryByRole("button", { name: text.retry }),
    ).not.toBeInTheDocument();
    expect(uncertain).toHaveFocus();
    expect(
      JSON.parse(
        localStorage.getItem(
          "fg-batch-packing:audit-user:warehouse-a:new:product-a",
        )!,
      ).pending,
    ).toBeUndefined();
    expect(url()).toBe(page);
  },
);
/** Both packing routes render PackingScreen; a new route is a new mount. */
function PackingRoutes() {
  const path = useSyncExternalStore(
    (listener) => {
      window.addEventListener("app-query-state", listener);
      window.addEventListener("popstate", listener);
      return () => {
        window.removeEventListener("app-query-state", listener);
        window.removeEventListener("popstate", listener);
      };
    },
    () => window.location.pathname,
  );
  const batchId = /\/finished-goods\/batches\/([^/]+)$/.exec(path)?.[1];
  return batchId ? (
    <PackingScreen key={path} batchId={batchId} />
  ) : path.endsWith("/products/product-a/packing") ? (
    <PackingScreen key={path} productId="product-a" />
  ) : null;
}
const draftBatch = {
  ...batch,
  status: "DRAFT",
  revision: 1,
  totalQuantity: 100,
  splitMode: "CAPACITY",
  capacity: 50,
  packages: [
    { quantity: 50, dimensionsChecked: false },
    { quantity: 50, dimensionsChecked: false },
  ],
};
const batchDraftKey = "fg-batch-packing:audit-user:warehouse-a:batch:batch-a";
const newDraftKey = "fg-batch-packing:audit-user:warehouse-a:new:product-a";
const noticeKey = (
  organization = "org-a",
  warehouse = "warehouse-a",
  batchId = "batch-a",
) =>
  `fg-packing-saved:fg-batch-packing:audit-user:${organization}:${warehouse}:${batchId}`;
const notice = (revision = 1, expiresAt = Date.now() + 30_000) =>
  JSON.stringify({
    requestId: "00000000-0000-4000-8000-000000000001",
    revision,
    expiresAt,
  });
const savedAnswer = {
  ok: true,
  requestId: "request-a",
  value: {
    written: true,
    documentId: "batch-a",
    batchId: "batch-a",
    revision: 1,
    replayed: true,
    palletIds: [] as string[],
  },
};
function liveDraftBatch(revision = 1) {
  mocks.query.mockImplementation((name: string) =>
    name.endsWith(":getBatch")
      ? querySuccess({
          batch: { ...draftBatch, revision },
          product: finishedGoodProduct,
          units: [],
          editable: true,
        })
      : querySuccess(finishedGoodProduct),
  );
}
function mountRoutes(locale: "en" | "th" = "en") {
  return renderWithIntl(
    <NavigationGuardProvider>
      <PackingRoutes />
    </NavigationGuardProvider>,
    { locale, workspace: false, preserveProviders: true },
  );
}
function fillNewBatch(locale: "en" | "th") {
  const text = packingSaveCopy[locale];
  fireEvent.change(screen.getByRole("spinbutton", { name: text.total }), {
    target: { value: "100" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: text.perUnit }), {
    target: { value: "50" },
  });
}
it.each(["en", "th"] as const)(
  "%s: a new batch's exact-retried draft save hands one notice to the batch route remount and keeps the origin Back (UX-176)",
  async (locale) => {
    const text = packingSaveCopy[locale];
    liveDraftBatch();
    let answer!: (value: unknown) => void;
    mocks.write
      .mockRejectedValueOnce(new Error("Lost response"))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
    window.history.pushState(
      {},
      "",
      `/${locale}/finished-goods/products/product-a/packing?search=keep#units`,
    );
    const view = mountRoutes(locale);
    fillNewBatch(locale);
    fireEvent.click(screen.getByRole("button", { name: text.save }));
    fireEvent.click(await screen.findByRole("button", { name: text.retry }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
    expect(mocks.write.mock.calls[1]?.[0]).toEqual(
      mocks.write.mock.calls[0]?.[0],
    );
    // Back while the exact retry is pending stays on the packing page.
    const blocked = vi.fn();
    const unsubscribe = onNavigationBlocked(blocked);
    try {
      await back();
      await waitFor(() => expect(blocked).toHaveBeenCalled());
    } finally {
      unsubscribe();
    }
    expect(url()).toContain("/products/product-a/packing");
    await act(async () => answer(savedAnswer));
    await waitFor(() =>
      expect(url()).toBe(`/${locale}/finished-goods/batches/batch-a`),
    );
    // The batch route's own mount claims the notice once.
    const shown = await screen.findByText(text.saved);
    expect(shown.closest("[data-write-receipt]")).toBeVisible();
    expect(sessionStorage.getItem(noticeKey())).toBeNull();
    // No draft record carries the notice.
    expect(localStorage.getItem(batchDraftKey)).not.toContain("expiresAt");
    expect(localStorage.getItem(newDraftKey)).toBeNull();
    view.unmount();
    mountRoutes(locale);
    expect(screen.getByRole("button", { name: text.save })).toBeInTheDocument();
    expect(screen.queryByText(text.saved)).toBeNull();
    await back();
    await waitFor(() =>
      expect(url()).toBe("/en/warehouse?search=origin#stock"),
    );
  },
);
it("an old new-batch save replay keeps a newer destination draft byte-for-byte and shows no displaced notice (UX-176)", async () => {
  liveDraftBatch();
  let answer!: (value: unknown) => void;
  mocks.write.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/products/product-a/packing?search=keep#units",
  );
  mountRoutes();
  fillNewBatch("en");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  // Another tab already handled this answer and kept editing at revision 2.
  const sending = JSON.parse(localStorage.getItem(newDraftKey)!);
  const newer = JSON.stringify({
    ...sending,
    pending: undefined,
    batchId: "batch-a",
    revision: 2,
    lot: "NEWER-TAB",
  });
  localStorage.setItem(batchDraftKey, newer);
  await act(async () => answer(savedAnswer));
  await waitFor(() => expect(url()).toBe("/en/finished-goods/batches/batch-a"));
  expect(localStorage.getItem(batchDraftKey)).toBe(newer);
  expect(sessionStorage.getItem(noticeKey())).toBeNull();
  expect(
    screen.queryByText("Draft saved. No storage units have been created."),
  ).toBeNull();
});
it("two batch mounts never show the same claimed notice (UX-176)", () => {
  liveDraftBatch();
  sessionStorage.setItem(noticeKey(), notice());
  window.history.pushState({}, "", "/en/finished-goods/batches/batch-a");
  show(
    <>
      <PackingScreen batchId="batch-a" />
      <PackingScreen batchId="batch-a" />
    </>,
  );
  expect(
    screen.getAllByText("Draft saved. No storage units have been created."),
  ).toHaveLength(1);
  expect(sessionStorage.getItem(noticeKey())).toBeNull();
});
it.each([
  ["a newer live revision", 1, 2, 30_000],
  ["an expired notice", 1, 1, -1],
  ["a far-future expiry", 1, 1, 10 * 60_000],
  ["a displaced draft revision", 3, 1, 30_000],
] as const)(
  "a valid same-scope notice for %s is consumed without being shown (UX-176)",
  (_case, noticeRevision, liveRevision, expiresIn) => {
    liveDraftBatch(liveRevision);
    sessionStorage.setItem(
      noticeKey(),
      notice(noticeRevision, Date.now() + expiresIn),
    );
    window.history.pushState({}, "", "/en/finished-goods/batches/batch-a");
    show(<PackingScreen batchId="batch-a" />);
    expect(
      screen.queryByText("Draft saved. No storage units have been created."),
    ).toBeNull();
    expect(sessionStorage.getItem(noticeKey())).toBeNull();
  },
);
it.each([
  ["another organization", noticeKey("org-b")],
  ["another warehouse", noticeKey("org-a", "warehouse-b")],
  ["another batch", noticeKey("org-a", "warehouse-a", "batch-b")],
  [
    "another actor",
    "fg-packing-saved:fg-batch-packing:other-user:org-a:warehouse-a:batch-a",
  ],
])(
  "a valid notice for %s is neither shown nor claimed (UX-176)",
  (_case, key) => {
    liveDraftBatch();
    const stored = notice();
    sessionStorage.setItem(key, stored);
    window.history.pushState({}, "", "/en/finished-goods/batches/batch-a");
    show(<PackingScreen batchId="batch-a" />);
    expect(
      screen.queryByText("Draft saved. No storage units have been created."),
    ).toBeNull();
    expect(sessionStorage.getItem(key)).toBe(stored);
  },
);
it("a stored pending commit keeps its own recovery notice after reload, not the Save draft receipt (UX-176)", async () => {
  mocks.write.mockRejectedValueOnce(new Error("Lost response"));
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/products/product-a/packing?search=keep#units",
  );
  const view = show(<PackingScreen productId="product-a" />);
  packingReview();
  fireEvent.click(screen.getByRole("button", { name: /^Confirm create/ }));
  await waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  view.unmount();
  show(<PackingScreen productId="product-a" />);
  expect(screen.getByText("Checking the previous save")).toBeVisible();
  const retry = screen.getByRole("button", { name: "Retry saved request" });
  expect(document.querySelector("[data-write-receipt]")).toBeNull();
  mocks.write.mockResolvedValueOnce({
    ...savedAnswer,
    value: { ...savedAnswer.value, palletIds: ["unit-a"] },
  });
  fireEvent.click(retry);
  await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
  expect(mocks.write.mock.calls[1]?.[0]).toEqual(
    mocks.write.mock.calls[0]?.[0],
  );
});
it("an available-units repack refusal keeps its own errors and never becomes a save receipt (UX-176)", async () => {
  openLockedAvailableReview();
  mocks.write.mockResolvedValueOnce({
    ok: true,
    requestId: "repack",
    value: { written: false, error: { code: "STALE_REVISION" } },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
  const stale = packingSaveCopy.en.stale;
  const dialog = screen.getByRole("dialog", { name: "Save available units" });
  expect(await within(dialog).findByText(stale)).toBeVisible();
  // As before: the dialog and the page's own error line, nothing else.
  expect(screen.getAllByText(stale)).toHaveLength(2);
  expect(document.querySelector("[data-write-receipt]")).toBeNull();
  expect(
    screen.queryByRole("button", { name: packingSaveCopy.en.retry }),
  ).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getAllByText(stale)).toHaveLength(1);
  expect(document.querySelector("[data-write-receipt]")).toBeNull();
});
