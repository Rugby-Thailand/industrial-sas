import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodsWorkspace,
  querySuccess,
  writeSuccess,
} from "@tests/fixtures/finished-goods-ui";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { JobScanRecordsScreen } from "./JobScanRecords";

type Row = {
  id: string;
  factoryOrder: string;
  productBarcodeText: string;
  locationText: string;
  mapped: boolean;
  source: string;
  createdAt: number;
  version: number;
  shippedAt?: number;
  shipmentRef?: string;
};
type Target = {
  ids: string[];
  expectedVersions: { id: string; version: number }[];
};
const HOUR = 60 * 60 * 1000;

const mocks = vi.hoisted(() => ({
  records: [] as Row[],
  ship: vi.fn<(args: Target) => Promise<unknown>>(),
  returnToStock: vi.fn<(args: Target) => Promise<unknown>>(),
  deleteScans: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useConvex: () => ({ query: vi.fn(), action: vi.fn() }),
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: { filter: string },
  ) => {
    const name = getFunctionName(ref);
    if (!name.endsWith(":listJobScans"))
      return querySuccess({ items: [], status: "ready", isDone: true });
    // The server's filter: in-stock filters never list shipped jobs.
    const items = mocks.records.filter((record) =>
      args.filter === "SHIPPED"
        ? record.shippedAt !== undefined
        : record.shippedAt === undefined &&
          (args.filter === "ALL" ||
            record.mapped === (args.filter === "MAPPED")),
    );
    return querySuccess({
      status: "ready",
      scanned: items.length,
      items,
      isDone: true,
      continueCursor: "",
    });
  },
}));
vi.mock("@clerk/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => [
      "masterData.storageLayout.manage",
      "finishedGoods.scanRecords.read",
      "finishedGoods.scanRecords.create",
      "finishedGoods.scanRecords.update",
      "finishedGoods.scanRecords.delete",
    ],
  ),
);
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => finishedGoodsWorkspace,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ back: vi.fn(), replace: vi.fn() }),
}));

/** The fake server applies a shipment or return to the listed rows. */
function apply({ ids }: Target, shipped: boolean) {
  mocks.records = mocks.records.map((record) => {
    if (!ids.includes(record.id)) return record;
    const { shippedAt: _shippedAt, ...rest } = record;
    const version = record.version + 1;
    return shipped
      ? { ...rest, version, shippedAt: Date.now() }
      : { ...rest, version };
  });
  return writeSuccess(ids[0]!);
}

const render = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <JobScanRecordsScreen />
    </NavigationGuardProvider>,
    { finishedGoodsWorkflow: "jobScanRecords", locale: "en", workspace: false },
  );

async function nativeBack() {
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}

beforeEach(() => {
  registerTestMutation(fgRefs.shipJobScans, mocks.ship);
  registerTestMutation(fgRefs.returnJobScansToStock, mocks.returnToStock);
  registerTestMutation(fgRefs.deleteJobScans, mocks.deleteScans);
  vi.clearAllMocks();
  clearCursorPositions();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/en/finished-goods/scan/records");
  mocks.records = [
    {
      id: "scan-a",
      factoryOrder: "FO001",
      productBarcodeText: "PRODUCT-A",
      locationText: "Dock",
      mapped: false,
      source: "MANUAL",
      createdAt: 1000,
      version: 1,
    },
    {
      id: "scan-b",
      factoryOrder: "FO002",
      productBarcodeText: "PRODUCT-B",
      locationText: "Dock",
      mapped: false,
      source: "BARCODE",
      createdAt: 2000,
      version: 3,
    },
    {
      id: "scan-c",
      factoryOrder: "FO003",
      productBarcodeText: "PRODUCT-C",
      locationText: "Dock",
      mapped: false,
      source: "AI",
      createdAt: 3000,
      version: 1,
    },
  ];
  mocks.ship.mockImplementation(async (args) => apply(args, true));
  mocks.returnToStock.mockImplementation(async (args) => apply(args, false));
});

it("ships the reviewed selection out of stock and Undo returns it", async () => {
  const user = userEvent.setup();
  render();
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(screen.getByRole("checkbox", { name: "Select FO002" }));
  await user.click(
    screen.getByRole("button", { name: "Ship out 2 selected jobs" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Ship out 2 jobs?" });
  expect(await axe(dialog)).toHaveNoViolations();
  await user.type(
    within(dialog).getByRole("textbox", {
      name: "Delivery note or reference (optional)",
    }),
    " DN-7 ",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Ship out 2 jobs" }),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(mocks.ship).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    requestId: expect.any(String),
    ids: ["scan-a", "scan-b"],
    expectedVersions: [
      { id: "scan-a", version: 1 },
      { id: "scan-b", version: 3 },
    ],
    shipmentRef: "DN-7",
  });
  expect(screen.queryByText("FO001")).not.toBeInTheDocument();
  expect(screen.queryByText("FO002")).not.toBeInTheDocument();
  expect(await screen.findByText("2 jobs shipped out.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(screen.getByText("Returned to stock.")).toBeInTheDocument(),
  );
  expect(mocks.returnToStock).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    requestId: expect.any(String),
    ids: ["scan-a", "scan-b"],
    expectedVersions: [
      { id: "scan-a", version: 2 },
      { id: "scan-b", version: 4 },
    ],
  });
  const requestOf = (call: unknown) =>
    (call as { requestId: string }).requestId;
  expect(requestOf(mocks.returnToStock.mock.calls[0]![0])).not.toBe(
    requestOf(mocks.ship.mock.calls[0]![0]),
  );
  expect(screen.getByText("FO001")).toBeInTheDocument();
  expect(screen.getByText("FO002")).toBeInTheDocument();
});

it("keeps a pending ship-out confirmation through native Back, then consumes it on success", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState({}, "", "/en/finished-goods/scan/records#rows");
  const user = userEvent.setup();
  let finish!: () => void;
  mocks.ship.mockImplementationOnce(
    (args) =>
      new Promise((resolve) => {
        finish = () => resolve(apply(args, true));
      }),
  );
  const view = render();
  try {
    await user.click(screen.getByRole("checkbox", { name: "Select FO003" }));
    await user.click(
      screen.getByRole("button", { name: "Ship out 1 selected job" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Ship out 1 job?" });
    await user.click(
      within(dialog).getByRole("button", { name: "Ship out 1 job" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Shipping out…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await nativeBack();
    expect(
      screen.getByRole("dialog", { name: "Ship out 1 job?" }),
    ).toBeVisible();
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) await user.click(keep);
    expect(mocks.ship).toHaveBeenCalledOnce();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("1 job shipped out.")).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname + window.location.hash).toBe(
        "/en/finished-goods/scan/records#rows",
      ),
    );
    await nativeBack();
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("offers Return to stock instead of Delete under Shipped, within 24 hours", async () => {
  const now = Date.now();
  mocks.records = [
    {
      ...mocks.records[0]!,
      shippedAt: now - HOUR,
      shipmentRef: "DN-1",
      version: 2,
    },
    { ...mocks.records[1]!, shippedAt: now - 25 * HOUR },
    mocks.records[2]!,
  ];
  const user = userEvent.setup();
  render();
  await user.click(screen.getByRole("button", { name: "Shipped" }));
  expect(screen.queryByText("FO003")).not.toBeInTheDocument();
  expect(screen.getByText(/Ref DN-1/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Delete record/ })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Return FO001 to stock" }),
  ).toBeInTheDocument();
  // Past the window the server would refuse, so the row offers nothing.
  expect(
    screen.queryByRole("button", { name: "Return FO002 to stock" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /Set location for/ })).toBeNull();

  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  expect(screen.queryByRole("button", { name: /selected record/ })).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Return 1 selected job to stock" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Return 1 job to stock?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Return 1 job" }),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(mocks.returnToStock).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    requestId: expect.any(String),
    ids: ["scan-a"],
    expectedVersions: [{ id: "scan-a", version: 2 }],
  });
  expect(screen.queryByText("FO001")).not.toBeInTheDocument();
  expect(await screen.findByText("Returned to stock.")).toBeInTheDocument();
});

it("leaves expired shipments out of Select All and drops one that expires while open", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
  try {
    const now = Date.now();
    mocks.records = [
      { ...mocks.records[0]!, shippedAt: now - HOUR, version: 2 },
      // Half an hour left in its window.
      { ...mocks.records[1]!, shippedAt: now - 23.5 * HOUR },
      { ...mocks.records[2]!, shippedAt: now - 25 * HOUR },
    ];
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render();
    await user.click(screen.getByRole("button", { name: "Shipped" }));
    expect(screen.getByText("FO003")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select FO003" })).toBeNull();
    await user.click(
      screen.getByRole("checkbox", { name: "Select all on this page" }),
    );
    expect(
      screen.getByRole("button", { name: "Return 2 selected jobs to stock" }),
    ).toBeEnabled();

    await act(async () => {
      vi.advanceTimersByTime(HOUR / 2);
    });
    expect(screen.queryByRole("checkbox", { name: "Select FO002" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Return FO002 to stock" }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Return 1 selected job to stock" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Return 1 job to stock?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Return 1 job" }),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.returnToStock).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      requestId: expect.any(String),
      ids: ["scan-a"],
      expectedVersions: [{ id: "scan-a", version: 2 }],
    });
  } finally {
    vi.useRealTimers();
  }
});

it("tells staff to ship out instead of deleting when goods leave", async () => {
  const user = userEvent.setup();
  render();
  await user.click(screen.getByRole("button", { name: "Delete record FO001" }));
  const dialog = screen.getByRole("dialog", {
    name: "Delete 1 scanned record?",
  });
  expect(
    within(dialog).getByText(
      "For scans made by mistake. Use Ship out when goods leave.",
    ),
  ).toBeInTheDocument();
});
