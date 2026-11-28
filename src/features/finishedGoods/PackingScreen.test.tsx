import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import userEvent from "@testing-library/user-event";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { axe } from "jest-axe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
const mocks = vi.hoisted(() => ({
  canManage: true,
  actor: "user-a",
  warehouseId: "warehouse-a",
  extraWarehouses: [] as { id: string; code: string; name: string }[],
  selectWarehouse: vi.fn(),
  queryCalls: [] as { name: string; args: unknown }[],
  status: "ACTIVE",
  unit: "pieces",
  save: vi.fn(),
  commit: vi.fn(),
  repack: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  batch: null as unknown,
  batchEditable: true,
  units: [] as unknown[],
  deniedRead: undefined as string | undefined,
}));
vi.mock("@clerk/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: mocks.actor }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    ...finishedGoodsWorkspace,
    warehouses: [
      ...finishedGoodsWorkspace.warehouses,
      ...mocks.extraWarehouses,
    ],
    selectWarehouse: mocks.selectWarehouse,
    navigationPermissions: mocks.canManage
      ? finishedGoodsWorkspace.navigationPermissions
      : ["masterData.storageLayout.read"],
  }),
}));
vi.mock("convex/react", () => {
  const convex = {
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(ref).endsWith("saveBatchDraft")
        ? mocks.save
        : getFunctionName(ref).endsWith("repackAvailable")
          ? mocks.repack
          : mocks.commit,
    useQuery: (
      _ref: Parameters<typeof getFunctionName>[0],
      args: { batchId?: string },
    ) => {
      const name = getFunctionName(_ref);
      // A skipped query reads nothing.
      if ((args as unknown) === "skip") return undefined;
      mocks.queryCalls.push({ name, args });
      return name.endsWith(":replacementLabels")
        ? undefined
        : mocks.deniedRead
          ? queryDenied(mocks.deniedRead)
          : args.batchId
            ? querySuccess({
                batch: mocks.batch ?? serverBatch("CREATED", 1),
                product: {
                  ...finishedGoodProduct,
                  status: mocks.status,
                  unit: mocks.unit,
                },
                units: mocks.units,
                history: [],
                editable: mocks.batchEditable,
                blockedReason: mocks.batchEditable
                  ? undefined
                  : "BATCH_UNITS_RESERVED",
              })
            : querySuccess({
                ...finishedGoodProduct,
                status: mocks.status,
                unit: mocks.unit,
              });
    },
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
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodsWorkspace,
  finishedGoodProduct,
  queryDenied,
  querySuccess,
  writeFailure,
} from "@tests/fixtures/finished-goods-ui";
import { chooseOption } from "@tests/fixtures/select-control";
import { PackingScreen } from "./PackingScreen";
const key = "fg-batch-packing:user-a:warehouse-a:new:product-a";
const show = (batchId?: string, locale: "en" | "th" = "en", simple = false) => {
  const view = renderWithIntl(
    <PackingScreen {...(batchId ? { batchId } : { productId: "product-a" })} />,
    { locale, workspace: false },
  );
  if (!simple) {
    const advanced = screen.queryByRole("button", {
      name:
        locale === "th"
          ? "วัดขนาดละเอียด (ไม่บังคับ)"
          : "Exact measurements (optional)",
    });
    if (advanced) fireEvent.click(advanced);
  }
  return view;
};
const input = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("spinbutton", { name }), {
    target: { value },
  });
function split(total = "100", capacity = "50") {
  input("Batch total quantity", total);
  input("Quantity per pallet", capacity);
}
function selectUnit(n: number, name = "pallet") {
  fireEvent.click(
    screen.getByRole("button", { name: `${name} ${n}`, pressed: false }),
  );
}
const check = () =>
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I checked this unit/ }),
  );
function measure() {
  const advanced = screen.queryByRole("button", {
    name: "Exact measurements (optional)",
    pressed: false,
  });
  if (advanced) fireEvent.click(advanced);
  input("Length (m)", "1.001");
  input("Width (m)", "1");
  input("Height (m)", "1.4");
  check();
}
function prepare() {
  split();
  measure();
  selectUnit(2);
  measure();
}
function review() {
  fireEvent.click(screen.getByRole("button", { name: "Review and create" }));
}
function confirm() {
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm create 2 pallets" }),
  );
}
const packageValue = {
  quantity: 50,
  lengthMm: 1001,
  widthMm: 1000,
  heightMm: 1400,
  dimensionsChecked: true,
};
const serverBatch = (status = "DRAFT", revision = 1) => ({
  _id: "batch-a",
  status,
  revision,
  totalQuantity: 100,
  storageFormat: "PALLET",
  splitMode: "CAPACITY",
  capacity: 50,
  packages: [packageValue, packageValue],
});
const success = (palletIds: string[] = []) => ({
  ok: true,
  requestId: "test",
  value: {
    written: true,
    documentId: "batch-a",
    batchId: "batch-a",
    revision: 1,
    palletIds,
    replayed: false,
  },
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  mocks.canManage = true;
  mocks.actor = "user-a";
  mocks.warehouseId = "warehouse-a";
  mocks.extraWarehouses = [];
  mocks.selectWarehouse.mockReset();
  mocks.queryCalls = [];
  mocks.status = "ACTIVE";
  mocks.unit = "pieces";
  mocks.batch = null;
  mocks.batchEditable = true;
  mocks.units = [];
  mocks.deniedRead = undefined;
  mocks.save.mockReset().mockResolvedValue(success());
  mocks.commit.mockReset().mockResolvedValue(success(["unit-a", "unit-b"]));
  mocks.repack.mockReset();
  mocks.push.mockReset();
  mocks.replace.mockReset();
});
describe("packing read denial", () => {
  it.each([
    ["product", undefined],
    ["batch", "batch-a"],
  ])(
    "shows the access denial for a denied %s read instead of an unavailable record",
    (_read, batchId) => {
      mocks.deniedRead = "req_packing_denied";
      show(batchId, "en", true);
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Access denied");
      expect(alert).toHaveTextContent("req_packing_denied");
      expect(
        screen.queryByText("This record is unavailable"),
      ).not.toBeInTheDocument();
    },
  );
});

it("hides the claimed draft-save notice when a newer batch revision goes live", async () => {
  const newBatch = show(undefined, "en", true);
  split();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith(
      "/finished-goods/batches/batch-a",
    ),
  );
  newBatch.unmount();

  mocks.batch = serverBatch();
  const batch = renderWithIntl(<PackingScreen batchId="batch-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  const notice = "Draft saved. No storage units have been created.";
  expect(await screen.findByText(notice)).toBeVisible();
  mocks.batch = serverBatch("CREATED", 2);
  batch.rerender(<PackingScreen batchId="batch-a" />);
  expect(
    screen.getByRole("heading", { name: "Edit batch packing" }),
  ).toBeVisible();
  expect(screen.queryByText(notice)).toBeNull();
});
describe("batch packing", () => {
  it("starts without inventing a batch total from the product default", () => {
    show();
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(null);
    expect(
      screen.getByRole("button", { name: "Review and create" }),
    ).toBeDisabled();
  });
  it("automatically previews pristine 100 / 50 as two actual rows and 110 / 50 as 50 + 50 + 10", () => {
    show();
    split();
    expect(
      screen.getByText("Packing preview: 100 pieces → 2 pallets (50 + 50)"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "pallet 2", pressed: false }),
    ).toBeVisible();
    input("Batch total quantity", "110");
    expect(
      screen.getByText(
        "Packing preview: 110 pieces → 3 pallets (50 + 50 + 10)",
      ),
    ).toBeVisible();
    selectUnit(3);
    expect(
      screen.getByRole("spinbutton", { name: "Unit quantity" }),
    ).toHaveValue(10);
  });
  it("requires applying a changed split after measurement and clears sizes without appending units", () => {
    show();
    split("100", "25");
    measure();
    input("Quantity per pallet", "50");
    expect(
      screen.getByRole("button", { name: "pallet 4", pressed: false }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Review and create" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Apply this split" }));
    expect(
      screen.queryByRole("button", { name: "pallet 3", pressed: false }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      null,
    );
    expect(
      screen.getByText("Packing preview: 100 pieces → 2 pallets (50 + 50)"),
    ).toBeVisible();
  });
  it("keeps manual row edits when rejecting a new split", () => {
    show();
    split();
    input("Unit quantity", "45");
    chooseOption("Split method", "By quantity per unit");
    input("Quantity per pallet", "25");
    fireEvent.click(
      screen.getByRole("button", { name: "Keep current entries" }),
    );
    expect(
      screen.getByRole("combobox", { name: "Split method" }),
    ).toHaveTextContent("Manual");
    expect(
      screen.getByRole("spinbutton", { name: "Unit quantity" }),
    ).toHaveValue(45);
  });
  it("saves incomplete dimensions as a server draft and navigates to the same batch", async () => {
    show();
    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      totalQuantity: 100,
      storageFormat: "PALLET",
      packages: [
        { quantity: 50, dimensionsChecked: false },
        { quantity: 50, dimensionsChecked: false },
      ],
    });
    expect(mocks.commit).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/batches/batch-a",
      ),
    );
  });
  it("loads and saves an existing draft with its revision", async () => {
    mocks.batch = serverBatch();
    show("batch-a");
    input("Unit quantity", "40");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 1,
      packages: [
        { ...packageValue, quantity: 40, dimensionsChecked: false },
        packageValue,
      ],
    });
  });
  it("shows quantities and dimensions in a confirmation dialog before one atomic create", async () => {
    show();
    prepare();
    review();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Batch total: 100 pieces · 2 pallets"),
    ).toBeVisible();
    expect(
      within(dialog).getByText("2 pallets · 50 pieces each"),
    ).toBeVisible();
    expect(within(dialog).getAllByText("1.001 × 1 × 1.4 m")).toHaveLength(1);
    const labelOrder = within(dialog).getByText("Label order");
    fireEvent.click(labelOrder);
    expect(
      within(dialog).getByText("pallet 1", { exact: false }),
    ).toBeVisible();
    expect(
      within(dialog).getByText("pallet 2", { exact: false }),
    ).toBeVisible();
    expect(mocks.commit).not.toHaveBeenCalled();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    expect(mocks.commit).toHaveBeenCalledOnce();
    expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
      totalQuantity: 100,
      packages: [packageValue, packageValue],
    });
    expect(
      screen.getByRole("link", { name: "Find storage · pallet 1" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/unit-a/storage");
  });
  it("shows a differently sized unit ahead of identical units without changing label order", () => {
    show();
    split("150", "50");
    measure();
    selectUnit(2);
    input("Length (m)", "1.2");
    input("Width (m)", "1");
    input("Height (m)", "1.4");
    check();
    selectUnit(3);
    measure();
    review();
    const dialog = within(screen.getByRole("dialog"));
    const groups = dialog.getAllByRole("listitem");
    expect(groups[0]).toHaveTextContent(/pallet 2 · 50 pieces/i);
    expect(groups[0]).toHaveTextContent("1.2 × 1 × 1.4 m");
    expect(groups[1]).toHaveTextContent("2 pallets · 50 pieces each");
    fireEvent.click(dialog.getByText("Label order"));
    expect(groups[1]).toHaveTextContent(/pallet 1.*pallet 3/i);
  });
  it("preserves actual mm and checked acknowledgement when switching metres to centimetres", () => {
    show();
    split();
    measure();
    fireEvent.click(screen.getByRole("button", { name: "Centimetres" }));
    expect(screen.getByRole("spinbutton", { name: "Length (cm)" })).toHaveValue(
      100.1,
    );
    expect(screen.getByRole("checkbox", { name: /I checked/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Metres" }));
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      1.001,
    );
    expect(screen.getByRole("checkbox", { name: /I checked/ })).toBeChecked();
  });
  it("invalidates measurement acknowledgement when quantity changes", () => {
    show();
    split();
    measure();
    input("Unit quantity", "40");
    expect(
      screen.getByRole("checkbox", { name: /I checked/ }),
    ).not.toBeChecked();
  });
  it("copies only selected targets and requires their own acknowledgement", () => {
    show();
    split("150", "50");
    measure();
    fireEvent.click(screen.getByRole("checkbox", { name: "pallet 2" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Copy selected dimensions" }),
    );
    selectUnit(2);
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      1.001,
    );
    expect(
      screen.getByRole("checkbox", { name: /I checked/ }),
    ).not.toBeChecked();
    selectUnit(3);
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      null,
    );
  });
  it.each(["0", "-1", "", "0.5"])(
    "rejects invalid piece quantity %s",
    (value) => {
      show();
      split();
      input("Unit quantity", value);
      expect(
        screen.getByRole("button", { name: "Review and create" }),
      ).toBeDisabled();
    },
  );
  it("keeps decimal totals exact and adds only the remainder", () => {
    mocks.unit = "kg";
    show();
    chooseOption("Split method", "Manual");
    input("Batch total quantity", "0.3");
    input("Unit quantity", "0.1");
    expect(screen.getByText("Remaining: 0.2 kg")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Add unit/ }));
    expect(
      screen.getByRole("spinbutton", { name: "Unit quantity" }),
    ).toHaveValue(0.2);
    expect(screen.getByText("0.3 / 0.3")).toBeVisible();
  });
  it("uses box and other storage-unit nouns and never raw OTHER", () => {
    show();
    chooseOption("Packing format", "Box");
    expect(
      screen.getByRole("spinbutton", { name: "Quantity per box" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "box 1", pressed: true }),
    ).toBeVisible();
    chooseOption("Packing format", "Other storage unit");
    expect(
      screen.getByRole("spinbutton", { name: "Quantity per storage unit" }),
    ).toBeVisible();
    expect(screen.queryByText("OTHER")).not.toBeInTheDocument();
  });
  it("keeps an uncertain commit visible in review and retries the same command", async () => {
    mocks.commit.mockRejectedValueOnce(new Error("offline"));
    show();
    prepare();
    review();
    confirm();
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Retry saved request" }),
      ).toBeEnabled(),
    );
    expect(
      within(dialog).getByText("Checking the previous save"),
    ).toBeVisible();
    const first = mocks.commit.mock.calls[0]?.[0];
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
    expect(mocks.commit.mock.calls[1]?.[0]).toEqual(first);
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
  });
  it("recovers the same uncertain commit request after refresh", async () => {
    mocks.commit.mockRejectedValueOnce(new Error("offline"));
    const view = show();
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(screen.getByText("Checking the previous save")).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry saved request" }),
      ).toBeEnabled(),
    );
    const sent = mocks.commit.mock.calls[0]?.[0];
    view.unmount();
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
    expect(mocks.commit.mock.calls[1]?.[0]).toEqual(sent);
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
  });
  it("recovers an uncertain save draft using the same request", async () => {
    mocks.save.mockRejectedValueOnce(new Error("offline"));
    const view = show();
    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry saved request" }),
      ).toBeEnabled(),
    );
    const sent = mocks.save.mock.calls[0]?.[0];
    view.unmount();
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(sent);
  });
  it("repacking targets the existing batch with before/after review and immutable total", async () => {
    mocks.batch = {
      ...serverBatch("CREATED"),
      capacity: 25,
      packages: Array.from({ length: 4 }, () => ({
        ...packageValue,
        quantity: 25,
      })),
    };
    show("batch-a");
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save draft" }),
    ).not.toBeInTheDocument();
    input("Quantity per pallet", "50");
    fireEvent.click(screen.getByRole("button", { name: "Apply this split" }));
    measure();
    selectUnit(2);
    measure();
    fireEvent.click(screen.getByRole("button", { name: "Review repacking" }));
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Before: 4 pallets → After: 2 pallets",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
    expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 1,
      totalQuantity: 100,
    });
  });
  it("blocks stale local edits instead of overwriting a newer batch", () => {
    mocks.batch = serverBatch();
    const view = show("batch-a");
    input("Unit quantity", "40");
    view.unmount();
    mocks.batch = serverBatch("DRAFT", 2);
    show("batch-a");
    expect(
      screen.getByText("This batch changed in another session."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Load latest batch" }));
    expect(
      screen.getByRole("spinbutton", { name: "Unit quantity" }),
    ).toHaveValue(50);
  });
  it("blocks repacking reserved, moving or stored batches", () => {
    mocks.batch = serverBatch("CREATED");
    mocks.batchEditable = false;
    show("batch-a");
    expect(
      screen.getByRole("button", { name: "Review repacking" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "This batch cannot be repacked while its units are reserved, moving or stored.",
      ),
    ).toBeVisible();
  });
  it("does not reuse a different actor’s unsaved draft", () => {
    const view = show();
    split();
    view.unmount();
    mocks.actor = "user-b";
    show();
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(null);
  });
  it("stops on damaged local recovery data", () => {
    localStorage.setItem(key, '{"pending":true}');
    show();
    expect(
      screen.getByRole("heading", { name: "Saved batch needs recovery" }),
    ).toBeVisible();
    expect(mocks.commit).not.toHaveBeenCalled();
  });
  it("has accessible empty, measured, review and completed states", async () => {
    const { container } = show();
    expect(await axe(container)).toHaveNoViolations();
    prepare();
    expect(await axe(container)).toHaveNoViolations();
    review();
    expect(await axe(document.body)).toHaveNoViolations();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    expect(await axe(container)).toHaveNoViolations();
  });
  it("renders Thai labels for the batch and unit flow", () => {
    show(undefined, "th");
    expect(
      screen.getByRole("spinbutton", { name: "จำนวนสินค้ารวมของชุดนี้" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "บันทึกฉบับร่าง" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "ตรวจสอบและสร้าง" }),
    ).toBeDisabled();
  });
  it("does not offer mutation controls to read-only users", () => {
    mocks.canManage = false;
    show();
    expect(
      screen.queryByRole("button", { name: "Save draft" }),
    ).not.toBeInTheDocument();
  });
  it("can explicitly reopen a completed batch using the latest server revision", async () => {
    mocks.batch = serverBatch("CREATED", 1);
    const view = show("batch-a");
    fireEvent.click(screen.getByRole("button", { name: "Review repacking" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    view.unmount();
    mocks.batch = serverBatch("CREATED", 2);
    show("batch-a");
    fireEvent.click(screen.getByRole("button", { name: "Load latest batch" }));
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(100);
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review repacking" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
    expect(mocks.commit.mock.calls[1]?.[0]).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 2,
    });
  });
  it("starts an explicitly requested next batch without reusing the completed batch ID", async () => {
    show();
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    const firstRequest = mocks.commit.mock.calls[0]?.[0].requestId;
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare another batch" }),
    );
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(null);
    prepare();
    review();
    confirm();
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
    expect(mocks.commit.mock.calls[1]?.[0].batchId).toBeUndefined();
    expect(mocks.commit.mock.calls[1]?.[0].requestId).not.toBe(firstRequest);
  });
  it.each(["productId", "warehouseId", "batchId"])(
    "blocks a corrupted pending %s scope before resend",
    async (field) => {
      mocks.commit.mockRejectedValueOnce(new Error("offline"));
      const view = show();
      prepare();
      review();
      confirm();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Retry saved request" }),
        ).toBeEnabled(),
      );
      view.unmount();
      const value = JSON.parse(localStorage.getItem(key) ?? "{}");
      value.pending.payload[field] = "other-scope";
      localStorage.setItem(key, JSON.stringify(value));
      show();
      expect(
        screen.getByRole("heading", { name: "Saved batch needs recovery" }),
      ).toBeVisible();
      expect(mocks.commit).toHaveBeenCalledTimes(1);
    },
  );
  it("keeps explicit new-batch tokens separate and restores the same token on refresh", () => {
    const tokenA = crypto.randomUUID(),
      tokenB = crypto.randomUUID();
    const renderToken = (draftToken: string) =>
      renderWithIntl(
        <PackingScreen productId="product-a" draftToken={draftToken} />,
        { locale: "en", workspace: false },
      );
    const first = renderToken(tokenA);
    split("110", "50");
    first.unmount();
    const second = renderToken(tokenB);
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(null);
    split("200", "50");
    second.unmount();
    renderToken(tokenA);
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(110);
    expect(
      screen.getByText(
        "Packing preview: 110 pieces → 3 pallets (50 + 50 + 10)",
      ),
    ).toBeVisible();
  });
  it("preserves the pending request when refreshing an explicit new-batch token", async () => {
    const draftToken = crypto.randomUUID();
    const renderToken = () =>
      renderWithIntl(
        <PackingScreen productId="product-a" draftToken={draftToken} />,
        { locale: "en", workspace: false },
      );
    mocks.commit.mockRejectedValueOnce(new Error("offline"));
    const first = renderToken();
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry saved request" }),
      ).toBeEnabled(),
    );
    const sent = mocks.commit.mock.calls[0]?.[0];
    first.unmount();
    renderToken();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledTimes(2));
    expect(mocks.commit.mock.calls[1]?.[0]).toEqual(sent);
  });
  it("auto-splits a pristine box batch after selecting its packing format", () => {
    show();
    input("Batch total quantity", "110");
    chooseOption("Packing format", "Box");
    input("Quantity per box", "50");
    expect(
      screen.getByText("Packing preview: 110 pieces → 3 boxes (50 + 50 + 10)"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "box 3", pressed: false }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Apply this split" }),
    ).not.toBeInTheDocument();
    selectUnit(3, "box");
    expect(
      screen.getByRole("spinbutton", { name: "Unit quantity" }),
    ).toHaveValue(10);
  });
  it("preserves measured entries and asks to apply a new split after a format change", () => {
    show();
    split("100", "25");
    measure();
    chooseOption("Packing format", "Box");
    expect(
      screen.getByRole("checkbox", { name: /I checked/ }),
    ).not.toBeChecked();
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      1.001,
    );
    input("Quantity per box", "50");
    expect(
      screen.getByRole("button", { name: "box 4", pressed: false }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply this split" }),
    ).toBeVisible();
  });
  it("hides retired completion links when a canonical batch has a newer revision", () => {
    mocks.batch = serverBatch("CREATED", 2);
    localStorage.setItem(
      "fg-batch-packing:user-a:warehouse-a:batch:batch-a",
      JSON.stringify({
        total: "100",
        capacity: "25",
        count: "4",
        storageFormat: "PALLET",
        lot: "",
        mode: "CAPACITY",
        customized: true,
        splitPending: false,
        displayUnit: "m",
        batchId: "batch-a",
        revision: 1,
        selected: "row-1",
        rows: [
          {
            id: "row-1",
            quantity: "25",
            length: "1",
            width: "1",
            height: "1",
            weight: "",
            checked: true,
          },
        ],
        completed: ["retired-1", "retired-2", "retired-3", "retired-4"],
      }),
    );
    show("batch-a");
    expect(
      screen.getByText("A newer packing revision is available."),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: /Find storage/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("100 pieces · 4 pallets"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load latest batch" }));
    expect(
      screen.getByRole("button", { name: "pallet 2", pressed: false }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "pallet 3", pressed: false }),
    ).not.toBeInTheDocument();
  });
  it("checks the current server revision before showing a product-route completion receipt", async () => {
    const view = show();
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    view.unmount();
    mocks.batch = serverBatch("CREATED", 2);
    show();
    expect(
      screen.getByText("A newer packing revision is available."),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: /Find storage/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load latest batch" }));
    expect(mocks.push).toHaveBeenCalledWith("/finished-goods/batches/batch-a");
  });
});

it("clears stale measured weight and confirmation when a unit quantity changes", () => {
  show();
  prepare();
  input("Weight (kg, optional)", "25");
  input("Unit quantity", "40");
  expect(
    screen.getByRole("spinbutton", { name: "Weight (kg, optional)" }),
  ).toHaveValue(null);
  expect(
    screen.getByRole("checkbox", { name: /I checked this unit/ }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Review and create" }),
  ).toBeDisabled();
});

it("creates simple packages with fullness presets without requiring measurements", async () => {
  show(undefined, "en", true);
  split();
  expect(
    screen.queryByRole("spinbutton", { name: "Length (m)" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Half (50%)" }));
  input("Fullness (%) · pallet 2", "75");
  review();
  confirm();
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
  expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
    simplePacking: true,
    sameSize: true,
    totalQuantity: 100,
    packages: [
      { quantity: 50, fillPercent: 50, dimensionsChecked: false },
      { quantity: 50, fillPercent: 75, dimensionsChecked: false },
    ],
  });
  expect(mocks.commit.mock.calls[0]?.[0].packages[0]).not.toHaveProperty(
    "lengthMm",
  );
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Storage units created" }),
    ).toBeVisible(),
  );
  expect(
    screen.getByRole("link", { name: "View package label · pallet 1" }),
  ).toHaveAttribute("href", "/finished-goods/pallets/unit-a");
  expect(screen.getByRole("link", { name: "Scan Packages" })).toHaveAttribute(
    "href",
    "/finished-goods/packages/scan?batchId=batch-a",
  );
  expect(screen.queryByRole("link", { name: /Find storage/ })).toBeNull();
});
it("blocks invalid fullness without demanding dimensions for mixed sizes", () => {
  show(undefined, "en", true);
  split();
  fireEvent.click(screen.getByRole("button", { name: "No" }));
  input("Fullness (%) · pallet 1", "101");
  expect(
    screen.getByRole("button", { name: "Review and create" }),
  ).toBeDisabled();
  input("Fullness (%) · pallet 1", "25");
  expect(
    screen.getByRole("button", { name: "Review and create" }),
  ).toBeEnabled();
});

describe("stale batch save lifecycle", () => {
  it("does not navigate or move the draft when the batch save resolves after unmount", async () => {
    const batchKey = "fg-batch-packing:user-a:warehouse-a:batch:batch-a";
    let resolveSave!: (value: ReturnType<typeof success>) => void;
    mocks.save.mockReset().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const view = show();
    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(localStorage.getItem(key)).not.toBeNull();
    view.unmount();
    await act(async () => {
      resolveSave(success());
      await Promise.resolve();
    });
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(localStorage.getItem(batchKey)).toBeNull();
    expect(localStorage.getItem(key)).not.toBeNull();
  });

  it("classifies a current refusal and denial exactly, releasing only the definite refusal", async () => {
    mocks.save.mockResolvedValueOnce({ ok: false, requestId: "denied" });
    show();
    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(
        "You do not have permission to change this record.",
      ),
    ).toBeVisible();
    // A denial is not a definite answer to this command: keep its retry.
    expect(
      screen.getByRole("button", { name: "Retry saved request" }),
    ).toBeEnabled();
    const sent = mocks.save.mock.calls[0]?.[0];
    expect(JSON.parse(localStorage.getItem(key)!).pending).toBeDefined();

    mocks.save.mockResolvedValueOnce(
      writeFailure("FIELD_INVALID", "totalQuantity"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(sent);
    expect(
      await screen.findByText(
        "Enter valid values: required text and positive numbers within the allowed limits.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Retry saved request" }),
    ).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(key)!).pending).toBeUndefined();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("retains newer packing edits when an old unmounted save returns the same refusal", async () => {
    const refusal = writeFailure("FIELD_INVALID", "totalQuantity");
    let resolveOldSave!: (value: typeof refusal) => void;
    mocks.save
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldSave = resolve;
          }),
      )
      .mockResolvedValueOnce(refusal);
    const first = show();
    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const originalRequest = mocks.save.mock.calls[0]?.[0];
    first.unmount();

    // The remounted editor retries the saved request and learns the refusal
    // before the original owner receives that same delayed server answer.
    const current = show();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(originalRequest);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Retry saved request" }),
      ).not.toBeInTheDocument(),
    );
    input("Batch total quantity", "200");
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(200);

    await act(async () => resolveOldSave(refusal));
    current.unmount();
    show();
    expect(
      screen.getByRole("spinbutton", { name: "Batch total quantity" }),
    ).toHaveValue(200);
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

it("copies dimensions without copying the source weight", () => {
  show();
  split("110", "100");
  measure();
  input("Weight (kg, optional)", "900");
  const summary = screen.getByText("Copy dimensions to selected units");
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("checkbox", { name: "pallet 2" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Copy selected dimensions" }),
  );
  selectUnit(2);
  expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
    1.001,
  );
  expect(
    screen.getByRole("spinbutton", { name: "Weight (kg, optional)" }),
  ).toHaveValue(null);
});
it("undo restores measurements after applying a replacement split", () => {
  show();
  split("100", "25");
  measure();
  input("Quantity per pallet", "50");
  fireEvent.click(screen.getByRole("button", { name: "Apply this split" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo row change" }));
  expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
    1.001,
  );
  expect(
    screen.getByRole("button", { name: "pallet 4", pressed: false }),
  ).toBeVisible();
});

it("guards an unsent packing draft when browser storage cannot retain it", () => {
  renderWithIntl(
    <NavigationGuardProvider>
      <PackingScreen productId="product-a" />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  const storage = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
  input("Batch total quantity", "100");
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(
    screen.getByRole("spinbutton", { name: "Batch total quantity" }),
  ).toHaveValue(100);
  expect(leave).not.toHaveBeenCalled();
  storage.mockRestore();
});

describe("cross-warehouse packing context", () => {
  it("restores cross-warehouse packing context across product breadcrumb, draft save, batch review, and next batch", async () => {
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    const first = renderWithIntl(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { locale: "en", workspace: false },
    );
    // The link binds locally; the shared selection stays warehouse-a.
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
    expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
      "Working in WH-B · Warehouse B",
    );
    expect(mocks.queryCalls).toContainEqual({
      name: "finishedGoods/workflow:getProduct",
      args: { warehouseId: "warehouse-b", productId: "product-a" },
    });
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/products/product-a?warehouseId=warehouse-b",
    );

    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      warehouseId: "warehouse-b",
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/batches/batch-a?warehouseId=warehouse-b",
      ),
    );
    first.unmount();

    // Commit from product packing in cross-warehouse context preserves warehouseId on review & product links.
    localStorage.clear();
    const committed = renderWithIntl(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { locale: "en", workspace: false },
    );
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
      warehouseId: "warehouse-b",
    });
    expect(
      screen.getByRole("link", { name: "Product and batches" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/products/product-a?warehouseId=warehouse-b",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Review or edit this batch" }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      "/finished-goods/batches/batch-a?warehouseId=warehouse-b",
    );
    expect(screen.queryByRole("link", { name: /Find storage ·/ })).toBeNull();
    expect(
      screen.getByText(
        "Switch to this batch’s warehouse to continue storing its units.",
      ),
    ).toBeVisible();

    committed.unmount();

    // Prepare another batch from a committed batch preserves cross-warehouse packing URL.
    localStorage.clear();
    mocks.push.mockReset();
    mocks.batch = serverBatch("CREATED", 1);
    renderWithIntl(
      <PackingScreen batchId="batch-a" requestedWarehouseId="warehouse-b" />,
      { locale: "en", workspace: false },
    );
    fireEvent.click(screen.getByRole("button", { name: "Review repacking" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    expect(
      await screen.findByRole("heading", { name: "Storage units created" }),
    ).toBeVisible();
    expect(mocks.commit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        batchId: "batch-a",
        warehouseId: "warehouse-b",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare another batch" }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      "/finished-goods/products/product-a/packing?warehouseId=warehouse-b",
    );
  });

  it("keeps the unit handoff for a link to the selected warehouse while retaining its scope", async () => {
    // warehouse-a is both the linked and the shared warehouse.
    renderWithIntl(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-a"
      />,
      { locale: "en", workspace: false },
    );
    expect(screen.queryByTestId("scoped-warehouse")).toBeNull();
    prepare();
    review();
    confirm();
    await screen.findByRole("heading", { name: "Storage units created" });
    expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
      warehouseId: "warehouse-a",
    });
    expect(
      screen.getAllByRole("link", { name: /Find storage ·/ }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByText(
        "Switch to this batch’s warehouse to continue storing its units.",
      ),
    ).toBeNull();
    // Links still carry the explicit scope.
    expect(
      screen.getByRole("link", { name: "Product and batches" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/products/product-a?warehouseId=warehouse-a",
    );
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  });

  it("keeps a linked packing warehouse, its URL and Back/Forward when the shared selection changes", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/finished-goods/products/product-a?warehouseId=warehouse-b#batches",
    );
    window.history.pushState(
      { appNavigationIndex: 1 },
      "",
      "/en/finished-goods/products/product-a/packing?warehouseId=warehouse-b",
    );
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
      { id: "warehouse-c", code: "WH-C", name: "Warehouse C" },
    ];
    const screenAt = () => (
      <PackingScreen productId="product-a" requestedWarehouseId="warehouse-b" />
    );
    const view = renderWithIntl(screenAt(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
      "Working in WH-B · Warehouse B",
    );
    expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
      "Your selected warehouse, QA · QA Warehouse, is unchanged.",
    );

    // Another tab or the hub changes the shared selection; the link wins.
    mocks.queryCalls = [];
    mocks.warehouseId = "warehouse-c";
    view.rerender(screenAt());
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?warehouseId=warehouse-b");
    expect(
      mocks.queryCalls.filter(
        ({ args }) =>
          args !== "skip" &&
          (args as { warehouseId?: string }).warehouseId !== "warehouse-b",
      ),
    ).toEqual([]);

    split();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      warehouseId: "warehouse-b",
      productId: "product-a",
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/batches/batch-a?warehouseId=warehouse-b",
      ),
    );
    view.unmount();

    // Back restores the exact origin; Forward and a remount reopen warehouse-b.
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(
        "/en/finished-goods/products/product-a?warehouseId=warehouse-b#batches",
      ),
    );
    act(() => window.history.forward());
    await waitFor(() =>
      expect(window.location.search).toBe("?warehouseId=warehouse-b"),
    );
    mocks.queryCalls = [];
    renderWithIntl(screenAt(), { locale: "en", workspace: false });
    expect(mocks.queryCalls).toContainEqual({
      name: "finishedGoods/workflow:getProduct",
      args: { warehouseId: "warehouse-b", productId: "product-a" },
    });
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown", "warehouse-z"],
    ["a near-miss", "warehouse-a "],
  ])(
    "refuses %s linked warehouse instead of packing in the selected one",
    (_label, requested) => {
      renderWithIntl(
        <PackingScreen
          productId="product-a"
          requestedWarehouseId={requested}
        />,
        { locale: "en", workspace: false },
      );
      expect(
        screen.getByTestId("scoped-warehouse-unavailable"),
      ).toHaveTextContent("This link’s warehouse is unavailable");
      expect(
        screen.getByRole("link", { name: "Go to start page" }),
      ).toHaveAttribute("href", "/dashboard");
      expect(mocks.queryCalls).toEqual([]);
      expect(mocks.selectWarehouse).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    },
  );

  it("stops writing to a linked warehouse once its access is revoked", () => {
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods/products/product-a/packing?warehouseId=warehouse-b",
    );
    const screenAt = () => (
      <PackingScreen productId="product-a" requestedWarehouseId="warehouse-b" />
    );
    const view = renderWithIntl(screenAt(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(screen.getByRole("button", { name: "Save draft" })).toBeVisible();
    mocks.extraWarehouses = [];
    mocks.queryCalls = [];
    view.rerender(screenAt());
    expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(mocks.queryCalls).toEqual([]);
    expect(mocks.save).not.toHaveBeenCalled();
    // Header Back goes to the product, without the revoked warehouse.
    mocks.replace.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.replace).toHaveBeenLastCalledWith(
      "/finished-goods/products/product-a",
    );
  });
});

describe("changed batch merge (UX-019)", () => {
  const batchKey = "fg-batch-packing:user-a:warehouse-a:batch:batch-a";
  const lot = (value?: string) => {
    const field = screen.getByRole("textbox", { name: "Batch lot (optional)" });
    if (value !== undefined) fireEvent.change(field, { target: { value } });
    return field;
  };
  const revisionTwo = (changes: Record<string, unknown> = {}) => ({
    ...serverBatch("DRAFT", 2),
    ...changes,
  });
  const savedAt = (revision: number, replayed = false) => ({
    ...success(),
    value: { ...success().value, revision, replayed },
  });
  /** Edit at revision 1, then reopen after another session wrote revision 2. */
  function editThenReopen(edit: () => void, latest: unknown) {
    mocks.batch = serverBatch();
    const view = show("batch-a");
    edit();
    view.unmount();
    mocks.batch = latest;
    return show("batch-a");
  }

  it("keeps unrelated draft edits, takes saved changes to other units and saves on the authoritative revision", async () => {
    editThenReopen(
      () => lot("LOT-7"),
      revisionTwo({
        packages: [packageValue, { ...packageValue, lengthMm: 1200 }],
      }),
    );
    expect(
      screen.getByText(
        "1 draft edits kept · 1 saved changes · 0 need a choice",
      ),
    ).toBeVisible();
    // Nothing is written or editable before the operator applies the review.
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    );
    expect(lot()).toHaveValue("LOT-7");
    expect(
      screen.getByText(
        "Changes applied to the latest version. Review them, then save or confirm.",
      ),
    ).toBeVisible();
    selectUnit(2);
    expect(screen.getByRole("spinbutton", { name: "Length (m)" })).toHaveValue(
      1.2,
    );
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 2,
      lot: "LOT-7",
      packages: [
        { quantity: 50, lengthMm: 1001 },
        { quantity: 50, lengthMm: 1200 },
      ],
    });
  });

  it("requires an explicit keyboard choice for a value changed on both sides", async () => {
    const user = userEvent.setup();
    const { container } = editThenReopen(
      () => lot("MINE"),
      revisionTwo({ lot: "SAVED" }),
    );
    expect(await axe(container)).toHaveNoViolations();
    expect(
      screen.getByText(
        "0 draft edits kept · 0 saved changes · 1 need a choice",
      ),
    ).toBeVisible();
    const apply = screen.getByRole("button", {
      name: "Apply to the latest version",
    });
    expect(apply).toBeDisabled();
    screen.getByRole("radio", { name: "Use saved: SAVED" }).focus();
    await user.keyboard(" ");
    expect(
      screen.getByRole("radio", { name: "Use saved: SAVED" }),
    ).toBeChecked();
    apply.focus();
    await user.keyboard("{Enter}");
    expect(lot()).toHaveValue("SAVED");
    expect(
      screen.getByText(
        "Changes applied to the latest version. Review them, then save or confirm.",
      ),
    ).toHaveFocus();
    expect(JSON.parse(localStorage.getItem(batchKey)!)).toMatchObject({
      revision: 2,
      lot: "SAVED",
      base: { lot: "SAVED" },
    });
  });

  it("does not map same-count draft units by position and still enforces conservation", () => {
    editThenReopen(
      () => input("Unit quantity", "40"),
      revisionTwo({
        packages: [
          { ...packageValue, quantity: 60 },
          { ...packageValue, quantity: 40 },
        ],
      }),
    );
    // A draft batch has no physical units, so "pallet 2 changed only on the
    // server" is not evidence of identity: the sequence is one choice.
    expect(
      screen.getByText(
        "1 draft edits kept · 0 saved changes · 1 need a choice",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("radio", {
        name: /^Use saved: 2 pallets\s+pallet 1: 60 pieces/,
      }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("radio", { name: /^Keep mine: 2 pallets/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    );
    // 40 + 50 does not conserve the batch total of 100.
    expect(
      screen.getByRole("button", { name: "Review and create" }),
    ).toBeDisabled();
    input("Unit quantity", "50");
    check();
    expect(
      screen.getByRole("button", { name: "Review and create" }),
    ).toBeEnabled();
  });

  it("forces a whole-sequence choice when another operator replaced a unit of a same-count created batch", async () => {
    const saved = (id: string, lengthMm = 1001) => ({
      _id: id,
      code: `P-${id}`,
      quantity: 50,
      lengthMm,
      widthMm: 1000,
      heightMm: 1400,
      editable: true,
    });
    mocks.batch = serverBatch("CREATED");
    mocks.units = [saved("A"), saved("B")];
    const view = show("batch-a");
    input("Length (m)", "1.1");
    check();
    view.unmount();
    expect(
      JSON.parse(localStorage.getItem(batchKey)!).rows.map(
        (row: { unitId?: string }) => row.unitId,
      ),
    ).toEqual(["A", "B"]);
    // A partial repack replaced A with C (same values) and listed retained B
    // first: same count, but position 1 is now a different physical unit.
    mocks.units = [saved("B"), saved("C")];
    mocks.batch = serverBatch("CREATED", 2);
    show("batch-a");
    expect(
      screen.getByText(
        "0 draft edits kept · 0 saved changes · 1 need a choice",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("radio", {
        // Retired unit A has no current code; the draft's B row keeps its own.
        name: /pallet 1: 50 pieces · 1.1 ×.*\s+pallet 2 \(P-B\)/,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("radio", {
        name: /pallet 1 \(P-B\): 50 pieces · 1.001 ×/,
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /^Keep mine/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    );
    const stored = JSON.parse(localStorage.getItem(batchKey)!);
    // The kept row no longer claims retired unit A, and is never mapped to B.
    expect(stored.rows.map((row: { unitId?: string }) => row.unitId)).toEqual([
      undefined,
      "B",
    ]);
    expect(stored.base).toMatchObject({ revision: 2, unitIds: ["B", "C"] });
    fireEvent.click(screen.getByRole("button", { name: "Review repacking" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm repacking" }));
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
    expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
      expectedRevision: 2,
      packages: [{ lengthMm: 1100 }, { lengthMm: 1001 }],
    });
  });

  it("does not reapply edits while a unit is reserved, moving or stored, and keeps an exportable summary", () => {
    mocks.batch = serverBatch("CREATED");
    const view = show("batch-a");
    lot("HELD");
    view.unmount();
    // Another session moved one unit after the edit was made.
    mocks.units = [{ editable: false }, { editable: true }];
    mocks.batchEditable = false;
    mocks.batch = { ...serverBatch("CREATED", 2), lot: "MOVED" };
    show("batch-a");
    expect(
      screen.getByText(
        "Your changes cannot be applied while units are reserved, moving or stored.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "1 locked. Copy the summary, then load the latest batch.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Batch lot \(optional\): HELD/),
    ).toBeInTheDocument();
    // Eligible units are repacked where each unit's lock is shown.
    expect(
      screen.getByRole("link", {
        name: "Repack available units in batch management",
      }),
    ).toHaveAttribute("href", expect.stringContaining("product-a"));
    fireEvent.click(screen.getByRole("button", { name: "Load latest batch" }));
    expect(lot()).toHaveValue("MOVED");
    expect(screen.getByText("Latest batch loaded.")).toHaveFocus();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("reads a legacy draft without a baseline and asks for every difference", () => {
    mocks.batch = serverBatch();
    const view = show("batch-a");
    lot("OLD");
    view.unmount();
    const { base: _base, ...legacy } = JSON.parse(
      localStorage.getItem(batchKey)!,
    );
    localStorage.setItem(batchKey, JSON.stringify(legacy));
    mocks.batch = revisionTwo({
      packages: [packageValue, { ...packageValue, lengthMm: 1200 }],
    });
    show("batch-a");
    expect(
      screen.getByText(
        "This draft was kept by an earlier version without its starting values, so every difference needs a choice.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "0 draft edits kept · 0 saved changes · 2 need a choice",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Keep mine: OLD" }));
    fireEvent.click(
      screen.getByRole("radio", { name: /^Use saved: 2 pallets/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    );
    expect(lot()).toHaveValue("OLD");
    expect(JSON.parse(localStorage.getItem(batchKey)!).base).toMatchObject({
      packages: [{ lengthMm: 1001 }, { lengthMm: 1200 }],
    });
  });

  it("sends no group fullness for a chosen saved unit that has none", async () => {
    const simple = (fillPercent?: number) => ({
      quantity: 50,
      dimensionsChecked: false,
      ...(fillPercent === undefined ? {} : { fillPercent }),
    });
    mocks.batch = {
      ...serverBatch(),
      simplePacking: true,
      splitMode: "MANUAL",
      packages: [simple(50), simple(50)],
    };
    const view = show("batch-a", "en", true);
    fireEvent.click(screen.getByRole("button", { name: "¾ (75%)" }));
    view.unmount();
    // Another session saved the same units without any fullness.
    mocks.batch = {
      ...serverBatch("DRAFT", 2),
      simplePacking: true,
      splitMode: "MANUAL",
      packages: [simple(), simple()],
    };
    show("batch-a", "en", true);
    fireEvent.click(
      screen.getByRole("radio", { name: /^Use saved: 2 pallets/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply to the latest version" }),
    );
    expect(
      screen.getByRole("spinbutton", { name: "Fullness (%) · pallet 1" }),
    ).toHaveValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Review and create" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm create 2 pallets" }),
    );
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
    const sent = mocks.commit.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 2,
      simplePacking: true,
    });
    expect(sent.packages).toEqual([
      { quantity: 50, dimensionsChecked: false },
      { quantity: 50, dimensionsChecked: false },
    ]);
  });

  it("distrusts a baseline an older client kept while advancing the draft revision", () => {
    mocks.batch = serverBatch();
    const view = show("batch-a");
    lot("OLD");
    view.unmount();
    const stored = JSON.parse(localStorage.getItem(batchKey)!);
    // Rolled-back client: saved revision 2 but carried the revision-1 base.
    localStorage.setItem(batchKey, JSON.stringify({ ...stored, revision: 2 }));
    mocks.batch = revisionTwo({ revision: 3, lot: "NEW" });
    show("batch-a");
    expect(
      screen.getByText(
        "This draft was kept by an earlier version without its starting values, so every difference needs a choice.",
      ),
    ).toBeVisible();
  });

  it("waits for a live snapshot still behind its own accepted save instead of applying it backward", async () => {
    mocks.batch = serverBatch();
    mocks.save.mockResolvedValueOnce(savedAt(2));
    show("batch-a");
    lot("LOT-8");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(
        "Waiting for the saved version to load. Editing resumes when it arrives.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(lot()).toHaveValue("LOT-8");
    expect(JSON.parse(localStorage.getItem(batchKey)!).revision).toBe(2);
  });

  it("replays a lost-response save exactly instead of treating its own revision as a conflict", async () => {
    mocks.batch = serverBatch();
    mocks.save.mockRejectedValueOnce(new Error("offline"));
    const view = show("batch-a");
    lot("LOT-9");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    view.unmount();
    // The lost write did commit at revision 2, but the live query still
    // serves revision 1: the exact replay wins over that transient staleness.
    mocks.save.mockResolvedValueOnce(savedAt(2, true));
    const retry = show("batch-a");
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saved request" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(
      mocks.save.mock.calls[0]?.[0],
    );
    expect(
      await screen.findByText(
        "Draft saved. No storage units have been created.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Waiting for the saved version to load. Editing resumes when it arrives.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(batchKey)!)).toMatchObject({
      revision: 2,
      base: { revision: 2, lot: "LOT-9" },
    });
    retry.unmount();
    // The live revision arrives: editing resumes with no review or rewrite.
    mocks.batch = revisionTwo({ lot: "LOT-9" });
    show("batch-a");
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    expect(lot()).toHaveValue("LOT-9");
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  describe("locked batch: save edited units that are still available", () => {
    const doc = (id: string, editable = true, lengthMm = 1001) => ({
      _id: id,
      code: `P-${id}`,
      quantity: 50,
      lengthMm,
      widthMm: 1000,
      heightMm: 1400,
      editable,
    });
    const receipt = (replayed = false) => ({
      ok: true,
      requestId: "repack",
      value: { written: true, documentId: "receipt-2", replayed },
    });
    /** Edit both units while editable, then reopen after A was locked. */
    function editThenLock(
      edit = () => {
        input("Length (m)", "1.1");
        check();
        selectUnit(2);
        input("Length (m)", "1.2");
        check();
      },
    ) {
      mocks.batch = serverBatch("CREATED");
      mocks.units = [doc("A"), doc("B")];
      const view = show("batch-a");
      edit();
      view.unmount();
      mocks.units = [doc("A", false), doc("B")];
      mocks.batchEditable = false;
      return show("batch-a");
    }
    const panel = () =>
      screen.getByRole("region", {
        name: "Save edited units that are still available",
      });

    it("saves only still-available edited units through the partial repack and keeps locked edits", async () => {
      editThenLock();
      expect(
        within(panel()).getByText(
          "pallet 2 (P-B): 50 pieces · 1.2 × 1 × 1.4 m · Checked",
        ),
      ).toBeVisible();
      // Locked units are inspected in scoped batch management, never through
      // the unit correction route, which requires an editable unit.
      expect(
        within(panel()).getByRole("link", {
          name: "View locked units in batch management",
        }),
      ).toHaveAttribute("href", "/finished-goods/products/product-a");
      mocks.repack.mockResolvedValueOnce(receipt());
      fireEvent.click(
        screen.getByRole("button", { name: "Review available unit changes" }),
      );
      const dialog = screen.getByRole("dialog", {
        name: "Save available units",
      });
      expect(
        within(dialog).getByText(/The batch split method becomes Manual/),
      ).toBeVisible();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Confirm save" }),
      );
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledOnce());
      // Exactly the eligible subset: no batch-wide values are sent.
      expect(mocks.repack.mock.calls[0]?.[0]).toEqual({
        warehouseId: "warehouse-a",
        batchId: "batch-a",
        expectedRevision: 1,
        unitIds: ["B"],
        packages: [
          {
            quantity: 50,
            lengthMm: 1200,
            widthMm: 1000,
            heightMm: 1400,
            dimensionsChecked: true,
          },
        ],
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      });
      expect(mocks.commit).not.toHaveBeenCalled();
      expect(
        await screen.findByRole("heading", { name: "Available units saved" }),
      ).toBeVisible();
      // The live query has not caught up yet: wait, never apply backward.
      expect(
        screen.getByText(
          "Waiting for the saved version to load. Editing resumes when it arrives.",
        ),
      ).toBeVisible();
      cleanup();
      // Revision 2: retained locked A first, then B's replacement C.
      mocks.batch = {
        ...serverBatch("CREATED", 2),
        splitMode: "MANUAL",
        capacity: undefined,
        packages: [packageValue, { ...packageValue, lengthMm: 1200 }],
      };
      mocks.units = [doc("A", false), doc("C", true, 1200)];
      show("batch-a");
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with the saved batch" }),
      );
      const stored = JSON.parse(localStorage.getItem(batchKey)!);
      expect(stored.reapplied).toBeUndefined();
      expect(stored.base).toMatchObject({ revision: 2, unitIds: ["A", "C"] });
      expect(
        stored.rows.map((row: { unitId?: string; length: string }) => [
          row.unitId,
          row.length,
        ]),
      ).toEqual([
        ["A", "1.1"],
        ["C", "1.2"],
      ]);
      // A's edit is still unsaved and still locked.
      expect(
        within(panel()).getByText(/^pallet 1 \(P-A\): 50 pieces · 1.1 ×/),
      ).toBeVisible();
    });

    it("retries a lost partial repack with the identical request", async () => {
      editThenLock();
      mocks.repack.mockRejectedValueOnce(new Error("offline"));
      fireEvent.click(
        screen.getByRole("button", { name: "Review available unit changes" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledOnce());
      cleanup();
      show("batch-a");
      mocks.repack.mockResolvedValueOnce(receipt(true));
      fireEvent.click(
        screen.getByRole("button", { name: "Retry saved request" }),
      );
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledTimes(2));
      expect(mocks.repack.mock.calls[1]?.[0]).toEqual(
        mocks.repack.mock.calls[0]?.[0],
      );
      expect(
        await screen.findByRole("heading", { name: "Available units saved" }),
      ).toBeVisible();
    });

    it("releases a refused partial repack and keeps every draft edit", async () => {
      editThenLock();
      mocks.repack.mockResolvedValueOnce(writeFailure("STALE_REVISION"));
      fireEvent.click(
        screen.getByRole("button", { name: "Review available unit changes" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(
          JSON.parse(localStorage.getItem(batchKey)!).repackPending,
        ).toBeUndefined(),
      );
      const stored = JSON.parse(localStorage.getItem(batchKey)!);
      expect(stored.rows.map((row: { length: string }) => row.length)).toEqual([
        "1.1",
        "1.2",
      ]);
      expect(stored.reapplied).toBeUndefined();
    });

    it("does not offer a partial save that moves quantity from a locked unit or changes a batch-wide value", () => {
      editThenLock(() => {
        selectUnit(2);
        input("Unit quantity", "40");
        lot("NEW");
      });
      expect(
        within(panel()).getByText(
          "A batch-wide value changed (total, format, lot, packing mode or same size). Saving only some units cannot change it.",
        ),
      ).toBeVisible();
      expect(
        within(panel()).getByText(
          "The available units no longer add up to their current quantity. Quantity cannot move to or from a locked unit.",
        ),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Review available unit changes" }),
      ).toBeDisabled();
      expect(
        within(panel()).getByText(/Batch lot \(optional\): NEW/),
      ).toBeInTheDocument();
    });

    const three = (ids: string[], locked: string[] = []) =>
      ids.map((id) => doc(id, !locked.includes(id)));
    const threeBatch = (revision = 1) => ({
      ...serverBatch("CREATED", revision),
      totalQuantity: 150,
      packages: [packageValue, packageValue, packageValue],
    });
    /** Edit B only; then another session repacks unedited C into D. */
    function editBThenOtherRepacksC() {
      mocks.batch = threeBatch();
      mocks.units = three(["A", "B", "C"]);
      const view = show("batch-a");
      selectUnit(2);
      input("Length (m)", "1.2");
      check();
      view.unmount();
      mocks.batch = {
        ...threeBatch(2),
        splitMode: "MANUAL",
        capacity: undefined,
      };
      mocks.units = three(["A", "B", "D"], ["A"]);
      mocks.batchEditable = false;
      return show("batch-a");
    }

    it("saves an eligible edit at a newer revision without remapping an unedited replaced unit, and retries it exactly after a remount", async () => {
      editBThenOtherRepacksC();
      expect(
        within(panel()).getByText(
          "pallet 2 (P-B): 50 pieces · 1.2 × 1 × 1.4 m · Checked",
        ),
      ).toBeVisible();
      mocks.repack.mockRejectedValueOnce(new Error("offline"));
      fireEvent.click(
        screen.getByRole("button", { name: "Review available unit changes" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledOnce());
      expect(mocks.repack.mock.calls[0]?.[0]).toMatchObject({
        expectedRevision: 2,
        unitIds: ["B"],
      });
      // The draft's baseline stays at revision 1; the pending write targets 2.
      const stored = JSON.parse(localStorage.getItem(batchKey)!);
      expect(stored.revision).toBe(1);
      expect(stored.repackPending.payload.expectedRevision).toBe(2);
      cleanup();
      show("batch-a");
      expect(
        screen.queryByRole("heading", { name: "Saved batch needs recovery" }),
      ).not.toBeInTheDocument();
      mocks.repack.mockResolvedValueOnce(receipt(true));
      fireEvent.click(
        screen.getByRole("button", { name: "Retry saved request" }),
      );
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledTimes(2));
      expect(mocks.repack.mock.calls[1]?.[0]).toEqual(
        mocks.repack.mock.calls[0]?.[0],
      );
      expect(
        await screen.findByRole(
          "heading",
          { name: "Available units saved" },
          { timeout: 10_000 },
        ),
      ).toBeVisible();
      expect(
        JSON.parse(localStorage.getItem(batchKey)!).reapplied,
      ).toMatchObject({
        revision: 3,
      });
    });

    it.each([
      ["editable", true],
      ["still locked", false],
    ])(
      "requires an explicit review of kept edits when the batch moved past the receipt (%s)",
      async (_case, editableNow) => {
        editThenLock();
        mocks.repack.mockResolvedValueOnce(receipt());
        fireEvent.click(
          screen.getByRole("button", { name: "Review available unit changes" }),
        );
        fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
        await screen.findByRole("heading", { name: "Available units saved" });
        cleanup();
        // Another session already wrote revision 3 after our receipt (2).
        mocks.batch = {
          ...serverBatch("CREATED", 3),
          splitMode: "MANUAL",
          capacity: undefined,
        };
        mocks.units = [doc("A", editableNow), doc("E")];
        mocks.batchEditable = editableNow;
        show("batch-a");
        expect(
          screen.getByText("This batch changed again after your save"),
        ).toBeVisible();
        // Old receipt labels are not offered for printing.
        expect(screen.queryByText("New labels")).not.toBeInTheDocument();
        fireEvent.click(
          screen.getByRole("button", { name: "Continue with the saved batch" }),
        );
        const review = () =>
          screen.getByRole("region", {
            name: "This batch changed in another session.",
          });
        expect(review()).toBeVisible();
        expect(
          within(review()).getByText(/need a choice$/),
        ).not.toHaveTextContent("0 need a choice");
        expect(
          screen.getByRole("button", { name: "Review repacking" }),
        ).toBeDisabled();
        // Durable: a refresh still requires the review.
        cleanup();
        show("batch-a");
        expect(review()).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Review repacking" }),
        ).toBeDisabled();
        expect(mocks.commit).not.toHaveBeenCalled();
      },
    );

    it("keeps the validated warehouse scope on locked-unit and label links", async () => {
      mocks.extraWarehouses = [
        { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
      ];
      const scoped = () =>
        renderWithIntl(
          <PackingScreen
            batchId="batch-a"
            requestedWarehouseId="warehouse-b"
          />,
          { locale: "en", workspace: false },
        );
      mocks.batch = serverBatch("CREATED");
      mocks.units = [doc("A"), doc("B")];
      const view = scoped();
      expect(mocks.selectWarehouse).not.toHaveBeenCalled();
      input("Length (m)", "1.1");
      check();
      selectUnit(2);
      input("Length (m)", "1.2");
      check();
      view.unmount();
      mocks.units = [doc("A", false), doc("B")];
      mocks.batchEditable = false;
      scoped();
      expect(
        within(panel()).getByRole("link", {
          name: "View locked units in batch management",
        }),
      ).toHaveAttribute(
        "href",
        "/finished-goods/products/product-a?warehouseId=warehouse-b",
      );
      mocks.repack.mockResolvedValueOnce(receipt());
      fireEvent.click(
        screen.getByRole("button", { name: "Review available unit changes" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
      await waitFor(() => expect(mocks.repack).toHaveBeenCalledOnce());
      expect(mocks.repack.mock.calls[0]?.[0]).toMatchObject({
        warehouseId: "warehouse-b",
        unitIds: ["B"],
      });
      await screen.findByRole("heading", { name: "Available units saved" });
    });
  });

  it("keeps a saved simple unit's absent fullness on a cold load and shows it as optional", async () => {
    mocks.batch = {
      ...serverBatch(),
      simplePacking: true,
      splitMode: "MANUAL",
      packages: [
        { quantity: 50, dimensionsChecked: false },
        { quantity: 50, dimensionsChecked: false },
      ],
    };
    show("batch-a", "en", true);
    const fullness = screen.getByRole("spinbutton", {
      name: "Fullness (%) · pallet 1",
    });
    expect(fullness).toHaveValue(null);
    expect(fullness).not.toBeRequired();
    expect(
      screen.getByRole("button", { name: "Full (100%)", pressed: false }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Review and create" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm create 2 pallets" }),
    );
    await waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
    expect(mocks.commit.mock.calls[0]?.[0].packages).toEqual([
      { quantity: 50, dimensionsChecked: false },
      { quantity: 50, dimensionsChecked: false },
    ]);
  });

  it("does not offer Undo across a newly accepted revision", async () => {
    mocks.batch = serverBatch();
    mocks.save.mockResolvedValueOnce(savedAt(2));
    show("batch-a");
    input("Quantity per pallet", "25");
    fireEvent.click(screen.getByRole("button", { name: "Apply this split" }));
    expect(
      screen.getByRole("button", { name: "Undo row change" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Undo row change" }),
      ).not.toBeInTheDocument(),
    );
  });
});
