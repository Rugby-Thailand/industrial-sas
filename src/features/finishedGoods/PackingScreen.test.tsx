import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import {
  act,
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
import type * as PalletSceneModule from "./PalletScene";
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
  push: vi.fn(),
  replace: vi.fn(),
  batch: null as unknown,
  batchEditable: true,
  blockedReason: "BATCH_UNITS_RESERVED",
  deniedRead: undefined as string | undefined,
  realScene: false,
  customerWork: null as unknown,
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
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).workspaceGrantsModule(
    original,
  ),
);
vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref).endsWith("saveBatchDraft") ? mocks.save : mocks.commit,
  useQuery: (
    _ref: Parameters<typeof getFunctionName>[0],
    args: { batchId?: string },
  ) => {
    const name = getFunctionName(_ref);
    mocks.queryCalls.push({ name, args });
    return name.endsWith(":replacementLabels")
      ? undefined
      : name.endsWith(":forProduct")
        ? querySuccess(mocks.customerWork)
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
                units: [],
                history: [],
                editable: mocks.batchEditable,
                blockedReason: mocks.batchEditable
                  ? undefined
                  : mocks.blockedReason,
              })
            : querySuccess({
                ...finishedGoodProduct,
                status: mocks.status,
                unit: mocks.unit,
              });
  },
}));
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
vi.mock("./PalletScene", async (importOriginal) => {
  const actual = await importOriginal<typeof PalletSceneModule>();
  return {
    ...actual,
    PalletScene: (props: ComponentProps<typeof actual.PalletScene>) =>
      mocks.realScene ? (
        <actual.PalletScene {...props} />
      ) : (
        <div data-testid="pallet-scene-stub" />
      ),
  };
});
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
let packingPage: HTMLElement;
function renderPacking(...args: Parameters<typeof renderWithIntl>) {
  const view = renderWithIntl(...args);
  packingPage = view.container;
  return view;
}
type ButtonScope = { pressed?: boolean; root?: HTMLElement };
function findButton(
  name: string | RegExp,
  { root = packingPage, ...options }: ButtonScope = {},
) {
  return within(root).queryByRole("button", { name, ...options });
}
function getButton(
  name: string | RegExp,
  { root = packingPage, ...options }: ButtonScope = {},
) {
  return within(root).getByRole("button", { name, ...options });
}
const show = (batchId?: string, locale: "en" | "th" = "en", simple = false) => {
  const view = renderPacking(
    <PackingScreen {...(batchId ? { batchId } : { productId: "product-a" })} />,
    { finishedGoodsWorkflow: "packing", locale, workspace: false },
  );
  if (!simple) {
    const exact = within(packingPage).queryByRole("radio", {
      name:
        locale === "th"
          ? "วัดขนาดละเอียด (ไม่บังคับ)"
          : "Exact measurements (optional)",
    });
    if (exact) fireEvent.click(exact);
  }
  return view;
};
const getInput = (name: string) =>
  within(packingPage).getByRole("spinbutton", { name });
const input = (name: string, value: string) =>
  fireEvent.change(getInput(name), {
    target: { value },
  });
function split(total = "100", capacity = "50") {
  input("Batch total quantity", total);
  input("Quantity per pallet", capacity);
}
function selectUnit(n: number, name = "pallet") {
  const picker = packingPage.querySelector<HTMLElement>(
    '[aria-label="Select storage unit"]',
  );
  if (!picker) throw new Error("Storage unit picker not found");
  fireEvent.click(getButton(`${name} ${n}`, { root: picker, pressed: false }));
}
const selectedUnit = () =>
  within(packingPage).getByRole("region", { name: "Selected storage unit" });
const check = () =>
  fireEvent.click(
    within(selectedUnit()).getByRole("checkbox", {
      name: /I checked this unit/,
    }),
  );
function measure() {
  const advanced = within(packingPage).getByRole("radio", {
    name: "Exact measurements (optional)",
  });
  fireEvent.click(advanced);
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
  fireEvent.click(getButton("Review and create"));
}
const createReview = () =>
  screen.getByRole("dialog", { name: "Review storage units" });
function confirm() {
  fireEvent.click(
    getButton("Confirm create 2 pallets", { root: createReview() }),
  );
}
function confirmRepacking() {
  const dialog = screen.getByRole("dialog", { name: "Review batch changes" });
  fireEvent.click(getButton("Confirm repacking", { root: dialog }));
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
  mocks.blockedReason = "BATCH_UNITS_RESERVED";
  mocks.deniedRead = undefined;
  mocks.realScene = false;
  mocks.save.mockReset().mockResolvedValue(success());
  mocks.commit.mockReset().mockResolvedValue(success(["unit-a", "unit-b"]));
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
describe("batch packing", () => {
  it("starts without inventing a batch total from the product default", () => {
    show();
    expect(getInput("Batch total quantity")).toHaveValue(null);
    expect(getButton("Review and create")).toBeDisabled();
  });
  it("automatically previews pristine 100 / 50 as two actual rows and 110 / 50 as 50 + 50 + 10", () => {
    show();
    split();
    expect(
      screen.getByText("Packing preview: 100 pieces → 2 pallets (50 + 50)"),
    ).toBeVisible();
    expect(getButton("pallet 2", { pressed: false })).toBeVisible();
    input("Batch total quantity", "110");
    expect(
      screen.getByText(
        "Packing preview: 110 pieces → 3 pallets (50 + 50 + 10)",
      ),
    ).toBeVisible();
    selectUnit(3);
    expect(getInput("Unit quantity")).toHaveValue(10);
  });
  it("requires applying a changed split after measurement and clears sizes without appending units", () => {
    show();
    split("100", "25");
    measure();
    input("Quantity per pallet", "50");
    expect(getButton("pallet 4", { pressed: false })).toBeVisible();
    expect(getButton("Review and create")).toBeDisabled();
    fireEvent.click(getButton("Apply this split"));
    expect(findButton("pallet 3", { pressed: false })).not.toBeInTheDocument();
    expect(getInput("Length (m)")).toHaveValue(null);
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
    fireEvent.click(getButton("Keep current entries"));
    expect(
      screen.getByRole("combobox", { name: "Split method" }),
    ).toHaveTextContent("Manual");
    expect(getInput("Unit quantity")).toHaveValue(45);
  });
  it("saves incomplete dimensions as a server draft and navigates to the same batch", async () => {
    show();
    split();
    fireEvent.click(getButton("Save draft"));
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
    fireEvent.click(getButton("Save draft"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      batchId: "batch-a",
      expectedRevision: 1,
      packages: [
        { ...packageValue, quantity: 40, dimensionsChecked: false },
        packageValue,
      ],
    });
    await waitFor(() =>
      expect(
        getButton("Save draft").querySelector(".save-receipt"),
      ).not.toBeNull(),
    );
    input("Unit quantity", "41");
    expect(getButton("Save draft").querySelector(".save-receipt")).toBeNull();
  });
  it("shows quantities and dimensions in a confirmation dialog before one atomic create", async () => {
    show();
    prepare();
    review();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Batch total: 100 pieces · 2 pallets"),
    ).toBeVisible();
    expect(within(dialog).getAllByText("1.001 × 1 × 1.4 m")).toHaveLength(2);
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
    ).toHaveAttribute("href", "/storage-map?at=pallet&id=unit-a");
  });
  it("preserves actual mm and checked acknowledgement when switching metres to centimetres", () => {
    show();
    split();
    measure();
    fireEvent.click(
      within(selectedUnit()).getByRole("radio", { name: "Centimetres" }),
    );
    expect(getInput("Length (cm)")).toHaveValue(100.1);
    expect(screen.getByLabelText(/I checked/)).toBeChecked();
    fireEvent.click(
      within(selectedUnit()).getByRole("radio", { name: "Metres" }),
    );
    expect(getInput("Length (m)")).toHaveValue(1.001);
    expect(screen.getByLabelText(/I checked/)).toBeChecked();
  });
  it("invalidates measurement acknowledgement when quantity changes", () => {
    show();
    split();
    measure();
    input("Unit quantity", "40");
    expect(screen.getByLabelText(/I checked/)).not.toBeChecked();
  });
  it("copies only selected targets and requires their own acknowledgement", () => {
    show();
    split("150", "50");
    measure();
    fireEvent.click(screen.getByLabelText("pallet 2"));
    fireEvent.click(
      getButton("Copy selected dimensions", { root: selectedUnit() }),
    );
    selectUnit(2);
    expect(getInput("Length (m)")).toHaveValue(1.001);
    expect(screen.getByLabelText(/I checked/)).not.toBeChecked();
    selectUnit(3);
    expect(getInput("Length (m)")).toHaveValue(null);
  });
  it.each(["0", "-1", "", "0.5"])(
    "rejects invalid piece quantity %s",
    (value) => {
      show();
      split();
      input("Unit quantity", value);
      expect(getButton("Review and create")).toBeDisabled();
    },
  );
  it("keeps decimal totals exact and adds only the remainder", () => {
    mocks.unit = "kg";
    show();
    chooseOption("Split method", "Manual");
    input("Batch total quantity", "0.3");
    input("Unit quantity", "0.1");
    expect(screen.getByText("Remaining: 0.2 kg")).toBeVisible();
    fireEvent.click(getButton(/Add unit/));
    expect(getInput("Unit quantity")).toHaveValue(0.2);
    expect(screen.getByText("0.3 / 0.3")).toBeVisible();
  });
  it("uses box and other storage-unit nouns and never raw OTHER", () => {
    show();
    chooseOption("Packing format", "Box");
    expect(getInput("Quantity per box")).toBeVisible();
    expect(getButton("box 1", { pressed: true })).toBeVisible();
    chooseOption("Packing format", "Other storage unit");
    expect(getInput("Quantity per storage unit")).toBeVisible();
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
      expect(getButton("Retry saved request", { root: dialog })).toBeEnabled(),
    );
    expect(
      within(dialog).getByText("Checking the previous save"),
    ).toBeVisible();
    const first = mocks.commit.mock.calls[0]?.[0];
    fireEvent.click(getButton("Retry saved request", { root: dialog }));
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
        getButton("Retry saved request", { root: createReview() }),
      ).toBeEnabled(),
    );
    const sent = mocks.commit.mock.calls[0]?.[0];
    view.unmount();
    show();
    fireEvent.click(getButton("Retry saved request"));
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
    fireEvent.click(getButton("Save draft"));
    await waitFor(() => expect(getButton("Retry saved request")).toBeEnabled());
    const sent = mocks.save.mock.calls[0]?.[0];
    view.unmount();
    show();
    fireEvent.click(getButton("Retry saved request"));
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
    expect(getInput("Batch total quantity")).toBeDisabled();
    expect(findButton("Save draft")).not.toBeInTheDocument();
    input("Quantity per pallet", "50");
    fireEvent.click(getButton("Apply this split"));
    measure();
    selectUnit(2);
    measure();
    fireEvent.click(getButton("Review repacking"));
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Before: 4 pallets → After: 2 pallets",
      ),
    ).toBeVisible();
    confirmRepacking();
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
    expect(getButton("Save draft")).toBeDisabled();
    fireEvent.click(getButton("Load latest batch"));
    expect(getInput("Unit quantity")).toHaveValue(50);
  });
  it("blocks repacking reserved, moving or stored batches", () => {
    mocks.batch = serverBatch("CREATED");
    mocks.batchEditable = false;
    show("batch-a");
    expect(getButton("Review repacking")).toBeDisabled();
    expect(
      screen.getByText(
        "This batch cannot be repacked while its units are reserved, moving or stored.",
      ),
    ).toBeVisible();
  });
  it("sends a batch with shipped units to repacking instead", () => {
    mocks.batch = {
      ...serverBatch("CREATED"),
      shippedQuantity: 50,
      packages: [packageValue],
    };
    mocks.batchEditable = false;
    mocks.blockedReason = "BATCH_SHIPPED";
    show("batch-a");
    expect(getButton("Review repacking")).toBeDisabled();
    expect(
      screen.getByText("Some units of this batch are no longer here."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Repack the remaining units instead of replacing the whole batch.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(
        "This batch cannot be repacked while its units are reserved, moving or stored.",
      ),
    ).toBeNull();
    // The form shows what is left, matching its one remaining unit.
    expect(getInput("Batch total quantity")).toHaveValue(50);
  });
  const shipOneUnit = () => {
    mocks.batch = {
      ...serverBatch("CREATED"),
      shippedQuantity: 50,
      packages: [packageValue],
    };
    mocks.batchEditable = false;
    mocks.blockedReason = "BATCH_SHIPPED";
  };
  it("counts and previews an equal split from the units left after a shipment", () => {
    mocks.batch = {
      ...serverBatch("CREATED"),
      totalQuantity: 120,
      splitMode: "EQUAL",
      unitCount: 3,
      shippedQuantity: 40,
      packages: [
        { ...packageValue, quantity: 40 },
        { ...packageValue, quantity: 40 },
      ],
    };
    mocks.batchEditable = false;
    mocks.blockedReason = "BATCH_SHIPPED";
    show("batch-a");
    expect(getInput("Number of units")).toHaveValue(2);
    expect(
      screen.getByText("Packing preview: 80 pieces → 2 pallets (40 + 40)"),
    ).toBeVisible();
  });
  it("shows what is left when a unit ships while the batch is open", () => {
    mocks.batch = serverBatch("CREATED");
    const page = () => <PackingScreen batchId="batch-a" />;
    const view = renderPacking(page(), {
      finishedGoodsWorkflow: "packing",
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(getInput("Batch total quantity")).toHaveValue(100);
    expect(findButton("pallet 2", { pressed: false })).toBeVisible();
    // Shipping keeps the batch revision; only its packages and shipped total change.
    shipOneUnit();
    view.rerender(page());
    expect(getInput("Batch total quantity")).toHaveValue(50);
    expect(getInput("Unit quantity")).toHaveValue(50);
    expect(findButton("pallet 2", { pressed: false })).toBeNull();
    expect(
      screen.getByText("Some units of this batch are no longer here."),
    ).toBeVisible();
  });
  it("shows what is left instead of a draft saved before a shipment", () => {
    mocks.batch = serverBatch("CREATED");
    const view = show("batch-a");
    input("Unit quantity", "40");
    view.unmount();
    shipOneUnit();
    show("batch-a");
    expect(getInput("Batch total quantity")).toHaveValue(50);
    expect(getInput("Unit quantity")).toHaveValue(50);
    expect(findButton("pallet 2", { pressed: false })).toBeNull();
    expect(
      screen.queryByText("This batch changed in another session."),
    ).toBeNull();
  });
  const batchKey = "fg-batch-packing:user-a:warehouse-a:batch:batch-a";
  const pendingPayload = {
    simplePacking: false,
    sameSize: true,
    productId: "product-a",
    batchId: "batch-a",
    expectedRevision: 1,
    totalQuantity: 100,
    storageFormat: "PALLET",
    splitMode: "CAPACITY",
    capacity: 50,
    packages: [packageValue, packageValue],
    requestId: "00000000-0000-4000-8000-000000000001",
  };
  const savedRow = (id: string, quantity = "50") => ({
    id,
    quantity,
    length: "1.001",
    width: "1",
    height: "1.4",
    weight: "",
    checked: true,
  });
  /** A draft saved on this device for revision 1 of batch-a. */
  const savedDraft = (changes: Record<string, unknown>) =>
    JSON.stringify({
      simplePacking: false,
      sameSize: true,
      groupFill: "100",
      total: "100",
      capacity: "50",
      count: "2",
      storageFormat: "PALLET",
      lot: "",
      mode: "CAPACITY",
      rows: [savedRow("row-1"), savedRow("row-2")],
      selected: "row-1",
      customized: true,
      splitPending: false,
      displayUnit: "m",
      batchId: "batch-a",
      revision: 1,
      ...changes,
    });
  it("keeps a pending request's recovery on a shipped batch, then shows what is left", async () => {
    localStorage.setItem(
      batchKey,
      savedDraft({ pending: { kind: "commit", payload: pendingPayload } }),
    );
    shipOneUnit();
    mocks.commit.mockResolvedValueOnce(writeFailure("BATCH_SHIPPED"));
    show("batch-a");
    // The pending request keeps its own draft until its answer settles it.
    expect(getInput("Batch total quantity")).toHaveValue(100);
    fireEvent.click(getButton("Retry saved request"));
    await waitFor(() =>
      expect(mocks.commit).toHaveBeenCalledWith({
        ...pendingPayload,
        warehouseId: "warehouse-a",
      }),
    );
    await waitFor(() =>
      expect(getInput("Batch total quantity")).toHaveValue(50),
    );
    expect(screen.queryByText("Checking the previous save")).toBeNull();
    expect(getInput("Unit quantity")).toHaveValue(50);
  });
  it("keeps the recovery warning for a damaged pending request on a shipped batch", () => {
    localStorage.setItem(
      batchKey,
      savedDraft({
        pending: {
          kind: "commit",
          payload: { ...pendingPayload, requestId: "not-a-request-id" },
        },
      }),
    );
    shipOneUnit();
    show("batch-a");
    expect(
      screen.getByRole("heading", { name: "Saved batch needs recovery" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("spinbutton", { name: "Batch total quantity" }),
    ).toBeNull();
  });
  describe("a completed result whose units shipped at the same revision", () => {
    const completed = savedDraft({
      total: "100",
      capacity: "25",
      count: "4",
      rows: [savedRow("row-1", "25")],
      completed: ["unit-1", "unit-2", "unit-3", "unit-4"],
    });
    beforeEach(() => {
      mocks.batch = {
        ...serverBatch("CREATED"),
        capacity: 25,
        shippedQuantity: 25,
        packages: [1, 2, 3].map(() => ({ ...packageValue, quantity: 25 })),
      };
      mocks.batchEditable = false;
      mocks.blockedReason = "BATCH_SHIPPED";
    });
    const expectRetired = () => {
      expect(
        screen.getByRole("heading", { name: "This batch has changed" }),
      ).toBeVisible();
      expect(
        screen.getByText("Some units of this batch are no longer here."),
      ).toBeVisible();
      expect(
        screen.getByText(
          "This result lists units that have since shipped out. Load the latest batch to see what is left before choosing storage.",
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole("link", { name: /Find storage/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("100 pieces · 4 pallets"),
      ).not.toBeInTheDocument();
    };
    it("loads what is left on the batch route", () => {
      localStorage.setItem(batchKey, completed);
      show("batch-a");
      expectRetired();
      fireEvent.click(getButton("Load latest batch"));
      expect(getInput("Batch total quantity")).toHaveValue(75);
      expect(findButton("pallet 3", { pressed: false })).toBeVisible();
      expect(findButton("pallet 4", { pressed: false })).toBeNull();
    });
    it("opens the latest batch from the product route and starts that route afresh", () => {
      localStorage.setItem(key, completed);
      const view = show();
      expectRetired();
      fireEvent.click(getButton("Load latest batch"));
      expect(mocks.push).toHaveBeenCalledWith(
        "/finished-goods/batches/batch-a",
      );
      expect(localStorage.getItem(key)).toBeNull();
      view.unmount();
      // Reopening the same packing URL prepares a new batch.
      show();
      expect(
        screen.getByRole("heading", { name: "Prepare packages" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("heading", { name: "This batch has changed" }),
      ).toBeNull();
      expect(getInput("Batch total quantity")).toHaveValue(null);
    });
    it("still opens the latest batch when the product draft cannot be cleared", () => {
      localStorage.setItem(key, completed);
      const removeItem = vi
        .spyOn(Storage.prototype, "removeItem")
        .mockImplementation(() => {
          throw new Error("Storage is blocked");
        });
      try {
        show();
        fireEvent.click(getButton("Load latest batch"));
        expect(removeItem).toHaveBeenCalledWith(key);
        expect(mocks.push).toHaveBeenCalledWith(
          "/finished-goods/batches/batch-a",
        );
      } finally {
        removeItem.mockRestore();
      }
    });
  });
  it("does not reuse a different actor’s unsaved draft", () => {
    const view = show();
    split();
    view.unmount();
    mocks.actor = "user-b";
    show();
    expect(getInput("Batch total quantity")).toHaveValue(null);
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
    mocks.realScene = true;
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
    expect(getInput("จำนวนสินค้ารวมของชุดนี้")).toBeVisible();
    expect(getButton("บันทึกฉบับร่าง")).toBeVisible();
    expect(getButton("ตรวจสอบและสร้าง")).toBeDisabled();
  });
  it("does not offer mutation controls to read-only users", () => {
    mocks.canManage = false;
    show();
    expect(findButton("Save draft")).not.toBeInTheDocument();
  });
  it("can explicitly reopen a completed batch using the latest server revision", async () => {
    mocks.batch = serverBatch("CREATED", 1);
    const view = show("batch-a");
    fireEvent.click(getButton("Review repacking"));
    confirmRepacking();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Storage units created" }),
      ).toBeVisible(),
    );
    view.unmount();
    mocks.batch = serverBatch("CREATED", 2);
    show("batch-a");
    fireEvent.click(getButton("Load latest batch"));
    expect(getInput("Batch total quantity")).toHaveValue(100);
    expect(
      screen.queryByText("This batch changed in another session."),
    ).not.toBeInTheDocument();
    fireEvent.click(getButton("Review repacking"));
    confirmRepacking();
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
    fireEvent.click(getButton("Prepare another batch"));
    expect(getInput("Batch total quantity")).toHaveValue(null);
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
          getButton("Retry saved request", { root: createReview() }),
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
      renderPacking(
        <PackingScreen productId="product-a" draftToken={draftToken} />,
        { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
      );
    const first = renderToken(tokenA);
    split("110", "50");
    first.unmount();
    const second = renderToken(tokenB);
    expect(getInput("Batch total quantity")).toHaveValue(null);
    split("200", "50");
    second.unmount();
    renderToken(tokenA);
    expect(getInput("Batch total quantity")).toHaveValue(110);
    expect(
      screen.getByText(
        "Packing preview: 110 pieces → 3 pallets (50 + 50 + 10)",
      ),
    ).toBeVisible();
  });
  it("preserves the pending request when refreshing an explicit new-batch token", async () => {
    const draftToken = crypto.randomUUID();
    const renderToken = () =>
      renderPacking(
        <PackingScreen productId="product-a" draftToken={draftToken} />,
        { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
      );
    mocks.commit.mockRejectedValueOnce(new Error("offline"));
    const first = renderToken();
    prepare();
    review();
    confirm();
    await waitFor(() =>
      expect(
        getButton("Retry saved request", { root: createReview() }),
      ).toBeEnabled(),
    );
    const sent = mocks.commit.mock.calls[0]?.[0];
    first.unmount();
    renderToken();
    fireEvent.click(getButton("Retry saved request"));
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
    expect(getButton("box 3", { pressed: false })).toBeVisible();
    expect(findButton("Apply this split")).not.toBeInTheDocument();
    selectUnit(3, "box");
    expect(getInput("Unit quantity")).toHaveValue(10);
  });
  it("preserves measured entries and asks to apply a new split after a format change", () => {
    show();
    split("100", "25");
    measure();
    chooseOption("Packing format", "Box");
    expect(screen.getByLabelText(/I checked/)).not.toBeChecked();
    expect(getInput("Length (m)")).toHaveValue(1.001);
    input("Quantity per box", "50");
    expect(getButton("box 4", { pressed: false })).toBeVisible();
    expect(getButton("Apply this split")).toBeVisible();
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
    fireEvent.click(getButton("Load latest batch"));
    expect(getButton("pallet 2", { pressed: false })).toBeVisible();
    expect(findButton("pallet 3", { pressed: false })).not.toBeInTheDocument();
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
    fireEvent.click(getButton("Load latest batch"));
    expect(mocks.push).toHaveBeenCalledWith("/finished-goods/batches/batch-a");
  });
});

it("clears stale measured weight and confirmation when a unit quantity changes", () => {
  show();
  prepare();
  input("Weight (kg, optional)", "25");
  input("Unit quantity", "40");
  expect(getInput("Weight (kg, optional)")).toHaveValue(null);
  expect(
    within(selectedUnit()).getByRole("checkbox", {
      name: /I checked this unit/,
    }),
  ).not.toBeChecked();
  expect(getButton("Review and create")).toBeDisabled();
});

it("creates simple packages with fullness presets without requiring measurements", async () => {
  show(undefined, "en", true);
  split();
  expect(
    within(packingPage).queryByRole("spinbutton", { name: "Length (m)" }),
  ).not.toBeInTheDocument();
  fireEvent.click(getButton("Half (50%)"));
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
  ).toHaveAttribute("href", "/storage-map?at=pallet&id=unit-a");
  expect(
    screen.getByRole("link", { name: "Put away on the map" }),
  ).toHaveAttribute("href", "/storage-map?at=todo&tab=put");
  expect(screen.queryByRole("link", { name: /Find storage/ })).toBeNull();
});
it("blocks invalid fullness without demanding dimensions for mixed sizes", () => {
  show(undefined, "en", true);
  split();
  fireEvent.click(within(packingPage).getByRole("radio", { name: "No" }));
  input("Fullness (%) · pallet 1", "101");
  expect(getButton("Review and create")).toBeDisabled();
  input("Fullness (%) · pallet 1", "25");
  expect(getButton("Review and create")).toBeEnabled();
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
    fireEvent.click(getButton("Save draft"));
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
    fireEvent.click(getButton("Save draft"));
    expect(
      await screen.findByText(
        "You do not have permission to change this record.",
      ),
    ).toBeVisible();
    // A denial is not a definite answer to this command: keep its retry.
    expect(getButton("Retry saved request")).toBeEnabled();
    const sent = mocks.save.mock.calls[0]?.[0];
    expect(JSON.parse(localStorage.getItem(key)!).pending).toBeDefined();

    mocks.save.mockResolvedValueOnce(
      writeFailure("FIELD_INVALID", "totalQuantity"),
    );
    fireEvent.click(getButton("Retry saved request"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(sent);
    expect(
      await screen.findByText(
        "Enter valid values: required text and positive numbers within the allowed limits.",
      ),
    ).toBeVisible();
    expect(findButton("Retry saved request")).not.toBeInTheDocument();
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
    fireEvent.click(getButton("Save draft"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const originalRequest = mocks.save.mock.calls[0]?.[0];
    first.unmount();

    // The remounted editor retries the saved request and learns the refusal
    // before the original owner receives that same delayed server answer.
    const current = show();
    fireEvent.click(getButton("Retry saved request"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1]?.[0]).toEqual(originalRequest);
    await waitFor(() =>
      expect(findButton("Retry saved request")).not.toBeInTheDocument(),
    );
    input("Batch total quantity", "200");
    expect(getInput("Batch total quantity")).toHaveValue(200);

    await act(async () => resolveOldSave(refusal));
    current.unmount();
    show();
    expect(getInput("Batch total quantity")).toHaveValue(200);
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
  fireEvent.click(screen.getByLabelText("pallet 2"));
  fireEvent.click(
    getButton("Copy selected dimensions", { root: selectedUnit() }),
  );
  selectUnit(2);
  expect(getInput("Length (m)")).toHaveValue(1.001);
  expect(getInput("Weight (kg, optional)")).toHaveValue(null);
});
it("undo restores measurements after applying a replacement split", () => {
  show();
  split("100", "25");
  measure();
  input("Quantity per pallet", "50");
  fireEvent.click(getButton("Apply this split"));
  fireEvent.click(getButton("Undo row change"));
  expect(getInput("Length (m)")).toHaveValue(1.001);
  expect(getButton("pallet 4", { pressed: false })).toBeVisible();
});

it("guards an unsent packing draft when browser storage cannot retain it", () => {
  renderPacking(
    <NavigationGuardProvider>
      <PackingScreen productId="product-a" />
    </NavigationGuardProvider>,
    { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
  );
  const storage = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
  input("Batch total quantity", "100");
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  const dialog = screen.getByRole("dialog", { name: "Discard changes?" });
  expect(dialog).toBeVisible();
  fireEvent.click(getButton("Keep editing", { root: dialog }));
  expect(getInput("Batch total quantity")).toHaveValue(100);
  expect(leave).not.toHaveBeenCalled();
  storage.mockRestore();
});

describe("cross-warehouse packing context", () => {
  it("restores cross-warehouse packing context across product breadcrumb, draft save, batch review, and next batch", async () => {
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    const first = renderPacking(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
    );
    await waitFor(() =>
      expect(mocks.selectWarehouse).toHaveBeenCalledWith("warehouse-b"),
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
    fireEvent.click(getButton("Save draft"));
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
    const committed = renderPacking(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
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
    fireEvent.click(getButton("Review or edit this batch"));
    expect(mocks.push).toHaveBeenCalledWith(
      "/finished-goods/batches/batch-a?warehouseId=warehouse-b",
    );
    committed.unmount();

    // Prepare another batch from a committed batch preserves cross-warehouse packing URL.
    localStorage.clear();
    mocks.push.mockReset();
    mocks.batch = serverBatch("CREATED", 1);
    renderPacking(
      <PackingScreen batchId="batch-a" requestedWarehouseId="warehouse-b" />,
      { finishedGoodsWorkflow: "packing", locale: "en", workspace: false },
    );
    fireEvent.click(getButton("Review repacking"));
    confirmRepacking();
    expect(
      await screen.findByRole("heading", { name: "Storage units created" }),
    ).toBeVisible();
    expect(mocks.commit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        batchId: "batch-a",
        warehouseId: "warehouse-b",
      }),
    );
    fireEvent.click(getButton("Prepare another batch"));
    expect(mocks.push).toHaveBeenCalledWith(
      "/finished-goods/products/product-a/packing?warehouseId=warehouse-b",
    );
  });

  it("yields cross-warehouse packing override when the user switches warehouse", async () => {
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods/products/product-a/packing?warehouseId=warehouse-b",
    );
    mocks.extraWarehouses = [
      { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
    ];
    const view = renderPacking(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
      {
        finishedGoodsWorkflow: "packing",
        locale: "en",
        workspace: false,
        preserveProviders: true,
      },
    );
    await waitFor(() =>
      expect(mocks.selectWarehouse).toHaveBeenCalledWith("warehouse-b"),
    );

    // Workspace syncs to warehouse-b, then the user switches to warehouse-a.
    mocks.warehouseId = "warehouse-b";
    view.rerender(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
    );
    mocks.queryCalls = [];
    mocks.warehouseId = "warehouse-a";
    view.rerender(
      <PackingScreen
        productId="product-a"
        requestedWarehouseId="warehouse-b"
      />,
    );

    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).get("warehouseId"),
      ).toBeNull(),
    );
    expect(mocks.queryCalls).toContainEqual({
      name: "finishedGoods/workflow:getProduct",
      args: { warehouseId: "warehouse-a", productId: "product-a" },
    });
    expect(
      screen.getByRole("link", { name: "Packaging cartons" }),
    ).toHaveAttribute("href", "/finished-goods/products/product-a");

    split();
    fireEvent.click(getButton("Save draft"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      warehouseId: "warehouse-a",
    });
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/finished-goods/batches/batch-a",
      ),
    );
  });
});
