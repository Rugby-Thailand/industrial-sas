import {
  nativeBack,
  publishQueries,
  server,
} from "@tests/fixtures/inventory-ui";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";
import { writeSuccess } from "@tests/fixtures/finished-goods-ui";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { JobCustomerDialog } from "./JobCustomerDialog";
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

const mocks = {
  records: [] as Row[],
  ship: vi.fn<(args: Target) => Promise<unknown>>(),
  returnToStock: vi.fn<(args: Target) => Promise<unknown>>(),
  deleteScans: vi.fn(),
};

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

beforeEach(() => {
  server.answers[getFunctionName(fgRefs.listJobScans)] = (args) => {
    // The server's filter: in-stock filters never list shipped jobs.
    const items = mocks.records.filter((record) =>
      args.filter === "SHIPPED"
        ? record.shippedAt !== undefined
        : record.shippedAt === undefined &&
          (args.filter === "ALL" ||
            record.mapped === (args.filter === "MAPPED")),
    );
    return {
      status: "ready",
      scanned: items.length,
      items,
      isDone: true,
      continueCursor: "",
    };
  };
  // Tickets without a customer leave in one block, as before customers.
  server.answers[getFunctionName(fgRefs.jobRequirements)] = (args) => [
    { customer: null, jobScanIds: args.jobScanIds },
  ];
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
    shipments: [{ customerId: null, shipmentRef: "DN-7" }],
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

const plant = (extra: object) => ({
  siteId: "site-1",
  name: "Rayong plant",
  isDefault: true,
  ...extra,
});
const siam = {
  customerId: "customer-siam",
  name: "Siam Steel",
  requirements: {
    partialDeliveryAllowed: false,
    rules: [
      { text: "Gate 3 only", appliesTo: "SHIPPING" },
      { text: "Label up", appliesTo: "PACKING" },
    ],
  },
  sites: [
    plant({ maxVehicle: "TRUCK_6W" }),
    plant({ siteId: "site-2", name: "Chonburi", isDefault: false }),
  ],
};
const eastern = {
  customerId: "customer-eastern",
  name: "Eastern Wire",
  requirements: null,
  sites: [],
};

it("gives each customer their own block, delivery note and site in one ship-out", async () => {
  server.answers[getFunctionName(fgRefs.jobRequirements)] = () => [
    { customer: eastern, jobScanIds: ["scan-b"] },
    { customer: siam, jobScanIds: ["scan-a"] },
  ];
  const user = userEvent.setup();
  render();
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(screen.getByRole("checkbox", { name: "Select FO002" }));
  await user.click(
    screen.getByRole("button", { name: "Ship out 2 selected jobs" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Ship out 2 jobs?" });
  const steel = within(dialog).getByRole("group", { name: "Siam Steel" });
  const wire = within(dialog).getByRole("group", { name: "Eastern Wire" });
  expect(steel).toHaveTextContent("1 job · FO001");
  expect(within(steel).getByText("Gate 3 only")).toBeVisible();
  expect(
    within(steel).getByText("Complete orders only. No part deliveries"),
  ).toBeVisible();
  expect(within(steel).queryByText("Label up")).toBeNull();
  // The default site is chosen, with its limits under it.
  expect(within(steel).getByRole("combobox")).toHaveTextContent("Rayong plant");
  expect(steel).toHaveTextContent("Largest truck: 6-wheel truck");
  expect(within(wire).queryByRole("combobox")).toBeNull();
  expect(await axe(dialog)).toHaveNoViolations();

  const note = { name: "Delivery note or reference (optional)" };
  await user.type(within(steel).getByRole("textbox", note), "DN-7");
  await user.type(within(wire).getByRole("textbox", note), "DN-8");
  chooseOption("Deliver to", "Chonburi");
  await user.click(
    within(dialog).getByRole("button", { name: "Ship out 2 jobs" }),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(mocks.ship.mock.calls[0]![0]).toMatchObject({
    ids: ["scan-a", "scan-b"],
    shipments: [
      { customerId: "customer-eastern", shipmentRef: "DN-8" },
      {
        customerId: "customer-siam",
        shipmentRef: "DN-7",
        siteId: "site-2",
      },
    ],
  });
});

async function reviewOne(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(
    screen.getByRole("button", { name: "Ship out 1 selected job" }),
  );
  return screen.getByRole("dialog", { name: "Ship out 1 job?" });
}
const requirementsFor = (customer: object | null) => {
  server.answers[getFunctionName(fgRefs.jobRequirements)] = () => [
    { customer, jobScanIds: ["scan-a"] },
  ];
};

it("asks before Cancel or Back drops a delivery note or a chosen site", async () => {
  requirementsFor(siam);
  const user = userEvent.setup();
  render();
  const dialog = await reviewOne(user);
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  const keep = () => screen.findByRole("button", { name: "Keep editing" });
  chooseOption("Deliver to", "Chonburi");
  await nativeBack();
  await user.click(await keep());
  expect(dialog).toHaveTextContent("Chonburi");
  // The default site again: nothing would be lost.
  chooseOption("Deliver to", "Rayong plant");
  await user.type(within(dialog).getByRole("textbox"), "DN-7");
  await user.click(cancel);
  await user.click(await keep());
  expect(within(dialog).getByRole("textbox")).toHaveValue("DN-7");
  await user.clear(within(dialog).getByRole("textbox"));
  await user.click(cancel);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mocks.ship).not.toHaveBeenCalled();

  // The next review is guarded again.
  await user.click(
    screen.getByRole("button", { name: "Ship out 1 selected job" }),
  );
  const next = screen.getByRole("dialog", { name: "Ship out 1 job?" });
  await user.type(within(next).getByRole("textbox"), "DN-8");
  await user.click(within(next).getByRole("button", { name: "Cancel" }));
  await user.click(await screen.findByRole("button", { name: /^Discard/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("does not ship to a chosen site that was removed until another is chosen", async () => {
  requirementsFor(siam);
  const user = userEvent.setup();
  render();
  const dialog = await reviewOne(user);
  chooseOption("Deliver to", "Chonburi");
  const confirm = within(dialog).getByRole("button", {
    name: "Ship out 1 job",
  });
  expect(confirm).toBeEnabled();
  act(() => {
    requirementsFor({ ...siam, sites: [siam.sites[0]] });
    publishQueries();
  });
  expect(dialog).toHaveTextContent(
    "This delivery site was removed. Choose again.",
  );
  expect(confirm).toBeDisabled();
  chooseOption("Deliver to", "Rayong plant");
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(mocks.ship.mock.calls[0]![0]).toMatchObject({
    shipments: [{ customerId: "customer-siam", siteId: "site-1" }],
  });
});

it("says so when an open job is no longer linked to a customer", async () => {
  requirementsFor(siam);
  const change = vi.fn();
  renderWithIntl(
    <NavigationGuardProvider>
      <JobCustomerDialog
        warehouseId="warehouse-a"
        job={{ id: "scan-a", factoryOrder: "FO001" }}
        open
        onOpenChange={change}
      />
    </NavigationGuardProvider>,
    { finishedGoodsWorkflow: "jobScanRecords", locale: "en", workspace: false },
  );
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Rayong plant");
  act(() => {
    server.answers[getFunctionName(fgRefs.jobRequirements)] = () => [];
    publishQueries();
  });
  expect(dialog).toHaveTextContent(
    "This job is no longer linked to a customer.",
  );
  expect(dialog).not.toHaveTextContent("Rayong plant");
  await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(change).toHaveBeenCalledWith(false);
});

it("still ships under one reference when the customers cannot be read", async () => {
  server.denied.add(getFunctionName(fgRefs.jobRequirements));
  const user = userEvent.setup();
  render();
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(
    screen.getByRole("button", { name: "Ship out 1 selected job" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Ship out 1 job?" });
  await user.type(within(dialog).getByRole("textbox"), "DN-9");
  await user.click(
    within(dialog).getByRole("button", { name: "Ship out 1 job" }),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  const sent = mocks.ship.mock.calls[0]![0];
  expect(sent).toMatchObject({ ids: ["scan-a"], shipmentRef: "DN-9" });
  expect(sent).not.toHaveProperty("shipments");
});

it("a customer's due jobs open ticked, once, and leave the rest alone", async () => {
  mocks.records = mocks.records.map((record, index) => ({
    ...record,
    deliveryOn: ["2026-06-01", "2099-01-01", undefined][index],
  })) as Row[];
  window.history.replaceState(
    null,
    "",
    `/en/finished-goods/scan/records?scans=${encodeURIComponent(
      JSON.stringify({
        filter: "ALL",
        search: "",
        customerId: "customer-siam",
        dueBy: "2026-06-02",
        pick: true,
      }),
    )}`,
  );
  server.answers[getFunctionName(fgRefs.listJobScans)] = (args) => {
    const items = mocks.records.filter(
      (record) =>
        !args.dueBy ||
        ((record as { deliveryOn?: string }).deliveryOn ?? "9999") <=
          (args.dueBy as string),
    );
    return {
      status: "ready",
      scanned: items.length,
      items,
      isDone: true,
      continueCursor: "",
    };
  };
  const user = userEvent.setup();
  render();
  const box = await screen.findByRole("checkbox", { name: "Select FO001" });
  await waitFor(() => expect(box).toBeChecked());
  expect(screen.queryByText("FO002")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Ship out 1 selected job" }),
  ).toBeEnabled();
  // Unticking stays unticked: the jobs are picked on arrival only.
  await user.click(box);
  expect(box).not.toBeChecked();
});

it("drops the due date when the list changes to Shipped", async () => {
  window.history.replaceState(
    null,
    "",
    `/en/finished-goods/scan/records?scans=${encodeURIComponent(
      JSON.stringify({ filter: "ALL", search: "", dueBy: "2026-06-02" }),
    )}`,
  );
  const user = userEvent.setup();
  render();
  expect(screen.getByText(/Jun 2, 2026/)).toBeVisible();
  await user.click(screen.getByRole("radio", { name: "Shipped" }));
  await waitFor(() =>
    expect(decodeURIComponent(window.location.search)).toContain("SHIPPED"),
  );
  expect(decodeURIComponent(window.location.search)).not.toContain("dueBy");
  await user.click(screen.getByRole("radio", { name: "All" }));
  expect(screen.queryByText(/Jun 2, 2026/)).toBeNull();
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
  await user.click(screen.getByRole("radio", { name: "Shipped" }));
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
    await user.click(screen.getByRole("radio", { name: "Shipped" }));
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
