import { getFunctionName } from "convex/server";
import { guardedNavigate } from "@/lib/navigationGuard";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import type * as NextNavigation from "next/navigation";
import type * as WorkspaceProviderModule from "@/components/providers/WorkspaceProvider";
import { api } from "../../../../convex/_generated/api";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, type ComponentProps, type ReactNode } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  querySuccess,
  writeSuccess,
  writeFailure,
} from "@tests/fixtures/finished-goods-ui";
import { JobScanScreen } from "./JobScanScreen";
import type * as PhotoCaptureModule from "./PhotoCapture";
import type * as PreparePhotoModule from "./prepareJobTicketPhoto";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  save: vi.fn(),
  customerQuery: vi.fn(),
  canReadCustomers: false,
  resize: vi.fn(),
  prepareUpload: vi.fn(),
  upload: vi.fn(),
  extract: vi.fn(),
  toDataUrl: vi.fn(),
  imageCodes: undefined as ((codes: string[]) => void) | undefined,
  decode: undefined as ((code: string) => void) | undefined,
  pickerPresentation: [] as (string | undefined)[],
  realPhotos: false,
  warehouseId: "warehouse-a",
  warehouses: [] as { id: string; code: string; name: string }[],
  workspaceComplete: true,
  selectWarehouse: vi.fn(),
  actorId: "actor-a",
}));
vi.mock("../BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({
    onCode,
    onImageCodes,
    closeControl = true,
    progress,
    actions,
  }: {
    onImageCodes?: (codes: string[]) => void;
    onCode: (code: string) => void;
    closeControl?: boolean;
    progress?: ReactNode;
    actions?: ReactNode;
  }) => {
    mocks.decode = onCode;
    mocks.imageCodes = onImageCodes;
    return (
      <div>
        QA barcode scanner active
        {/* The real frame renders its Stop camera close unless opted out. */}
        {closeControl && <button>Stop camera</button>}
        {progress}
        {actions}
      </div>
    );
  },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: mocks.replace }),
}));
vi.mock("convex/react", () => ({
  useQuery: (query: unknown, args: unknown) => mocks.customerQuery(query, args),
  // The linked-warehouse gate reads its exact lookup without throwing.
  useQueries: (queries: Record<string, { query: unknown; args: unknown }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => [
        key,
        mocks.customerQuery(query, args),
      ]),
    ),
  useMutation: getTestMutation,
  useAction: () => mocks.extract,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof NextNavigation>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<typeof WorkspaceProviderModule>()),
  useWorkspace: () => ({
    readiness: { kind: "READY_TO_QUERY" },
    warehouses: mocks.warehouses,
    complete: mocks.workspaceComplete,
    selectedWarehouseId: mocks.warehouseId,
    selectWarehouse: mocks.selectWarehouse,
    navigationPermissions: mocks.canReadCustomers
      ? ["masterData.customer.read"]
      : [],
  }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(mocks.warehouseId),
}));
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: (scope: string) => `${scope}:${mocks.actorId}`,
}));
vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => true }));
vi.mock("@/lib/uploadthing", () => ({
  useUploadThing: () => ({ startUpload: mocks.upload }),
}));
vi.mock("./LocationPicker", () => ({
  LocationPicker: ({
    onPick,
    presentation,
  }: {
    onPick: (location: Record<string, unknown> & { text: string }) => void;
    presentation?: string;
  }) => (
    mocks.pickerPresentation.push(presentation),
    (
      <>
        <button onClick={() => onPick({ text: "DEMO-L01" })}>
          Choose demo location
        </button>
        <button
          onClick={() =>
            onPick({
              text: "F1-L1-1",
              code: "F1-L1-1",
              locationId: "location-f1",
              buildingName: "Building A",
              floorNumber: 1,
            })
          }
        >
          Choose mapped location
        </button>
        <button
          onClick={() =>
            onPick({
              text: "F1-L1-2",
              code: "F1-L1-2",
              name: "F1-L1-2",
              locationId: "location-f2",
              buildingName: "Building A",
              floorNumber: 1,
            })
          }
        >
          Choose location named by its code
        </button>
        <button
          onClick={() =>
            onPick({
              text: "F1-L1-3",
              code: "F1-L1-3",
              name: "North dock",
              locationId: "location-f3",
            })
          }
        >
          Choose named location
        </button>
      </>
    )
  ),
}));
vi.mock("./PhotoCapture", async (original) => {
  const actual = await original<typeof PhotoCaptureModule>();
  return {
    PhotoCapture: (props: ComponentProps<typeof actual.PhotoCapture>) =>
      mocks.realPhotos ? (
        <actual.PhotoCapture {...props} />
      ) : (
        <>
          {props.actions}
          <button
            onClick={() =>
              props.onSubmit([
                new File(["bad-image"], "demo.jpg", { type: "image/jpeg" }),
              ])
            }
          >
            Submit demo photo
          </button>
        </>
      ),
  };
});

vi.mock("./imageDataUrl", () => ({
  toDataUrl: mocks.toDataUrl,
}));
vi.mock("./prepareJobTicketPhoto", async (original) => ({
  ...(await original<typeof PreparePhotoModule>()),
  prepareJobTicketPhoto: async (
    file: File,
    { onAiReady }: { onAiReady: (image: File) => Promise<void> },
  ) => {
    const image: File = await mocks.resize(file);
    await onAiReady(image);
    return mocks.prepareUpload(image);
  },
}));

beforeEach(() => {
  registerTestMutation(fgRefs.saveJobScans, mocks.save);
  localStorage.clear();

  mocks.realPhotos = false;
  mocks.canReadCustomers = false;
  mocks.customerQuery.mockReset();
  mocks.warehouseId = "warehouse-a";
  mocks.warehouses = [];
  mocks.workspaceComplete = true;
  mocks.selectWarehouse.mockReset();
  mocks.actorId = "actor-a";
  window.history.replaceState({ __NA: true }, "", "/en/finished-goods/scan");
  mocks.upload.mockReset().mockResolvedValue(undefined);
  mocks.extract.mockReset().mockResolvedValue(querySuccess({ ok: false }));
  mocks.toDataUrl.mockReset().mockResolvedValue("data:image/jpeg;base64,AA");
  mocks.save.mockReset().mockResolvedValue(writeSuccess("scan-a"));
  mocks.replace.mockReset();
  mocks.resize.mockReset().mockRejectedValue(new Error("Unreadable image"));
  mocks.prepareUpload
    .mockReset()
    .mockImplementation(async (image: File) => image);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function start(preserveProviders = false) {
  const view = renderWithIntl(<JobScanScreen />, {
    locale: "en",
    preserveProviders,
  });
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  return view;
}
function addTicket(index = 0) {
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Job No\./ })[index]!,
    { target: { value: "FO69070073" } },
  );
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[index]!,
    { target: { value: "DEMO-BOX" } },
  );
}

function allowCustomer(status: "ACTIVE" | "ARCHIVED" = "ACTIVE") {
  mocks.canReadCustomers = true;
  mocks.customerQuery.mockImplementation((_query, args) =>
    args === "skip"
      ? undefined
      : querySuccess({
          customerId: "customer-a",
          name: "Acme Foods",
          code: "C-001",
          status,
        }),
  );
}

it("waits for a pending customer lookup before creating a manual ticket", () => {
  mocks.canReadCustomers = true;
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?customer=customer-a",
  );
  const view = start(true);
  const manual = screen.getByRole("button", { name: "Add manually" });
  expect(manual).toBeDisabled();
  fireEvent.click(manual);
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  allowCustomer();
  view.rerender(<JobScanScreen />);
  expect(manual).toBeEnabled();
  addTicket();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: /More details/ }));
  expect(screen.getByRole("textbox", { name: "Customer" })).toHaveValue(
    "Acme Foods",
  );
});

it("prefills editable manual customer text and keeps mismatch advisory when saving", async () => {
  allowCustomer();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?customer=customer-a",
  );
  start();
  expect(mocks.customerQuery).toHaveBeenCalledWith(
    api.customers.catalogue.getCustomer,
    { customerId: "customer-a" },
  );
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /More details/ }));
  const customer = screen.getByRole("textbox", { name: "Customer" });
  expect(customer).toHaveValue("Acme Foods");
  const hint = /name on the ticket differs/;
  fireEvent.change(customer, { target: { value: "ＡＣＭＥ  foods" } });
  expect(screen.queryByText(hint)).not.toBeInTheDocument();
  fireEvent.change(customer, { target: { value: "Different ticket name" } });
  expect(screen.getByText(hint)).toBeVisible();
  const save = screen.getByRole("button", { name: /Save 1/ });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(
    await screen.findByRole("link", { name: "View customer jobs" }),
  ).toHaveAttribute("href", "/master-data/customers/customer-a?section=jobs");
  expect(mocks.save).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [expect.objectContaining({ customer: "Different ticket name" })],
    }),
  );
});

it.each([
  ["malformed", "customer%20a", true],
  ["forbidden", "customer-a", false],
  ["archived", "customer-a", true],
  ["missing", "customer-a", true],
] as const)("silently ignores a %s scan customer", (reason, id, permitted) => {
  allowCustomer("ARCHIVED");
  mocks.canReadCustomers = permitted;
  if (reason === "missing")
    mocks.customerQuery.mockReturnValue(querySuccess(null));
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/en/finished-goods/scan?customer=${id}`,
  );
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /More details/ }));
  expect(screen.getByRole("textbox", { name: "Customer" })).toHaveValue("");
  expect(screen.queryByText(/Scanning for/)).not.toBeInTheDocument();
  if (!permitted || reason === "malformed")
    expect(mocks.customerQuery).toHaveBeenCalledWith(
      api.customers.catalogue.getCustomer,
      "skip",
    );
});

it("native Back after a customer scan receipt restores the workspace locale, query and hash", async () => {
  allowCustomer();
  const origin =
    "/th/master-data/customers/customer-a?section=jobs&warehouse=warehouse-a&filter=unmapped#recent";
  mocks.replace.mockImplementation((href: string) =>
    window.history.replaceState(window.history.state, "", `/th${href}`),
  );
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  window.history.pushState(
    { appNavigationIndex: 1, appRouteOrigin: { href: origin, index: 0 } },
    "",
    "/th/finished-goods/scan?customer=customer-a",
  );
  const view = start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await screen.findByRole("link", { name: "View customer jobs" });
  await waitFor(() =>
    expect(window.location.search).toBe("?customer=customer-a"),
  );
  expect(mocks.replace).toHaveBeenCalledWith(
    "/finished-goods/scan?customer=customer-a",
  );
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(origin),
  );
  view.unmount();
  act(() => window.history.forward());
  await waitFor(() =>
    expect(window.location.search).toBe("?customer=customer-a"),
  );
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Choose demo location" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "View customer jobs" }),
  ).not.toBeInTheDocument();
});

it("a customer scan linked to its workspace warehouse saves there and keeps the warehouse through completion, Back and Forward", async () => {
  allowCustomer();
  mocks.warehouses = [
    { id: "warehouse-a", code: "QA", name: "QA Warehouse" },
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
  const origin =
    "/th/master-data/customers/customer-a?section=jobs&warehouse=warehouse-b#recent";
  const scanUrl =
    "/finished-goods/scan?customer=customer-a&warehouseId=warehouse-b";
  mocks.replace.mockImplementation((href: string) =>
    window.history.replaceState(window.history.state, "", `/th${href}`),
  );
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  window.history.pushState(
    { appNavigationIndex: 1, appRouteOrigin: { href: origin, index: 0 } },
    "",
    `/th${scanUrl}`,
  );
  const scoped = () => <JobScanScreen requestedWarehouseId="warehouse-b" />;
  const view = renderWithIntl(scoped(), { locale: "en" });
  expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
    "Working in WH-B · Warehouse B",
  );
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  expect(
    await screen.findByRole("link", { name: "View customer jobs" }),
  ).toHaveAttribute(
    "href",
    "/master-data/customers/customer-a?section=jobs&warehouse=warehouse-b",
  );
  expect(mocks.save).toHaveBeenCalledOnce();
  const records = screen.getByRole("link", { name: "View this record" });
  const recordsUrl = new URL(
    records.getAttribute("href")!,
    window.location.origin,
  );
  expect(recordsUrl.pathname).toBe("/finished-goods/scan/records");
  expect(recordsUrl.searchParams.get("warehouseId")).toBe("warehouse-b");
  expect(JSON.parse(recordsUrl.searchParams.get("scans")!)).toEqual({
    receipt: mocks.save.mock.calls[0]![0].requestId,
  });
  expect(mocks.save.mock.calls[0]![0]).toMatchObject({
    warehouseId: "warehouse-b",
    items: [expect.objectContaining({ factoryOrder: "FO69070073" })],
  });
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(scanUrl));
  expect(window.location.pathname + window.location.search).toBe(
    `/th${scanUrl}`,
  );
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();

  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(origin),
  );
  view.unmount();
  act(() => window.history.forward());
  await waitFor(() =>
    expect(window.location.pathname + window.location.search).toBe(
      `/th${scanUrl}`,
    ),
  );
  renderWithIntl(scoped(), { locale: "en" });
  expect(screen.getByTestId("scoped-warehouse")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Choose demo location" }),
  ).toBeVisible();
});

it("refuses a scan link to a warehouse the member cannot open instead of scanning into the selected one", () => {
  mocks.warehouses = [{ id: "warehouse-a", code: "QA", name: "QA Warehouse" }];
  renderWithIntl(<JobScanScreen requestedWarehouseId="warehouse-gone" />, {
    locale: "en",
  });
  expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Choose demo location" }),
  ).not.toBeInTheDocument();
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  // The declared safe parent Back button remains available on a refused direct link.
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(mocks.replace).toHaveBeenCalledWith("/finished-goods");
});

it.each([
  ["blank or repeated", ""],
  ["malformed", "wh/../a"],
])(
  "refuses a %s scan link instead of reading it as no warehouse",
  (_label, requested) => {
    mocks.warehouses = [
      { id: "warehouse-a", code: "QA", name: "QA Warehouse" },
    ];
    renderWithIntl(<JobScanScreen requestedWarehouseId={requested} />, {
      locale: "en",
    });
    expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Choose demo location" }),
    ).not.toBeInTheDocument();
  },
);

it("opens a scan link to an authorized warehouse beyond the first listed page through the exact lookup", async () => {
  // 100 listed, incomplete: the linked one is past the bound.
  mocks.warehouses = Array.from({ length: 100 }, (_, index) => ({
    id: `wh-${index}`,
    code: `W${index}`,
    name: `Synthetic ${index}`,
  }));
  mocks.workspaceComplete = false;
  mocks.warehouseId = "wh-0";
  const lookups: unknown[] = [];
  mocks.customerQuery.mockImplementation((query, args) => {
    if (
      getFunctionName(query as never) === "workspace/current:readWarehouseScope"
    ) {
      lookups.push(args);
      const { warehouseId } = args as { warehouseId: string };
      return querySuccess({
        warehouse:
          warehouseId === "wh-150"
            ? { id: "wh-150", code: "W150", name: "Synthetic 150" }
            : null,
      });
    }
    return undefined;
  });
  const view = renderWithIntl(<JobScanScreen requestedWarehouseId="wh-150" />, {
    locale: "en",
  });
  expect(lookups).toContainEqual({ warehouseId: "wh-150" });
  expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
    "Working in W150 · Synthetic 150",
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0]).toMatchObject({
    warehouseId: "wh-150",
  });
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  view.unmount();

  // The same lookup refusing (revoked, unknown, other tenant) never falls back.
  renderWithIntl(<JobScanScreen requestedWarehouseId="wh-999" />, {
    locale: "en",
  });
  expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
});

it("retains entered tickets and reuses the same request after a lost save response", async () => {
  // Synthetic rejection checks retry policy; a real disconnect stays pending.
  mocks.save.mockRejectedValueOnce(new Error("SAVE_FAILED"));
  mocks.save.mockRejectedValueOnce(new Error("SAVE_FAILED"));
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[0]![0]).toEqual(mocks.save.mock.calls[1]![0]);
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: /Job No\./ })).toBeEnabled(),
  );
  // Ticket contents (and their payload-keyed IDs) never reach browser storage.
  expect(
    Object.keys(localStorage).filter((key) => key.startsWith("fg-requests:")),
  ).toEqual([]);
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070074" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(3));
  const revised = mocks.save.mock.calls[2]![0];
  expect(revised.requestId).not.toBe(mocks.save.mock.calls[0]![0].requestId);
  expect(revised.items[0].factoryOrder).toBe("FO69070074");

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Keep scanning at DEMO-L01" }),
    ).toBeVisible(),
  );
});

it("links the saved receipt to exactly this batch and the warehouse that saved it", async () => {
  mocks.save.mockResolvedValueOnce(writeSuccess("scanfirst"));
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  const link = await screen.findByRole("link", { name: "View this record" });
  const href = new URL(link.getAttribute("href")!, "https://app.test");
  expect(href.pathname).toMatch(/^(\/en)?\/finished-goods\/scan\/records$/);
  expect(href.searchParams.get("warehouseId")).toBe(
    mocks.save.mock.calls[0]![0].warehouseId,
  );
  // The receipt is the save's own request identity, not a row ID.
  expect(JSON.parse(href.searchParams.get("scans")!)).toEqual({
    receipt: mocks.save.mock.calls[0]![0].requestId,
  });
  expect(
    screen.getByRole("button", { name: "Keep scanning at DEMO-L01" }),
  ).toBeVisible();
});

describe("opt-in resumable draft", () => {
  type Draft = { version: number; [key: string]: unknown } | null;
  let stored: Draft = null;
  const write = vi.fn();
  const discard = vi.fn();
  beforeEach(() => {
    stored = null;
    sessionStorage.clear();
    write.mockReset().mockResolvedValue(writeSuccess("draft-a"));
    discard.mockReset().mockResolvedValue(writeSuccess("warehouse-a"));
    registerTestMutation(fgRefs.writeJobScanDraft, write);
    registerTestMutation(fgRefs.discardJobScanDraft, discard);
    mocks.customerQuery.mockImplementation((query) =>
      getFunctionName(query as never).endsWith(":readJobScanDraft")
        ? querySuccess({ enabled: true, draft: stored })
        : undefined,
    );
  });
  const restorable = () => ({
    version: 3,
    generation: "generation-restored-01",
    location: JSON.stringify({ text: "DEMO-L01" }),
    tickets: [
      {
        key: "draft-ticket",
        source: "AI",
        values: { factoryOrder: "FO-DRAFT", productBarcodeText: "SKU-D" },
        needsPhoto: true,
      },
    ],
  });
  const settle = () => act(async () => vi.advanceTimersByTimeAsync(1500));

  it("restores text-only tickets, reattaches a photo on its own row and clears the exact revision with the save", async () => {
    stored = restorable();
    renderWithIntl(<JobScanScreen />, { locale: "en" });
    expect(
      screen.getByText("Resume 1 unsaved ticket at DEMO-L01?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 photo was not kept\. Attach it again/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(
      await screen.findByText(
        "Photo not kept. Attach it again if this ticket needs one.",
      ),
    ).toBeInTheDocument();
    const photo = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    mocks.resize.mockResolvedValue(photo);
    mocks.upload.mockResolvedValue([
      {
        ufsUrl: "https://files.example/photo.webp",
        serverData: {
          url: "https://files.example/photo.webp",
          assetId: "asset-reattached",
        },
      },
    ]);
    fireEvent.change(screen.getByLabelText("Attach photo to ticket #1"), {
      target: { files: [photo] },
    });
    // The row keeps its fields: attaching never re-reads it.
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    expect(mocks.extract).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const args = mocks.save.mock.calls[0]![0];
    expect(args).toMatchObject({
      items: [
        {
          factoryOrder: "FO-DRAFT",
          productBarcodeText: "SKU-D",
          imageAssetId: "asset-reattached",
        },
      ],
    });
    // The fence names the restored generation and the revision this tab
    // restored (or later wrote).
    expect(args.clearDraftGeneration).toBe("generation-restored-01");
    expect(args.clearDraftVersion).toBeGreaterThanOrEqual(3);
    expect(args.clearDraftTab).toEqual(expect.any(String));
    expect(args).not.toHaveProperty("clearDraft");
    for (const [call] of write.mock.calls)
      expect(JSON.stringify(call)).not.toMatch(/blob:|data:image|asset-|aiRaw/);
  });

  it("keeps autosaving after its own first write echoes back, and queues an edit made while a write is pending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let finish!: (value: unknown) => void;
      write.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const view = start(true);
      addTicket();
      await settle();
      expect(write).toHaveBeenCalledOnce();
      expect(write.mock.calls[0]![0]).toMatchObject({ expectedVersion: 0 });
      // An edit arrives while the first write is still pending.
      fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
        target: { value: "FO-QUEUED" },
      });
      await settle();
      expect(write).toHaveBeenCalledOnce();
      finish(writeSuccess("draft-a"));
      // The reactive echo of this tab's own revision is not an offer.
      stored = { version: 1, tickets: [], location: undefined };
      view.rerender(<JobScanScreen />);
      // Let the first write settle, then the queued edit's debounce elapse.
      await settle();
      await settle();
      await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
      expect(write.mock.calls[1]![0]).toMatchObject({
        expectedVersion: 1,
        tickets: [{ values: { factoryOrder: "FO-QUEUED" } }],
      });
      expect(screen.queryByText(/Resume .* unsaved/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears a first draft write still in flight with the final save, then starts a fresh autosaving group", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let finish!: (value: unknown) => void;
      write.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      start(true);
      addTicket();
      await settle();
      expect(write).toHaveBeenCalledOnce();
      const first = write.mock.calls[0]![0];
      // Save while the first write is unacknowledged (local version 0).
      fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      expect(mocks.save.mock.calls[0]![0]).toMatchObject({
        clearDraftGeneration: first.generation,
        clearDraftVersion: 0,
        clearDraftTab: first.tabId,
      });
      finish(writeSuccess("draft-a"));
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Keep scanning at DEMO-L01",
        }),
      );
      // A conflict in this group does not block the next one.
      write.mockResolvedValueOnce(writeFailure("STALE_REVISION"));
      addTicket();
      await settle();
      expect(
        await screen.findByText(/changed in another tab/),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Keep scanning at DEMO-L01",
        }),
      );
      expect(screen.queryByText(/changed in another tab/)).toBeNull();
      addTicket();
      await settle();
      await waitFor(() => expect(write).toHaveBeenCalledTimes(3));
      const fresh = write.mock.calls[2]![0];
      expect(fresh.expectedVersion).toBe(0);
      expect(fresh.generation).not.toBe(first.generation);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a lost save with the exact pinned command after its first draft write lands", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let finish!: (value: unknown) => void;
      write.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      // The save commits on the server but its response is lost.
      mocks.save.mockRejectedValueOnce(new Error("connection lost"));
      start(true);
      addTicket();
      await settle();
      expect(write).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
      );
      // The first autosave now lands: this tab's draft revision advances.
      finish(writeSuccess("draft-a"));
      await settle();
      fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
      // Same request ID and arguments, so the server replays the commit.
      expect(mocks.save.mock.calls[1]![0]).toEqual(
        mocks.save.mock.calls[0]![0],
      );
      expect(mocks.save.mock.calls[0]![0]).toMatchObject({
        clearDraftVersion: 0,
        clearDraftGeneration: write.mock.calls[0]![0].generation,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a stale departure discard settling late never erases a newer departure's marker", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const key = "job-scan-draft-discard:warehouse-a:actor-a";
    try {
      const settlements: ((value: unknown) => void)[] = [];
      discard.mockImplementation(
        () =>
          new Promise((resolve) => {
            settlements.push(resolve);
          }),
      );
      const depart = async () => {
        const leave = vi.fn();
        const view = renderWithIntl(
          <NavigationGuardProvider>
            <JobScanScreen />
          </NavigationGuardProvider>,
          { locale: "en" },
        );
        fireEvent.click(
          screen.getByRole("button", { name: "Choose demo location" }),
        );
        addTicket();
        await settle();
        act(() => guardedNavigate(leave));
        fireEvent.click(
          screen.getByRole("button", { name: "Discard changes" }),
        );
        await waitFor(() => expect(leave).toHaveBeenCalled());
        const marker = JSON.parse(sessionStorage.getItem(key)!).marker;
        view.unmount();
        return marker as string;
      };
      const first = await depart();
      // Rapid revisit and a second departure before the first one settles.
      const second = await depart();
      expect(second).not.toBe(first);
      await act(async () => settlements[0]!(writeSuccess("warehouse-a")));
      expect(JSON.parse(sessionStorage.getItem(key)!).marker).toBe(second);
      await act(async () => settlements.at(-1)!(writeSuccess("warehouse-a")));
      expect(sessionStorage.getItem(key)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("guarded departure discards a first draft write still in flight by its generation and tab", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      write.mockImplementationOnce(() => new Promise(() => undefined));
      const leave = vi.fn();
      renderWithIntl(
        <NavigationGuardProvider>
          <JobScanScreen />
        </NavigationGuardProvider>,
        { locale: "en" },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Choose demo location" }),
      );
      addTicket();
      await settle();
      expect(write).toHaveBeenCalledOnce();
      const { generation, tabId } = write.mock.calls[0]![0];
      act(() => guardedNavigate(leave));
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(leave).toHaveBeenCalled());
      expect(discard).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        generation,
        expectedVersion: 0,
        tabId,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("persists a fenced discard on the guard's Discard and leave, and retries an unfinished one on return", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const leave = vi.fn();
      const view = renderWithIntl(
        <NavigationGuardProvider>
          <JobScanScreen />
        </NavigationGuardProvider>,
        { locale: "en" },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Choose demo location" }),
      );
      addTicket();
      await settle();
      await waitFor(() => expect(write).toHaveBeenCalledOnce());
      // The discard request is lost on the way out.
      discard.mockRejectedValueOnce(new Error("offline"));
      act(() => guardedNavigate(leave));
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(leave).toHaveBeenCalled());
      const { generation, tabId } = write.mock.calls[0]![0];
      expect(generation).toEqual(expect.any(String));
      expect(discard).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        generation,
        expectedVersion: 1,
        tabId,
      });
      view.unmount();
      expect(
        JSON.parse(
          sessionStorage.getItem("job-scan-draft-discard:warehouse-a:actor-a")!,
        ),
      ).toEqual({ generation, version: 1, tabId, marker: expect.any(String) });
      // Returning: the server still holds that revision. It is not offered
      // as current work; the fenced discard is retried first.
      stored = { ...restorable(), version: 1, generation };
      discard.mockRejectedValueOnce(new Error("still offline"));
      renderWithIntl(<JobScanScreen />, { locale: "en" });
      await waitFor(() => expect(discard).toHaveBeenCalledTimes(2));
      expect(discard.mock.calls[1]![0]).toEqual({
        warehouseId: "warehouse-a",
        generation,
        expectedVersion: 1,
        tabId,
      });
      // The retry failed too: an actionable offer explains it.
      expect(
        await screen.findByText(
          /An earlier discard of this group did not finish/,
        ),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(discard).toHaveBeenCalledTimes(3));
      expect(Object.values({ ...sessionStorage }).join("")).not.toMatch(
        /FO|SKU|DEMO/,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

it("gives an intentional identical batch its own request after a save succeeds", async () => {
  // Even if storage cleanup fails, a finished batch's ID must not be reused.
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("Removal blocked");
  });
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Keep scanning at DEMO-L01" }),
  );
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  const [first, second] = mocks.save.mock.calls.map(([args]) => args);
  // Same physical values, separate units: the server must insert both.
  expect({ ...second, requestId: first.requestId }).toEqual(first);
  expect(second.requestId).not.toBe(first.requestId);
});

it("blocks repeated identities until reviewed and invalidates review after an edit", () => {
  start();
  addTicket();
  addTicket(1);
  expect(screen.getByRole("button", { name: /Save 2/ })).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I checked these repeated tickets/ }),
  );
  expect(screen.getByRole("button", { name: /Save 2/ })).toBeEnabled();
  fireEvent.change(screen.getAllByRole("textbox", { name: /Job No\./ })[1]!, {
    target: { value: " FO69070073 " },
  });
  expect(screen.getByRole("button", { name: /Save 2/ })).toBeDisabled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("recovers a failed photo into an editable ticket instead of leaving it reading", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit demo photo" }));
  await waitFor(() =>
    expect(screen.getByText(/The photo could not be read/)).toBeVisible(),
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toBeEnabled();
  expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
});

it("locks editing and prevents a second write while a save is pending", async () => {
  let resolve!: (result: ReturnType<typeof writeSuccess>) => void;
  mocks.save.mockImplementation(
    () =>
      new Promise((result) => {
        resolve = result;
      }),
  );
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  expect(screen.getByText("QA barcode scanner active")).toBeVisible();
  const lateDecode = mocks.decode!;
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  expect(
    screen.queryByText("QA barcode scanner active"),
  ).not.toBeInTheDocument();
  act(() => lateDecode("DEMO-SECOND-BOX"));
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ }),
  ).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "DEMO-BOX",
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add manually" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Saving/ }));
  expect(mocks.save).toHaveBeenCalledTimes(1);
  resolve(writeSuccess("scan-a"));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Keep scanning at DEMO-L01" }),
    ).toBeVisible(),
  );
});

it("scans into the selected ticket field without choosing a different incomplete ticket", () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Scan Job No." })[0]!);
  expect(screen.getByRole("dialog")).toHaveTextContent("Ticket #1");
  act(() => mocks.decode!("DEMO-BOX"));
  expect(screen.getByRole("alert")).toHaveTextContent("different field");
  expect(screen.getByRole("dialog")).toBeVisible();
  act(() => mocks.decode!(" FO69070073 "));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const jobs = screen.getAllByRole("textbox", { name: /Job No\./ });
  expect(jobs[0]).toHaveValue("FO69070073");
  expect(jobs[1]).toHaveValue("");
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[0],
  ).toHaveValue("");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("requires replacement confirmation, keeps the original on cancel, and applies once", () => {
  start();
  addTicket();
  addTicket(1);
  fireEvent.click(
    screen.getAllByRole("button", { name: "Scan Product barcode" })[1]!,
  );
  const decode = mocks.decode!;
  act(() => {
    decode("NEW-BOX");
    decode("WRONG-SECOND-FRAME");
  });
  expect(screen.getByRole("dialog")).toHaveTextContent("DEMO-BOX");
  expect(screen.getByRole("dialog")).toHaveTextContent("NEW-BOX");
  expect(screen.queryByText("WRONG-SECOND-FRAME")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[1],
  ).toHaveValue("DEMO-BOX");
  fireEvent.click(
    screen.getAllByRole("button", { name: "Scan Product barcode" })[1]!,
  );
  act(() => mocks.decode!("NEW-BOX"));
  fireEvent.click(screen.getByRole("button", { name: "Replace value" }));
  const products = screen.getAllByRole("textbox", { name: /Product barcode/ });
  expect(products[0]).toHaveValue("DEMO-BOX");
  expect(products[1]).toHaveValue("NEW-BOX");
  act(() => decode("LATE-CODE"));
  expect(products[1]).toHaveValue("NEW-BOX");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("ignores a closed global scanner while a field scanner is open", () => {
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  const oldGlobalDecode = mocks.decode!;
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  fireEvent.click(screen.getByRole("button", { name: "Scan Product barcode" }));
  act(() => oldGlobalDecode("LATE-GLOBAL-BOX"));
  expect(screen.getByRole("dialog")).not.toHaveTextContent("LATE-GLOBAL-BOX");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ }),
  ).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "DEMO-BOX",
  );
});

it("ignores a field result after its ticket is removed", () => {
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan Job No." }));
  const late = mocks.decode!;
  fireEvent.click(
    screen.getByRole("button", { name: "Remove #1", hidden: true }),
  );
  act(() => late("FO69079999"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: /Job No\./ }),
  ).not.toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("matches code length limits and rejects storage QR payloads without changing drafts", () => {
  start();
  addTicket();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveAttribute(
    "maxlength",
    "100",
  );
  expect(
    screen.getByRole("textbox", { name: /Product barcode/ }),
  ).toHaveAttribute("maxlength", "200");
  fireEvent.click(screen.getByRole("button", { name: "Scan Product barcode" }));
  act(() => mocks.decode!("ISAS:LOCATION:1:zone-a"));
  expect(screen.getByRole("alert")).toHaveTextContent("cannot be used here");
  act(() => mocks.decode!("A".repeat(201)));
  expect(screen.getByRole("alert")).toHaveTextContent("too long");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "DEMO-BOX",
  );
});

it("applying a field replacement consumes the camera before the next native Back", async () => {
  window.history.replaceState(
    { __NA: true },
    "",
    "/th/finished-goods/scan?source=field#tickets",
  );
  start();
  addTicket();
  const trigger = screen.getByRole("button", { name: "Scan Product barcode" });
  const user = userEvent.setup();
  await user.click(trigger);
  await waitFor(() => expect(window.location.search).toContain("overlay"));
  act(() => mocks.decode!("NEW-BOX"));
  await user.click(screen.getByRole("button", { name: "Replace value" }));
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "NEW-BOX",
  );
  expect(trigger).toHaveFocus();

  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose demo location" });
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/th/finished-goods/scan?source=field#tickets");
});

it("native Forward restores only a still-valid ticket field camera", async () => {
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan Product barcode" }));
  await waitFor(() => expect(window.location.search).toContain("overlay"));

  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  act(() => window.history.forward());
  expect(
    await screen.findByRole("dialog", { name: "Scan Product barcode" }),
  ).toBeVisible();

  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "EDITED-BOX" },
  });
  const traversals = vi.fn();
  window.addEventListener("popstate", traversals);
  try {
    act(() => window.history.forward());
    await waitFor(() => expect(traversals).toHaveBeenCalledTimes(2));
  } finally {
    window.removeEventListener("popstate", traversals);
  }
  expect(window.location.search).not.toContain("overlay");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "EDITED-BOX",
  );
});

it("keeps focus on the scan action after Escape and exposes accessible field and dialog names", async () => {
  const user = userEvent.setup();
  start();
  addTicket();
  const button = screen.getByRole("button", { name: "Scan Job No." });
  const input = screen.getByRole("textbox", { name: /Job No\./ });
  input.focus();
  // Safari can dispatch a button click without focusing the button.
  fireEvent.click(button);
  expect(screen.getByRole("dialog", { name: "Scan Job No." })).toBeVisible();
  expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(button).toHaveFocus());
});

it("applies an image JOB/product pair together and saves the decoded identities", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  act(() => mocks.imageCodes!(["FO12345678", "DEMO-PRODUCT"]));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByText("FO12345678")).toBeVisible();
  expect(screen.getByText("DEMO-PRODUCT")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Edit ticket #1" }));
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO12345678",
  );
  expect(mocks.resize).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items).toEqual([
    {
      factoryOrder: "FO12345678",
      productBarcodeText: "DEMO-PRODUCT",
      source: "BARCODE",
      storageFormat: "PALLET",
    },
  ]);
});
it("requires duplicate review before saving repeated photographed physical units, naming them with a jump to the review", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  act(() => mocks.imageCodes!(["FO12345678", "DEMO-PRODUCT"]));
  act(() => mocks.imageCodes!(["FO12345678", "DEMO-PRODUCT"]));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(2);
  const save = screen.getByRole("button", { name: /Save 2/ });
  expect(save).toBeDisabled();
  expect(mocks.save).not.toHaveBeenCalled();
  const review = screen.getByRole("region", {
    name: "Review duplicate tickets",
  });
  expect(
    within(review).getByRole("heading", { name: "FO12345678 · DEMO-PRODUCT" }),
  ).toBeVisible();
  fireEvent.click(
    within(review).getByRole("button", { name: "Go to ticket #2" }),
  );
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[1]).toHaveFocus();
  fireEvent.click(within(review).getByRole("checkbox", { name: /Keep both/ }));
  expect(save).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Duplicates (2)" }),
  ).not.toBeInTheDocument();
  fireEvent.click(save);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items).toHaveLength(2);
});
it("rejects late image results after closing the camera and editing a ticket", () => {
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  const late = mocks.imageCodes!;
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "EDITED-PRODUCT" },
  });
  expect(
    screen.queryByText("QA barcode scanner active"),
  ).not.toBeInTheDocument();
  act(() => late(["FO87654321", "LATE-PRODUCT"]));
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ }),
  ).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "EDITED-PRODUCT",
  );
});

it("shows the selected location with its real status and offers save only once a ticket exists", () => {
  start();
  expect(screen.getByRole("heading", { name: "Scan pallet" })).toBeVisible();
  const strip = screen.getByRole("group", { name: "Location" });
  expect(strip).toHaveTextContent("DEMO-L01");
  expect(strip).toHaveTextContent("Needs location");
  expect(
    screen.queryByRole("button", { name: /Save/ }),
  ).not.toBeInTheDocument();
  addTicket();
  expect(screen.getByRole("button", { name: "Save 1 ticket" })).toBeEnabled();
});

it.each([
  ["Choose location named by its code", "F1-L1-2", "Building A · Floor 1"],
  ["Choose named location", "F1-L1-3", "North dock"],
])(
  "the location strip after %s names the code once and keeps distinct details",
  (choice, code, details) => {
    renderWithIntl(<JobScanScreen />, { locale: "en" });
    fireEvent.click(screen.getByRole("button", { name: choice }));
    const strip = screen.getByRole("group", { name: "Location" });
    expect(within(strip).getAllByText(code, { exact: false })).toHaveLength(1);
    if (details === "North dock")
      fireEvent.click(within(strip).getByText("Location details"));
    expect(within(strip).getByText(details)).toBeVisible();
  },
);

it("the fullscreen barcode camera Close consumes its entry before the next Back", async () => {
  start();
  await waitFor(() => expect(window.location.search).toContain("jobScanStep"));
  const scan = screen.getByRole("button", { name: "Scan code" });
  fireEvent.click(scan);
  expect(screen.getByRole("dialog", { name: "Scan code" })).toBeVisible();
  expect(screen.getByText("QA barcode scanner active")).toBeVisible();
  await waitFor(() => expect(window.location.search).toContain("overlay"));
  expect(
    screen.queryByRole("button", { name: "Stop camera" }),
  ).not.toBeInTheDocument();
  const late = mocks.decode!;
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(scan).toHaveFocus());
  expect(scan).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByText("QA barcode scanner active")).toBeNull();
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  act(() => late("FO99999999"));
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose demo location" }),
    ).toBeVisible(),
  );
});

it("the fullscreen photo camera Close retains photos and rejects late capture before the next Back", async () => {
  mocks.realPhotos = true;
  const stop = vi.fn();
  let encoded!: (blob: Blob | null) => void;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }),
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    640,
  );
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    480,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback) => {
      encoded = callback;
    },
  );
  window.history.replaceState(
    { __NA: true },
    "",
    "/en/finished-goods/scan?source=photos#tickets",
  );
  start();
  await waitFor(() => expect(window.location.search).toContain("jobScanStep"));
  const photo = screen.getByRole("button", { name: "Photo AI" });
  fireEvent.click(photo);
  const shutter = screen.getByRole("button", { name: "Take photo" });
  await waitFor(() => expect(shutter).toBeEnabled());
  expect(
    screen.queryByRole("button", { name: "Close Photo AI" }),
  ).not.toBeInTheDocument();
  const file = new File(["retained"], "retained.jpg", { type: "image/jpeg" });
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    { target: { files: [file] } },
  );
  fireEvent.click(shutter);
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(photo).toHaveFocus());
  expect(photo).toHaveAttribute("aria-pressed", "false");
  expect(stop).toHaveBeenCalledOnce();
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  act(() => encoded(new Blob(["late"], { type: "image/jpeg" })));
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect(mocks.resize).not.toHaveBeenCalled();
  fireEvent.click(photo);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Take photo" })).toBeEnabled(),
  );
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose demo location" });
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/en/finished-goods/scan?source=photos#tickets");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("switches acquisition modes in one fullscreen dialog and returns to Manual through Done", () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByRole("dialog", { name: "Photo AI" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Scan code" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Add manually" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(1);
});

it("keeps drafts when the location changes and saves them at the new location", async () => {
  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Where are we?" }),
    ).toBeVisible(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Choose mapped location" }),
  );
  const strip = screen.getByRole("group", { name: "Location" });
  expect(strip).toHaveTextContent("F1-L1-1");
  expect(strip).toHaveTextContent("Building A · Floor 1");
  expect(strip).toHaveTextContent("Location set");
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0]).toMatchObject({
    locationText: "F1-L1-1",
    location: { locationId: "location-f1" },
  });
});

it("preserves the photo collection when adding a manual ticket", async () => {
  mocks.realPhotos = true;
  start();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: {
        files: [new File(["retained"], "retained.jpg", { type: "image/jpeg" })],
      },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it("opts only its location step into the job-scan scanner presentation", () => {
  mocks.pickerPresentation.length = 0;
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  expect(screen.getByRole("heading", { name: "Where are we?" })).toBeVisible();
  expect(mocks.pickerPresentation.at(-1)).toBe("jobScan");
});

const storedPhotoUrl = "https://example.ufs.sh/f/job-ticket.jpg";
function successfulExtraction() {
  return querySuccess({
    ok: true,
    fields: { factoryOrder: "FO69070073", productBarcodeText: "DEMO-BOX" },
    raw: "{}",
    mock: false,
  });
}
function submitPhoto() {
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit demo photo" }));
}

it("leaves barcode and AI customer values untouched by scan context", async () => {
  allowCustomer();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?customer=customer-a",
  );
  mocks.resize.mockResolvedValue(
    new File(["ticket"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockResolvedValue(
    querySuccess({
      ok: true,
      fields: {
        factoryOrder: "FO69070073",
        productBarcodeText: "DEMO-BOX",
        customer: "Printed name",
      },
      raw: "{}",
      mock: false,
    }),
  );
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  act(() => mocks.decode?.("FO69070074"));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  submitPhoto();
  await screen.findByText(/name on the ticket differs/);
  for (const button of screen.queryAllByRole("button", {
    name: /^Edit ticket/,
  }))
    fireEvent.click(button);
  for (const button of screen.getAllByRole("button", { name: /More details/ }))
    fireEvent.click(button);
  const [barcodeCustomer, extractedCustomer] = screen.getAllByRole("textbox", {
    name: "Customer",
  });
  expect(barcodeCustomer).toHaveValue("");
  expect(extractedCustomer).toHaveValue("Printed name");
});

it("uploads one resized image, extracts independently, and saves its owned asset ID", async () => {
  const resized = new File(["resized"], "resized.jpg", { type: "image/jpeg" });
  mocks.resize.mockResolvedValue(resized);
  mocks.upload.mockResolvedValue([
    {
      ufsUrl: storedPhotoUrl,
      serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
    },
  ]);
  mocks.extract.mockResolvedValue(successfulExtraction());
  const { container } = start();
  submitPhoto();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith([resized], {
    warehouseId: "warehouse-a",
  });
  expect(mocks.toDataUrl).toHaveBeenCalledExactlyOnceWith(resized);
  expect(mocks.extract).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "warehouse-a",
    imageUrl: "data:image/jpeg;base64,AA",
  });
  fireEvent.click(screen.getByRole("button", { name: "Edit ticket #1" }));
  expect(container.querySelector("img")).toHaveAttribute("src", storedPhotoUrl);
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items).toEqual([
    expect.objectContaining({
      source: "AI",
      imageAssetId: "asset-owned",
      factoryOrder: "FO69070073",
      productBarcodeText: "DEMO-BOX",
    }),
  ]);
  await screen.findByRole("button", { name: "Keep scanning at DEMO-L01" });
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
});

it("starts AI before WebP compression finishes and uploads WebP without waiting for the AI response", async () => {
  const jpeg = new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" });
  const webp = new File(["webp"], "ticket.webp", { type: "image/webp" });
  mocks.resize.mockResolvedValue(jpeg);
  let compressed!: (image: File) => void;
  mocks.prepareUpload.mockImplementation(
    () => new Promise<File>((resolve) => (compressed = resolve)),
  );
  let extracted!: (result: ReturnType<typeof successfulExtraction>) => void;
  mocks.extract.mockImplementation(
    () => new Promise((resolve) => (extracted = resolve)),
  );
  mocks.upload.mockResolvedValue([
    {
      ufsUrl: storedPhotoUrl,
      serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
    },
  ]);
  start();
  submitPhoto();
  await waitFor(() => expect(mocks.extract).toHaveBeenCalledOnce());
  expect(mocks.toDataUrl).toHaveBeenCalledExactlyOnceWith(jpeg);
  expect(mocks.upload).not.toHaveBeenCalled();
  await act(async () => compressed(webp));
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith([webp], {
    warehouseId: "warehouse-a",
  });
  expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
  await act(async () => extracted(successfulExtraction()));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
});

it.each(["remove", "unmount"])(
  "does not dispatch AI or upload after %s during JPEG preparation",
  async (action) => {
    let prepared!: (image: File) => void;
    mocks.resize.mockImplementation(
      () => new Promise<File>((resolve) => (prepared = resolve)),
    );
    const { unmount } = start();
    submitPhoto();
    if (action === "remove")
      fireEvent.click(screen.getByRole("button", { name: "Remove #1" }));
    else unmount();
    await act(async () =>
      prepared(new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" })),
    );
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
  },
);

it("does not upload a discarded ticket when WebP finishes late", async () => {
  mocks.resize.mockResolvedValue(
    new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" }),
  );
  let compressed!: (image: File) => void;
  mocks.prepareUpload.mockImplementation(
    () => new Promise<File>((resolve) => (compressed = resolve)),
  );
  start();
  submitPhoto();
  await waitFor(() => expect(mocks.extract).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Remove #1" }));
  await act(async () =>
    compressed(new File(["webp"], "ticket.webp", { type: "image/webp" })),
  );
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("textbox", { name: /Job No\./ }),
  ).not.toBeInTheDocument();
});

it.each(["oversized", "unreadable"])(
  "still uploads a photo when its AI data URL is %s",
  async (problem) => {
    mocks.resize.mockResolvedValue(
      new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" }),
    );
    if (problem === "oversized")
      mocks.toDataUrl.mockResolvedValue("x".repeat(4_000_001));
    else mocks.toDataUrl.mockRejectedValue(new Error("Reader failed"));
    mocks.upload.mockResolvedValue([
      {
        ufsUrl: storedPhotoUrl,
        serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
      },
    ]);
    start();
    submitPhoto();
    await screen.findByText(
      "AI could not read this photo. Fill in the fields by hand.",
    );
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.upload).toHaveBeenCalledOnce();
  },
);

it("keeps AI fields when the upload file exceeds UploadThing's size limit", async () => {
  mocks.resize.mockResolvedValue(
    new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.prepareUpload.mockResolvedValue(
    new File([new Uint8Array(16 * 1024 * 1024 + 1)], "ticket.jpg", {
      type: "image/jpeg",
    }),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());
  start();
  submitPhoto();
  await screen.findByText(
    "Photo not stored (upload failed). Check the fields.",
  );
  expect(mocks.extract).toHaveBeenCalledOnce();
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
});

it.each(["rejected", "missing"])(
  "keeps AI-filled fields editable after a %s upload result",
  async (outcome) => {
    mocks.resize.mockResolvedValue(
      new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
    );
    mocks.extract.mockResolvedValue(successfulExtraction());
    if (outcome === "rejected")
      mocks.upload.mockRejectedValue(new Error("upload failed"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = start();
    submitPhoto();
    await screen.findByText(
      "Photo not stored (upload failed). Check the fields.",
    );
    const job = screen.getByRole("textbox", { name: /Job No\./ });
    expect(job).toBeEnabled();
    expect(job).toHaveValue("FO69070073");
    expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
    fireEvent.change(job, { target: { value: "FO69070074" } });
    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
      factoryOrder: "FO69070074",
      productBarcodeText: "DEMO-BOX",
    });
    expect(mocks.save.mock.calls[0]![0].items[0]).not.toHaveProperty(
      "imageUrl",
    );
  },
);

it("retains a successful upload when extraction fails and allows manual completion", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
  );
  mocks.upload.mockResolvedValue([
    {
      ufsUrl: storedPhotoUrl,
      serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
    },
  ]);
  mocks.extract.mockRejectedValue(new Error("AI unavailable"));
  const { container } = start();
  submitPhoto();
  await screen.findByText(
    "AI could not read this photo. Fill in the fields by hand.",
  );
  expect(container.querySelector("img")).toHaveAttribute("src", storedPhotoUrl);
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070073" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "DEMO-BOX" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
    imageAssetId: "asset-owned",
    factoryOrder: "FO69070073",
  });
});

it("offers Retry reading and Retry attachment separately, keeping typed values and blocking save while a retry runs", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
  );
  mocks.upload.mockRejectedValueOnce(new Error("upload failed"));
  mocks.extract.mockRejectedValueOnce(new Error("AI unavailable"));
  start();
  submitPhoto();
  const retryReading = await screen.findByRole("button", {
    name: "Retry reading",
  });
  expect(
    screen.getByText("Photo not stored (upload failed). Check the fields."),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "TYPED-1" },
  });
  // The re-read is still pending: saving waits for it.
  let finishReading!: (value: unknown) => void;
  mocks.extract.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishReading = resolve;
      }),
  );
  fireEvent.click(retryReading);
  expect(
    await screen.findByText("Reading the photo again…"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
  finishReading(
    querySuccess({
      ok: true,
      mock: false,
      fields: { factoryOrder: "FROM-AI", productBarcodeText: "AI-SKU" },
      raw: "{}",
      aiUsageOperationId: "usage-retry",
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: /Product barcode/ }),
    ).toHaveValue("AI-SKU"),
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "TYPED-1",
  );
  expect(screen.queryByRole("button", { name: "Retry reading" })).toBeNull();
  mocks.upload.mockResolvedValueOnce([
    {
      ufsUrl: storedPhotoUrl,
      serverData: { url: storedPhotoUrl, assetId: "asset-retried" },
    },
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Retry attachment" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Retry attachment" }),
    ).toBeNull(),
  );
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
    factoryOrder: "TYPED-1",
    productBarcodeText: "AI-SKU",
    imageAssetId: "asset-retried",
    aiUsageOperationId: "usage-retry",
  });
});

it.each(["remove", "unmount"])(
  "releases the ticket preview on %s while upload is still pending",
  async (action) => {
    mocks.resize.mockResolvedValue(
      new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
    );
    let resolveUpload!: (
      files: { ufsUrl: string; serverData: { url: string; assetId: string } }[],
    ) => void;
    mocks.upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    );
    mocks.extract.mockResolvedValue(successfulExtraction());
    const { unmount } = start();
    submitPhoto();
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    if (action === "remove")
      fireEvent.click(screen.getByRole("button", { name: "Remove #1" }));
    else unmount();
    await act(async () =>
      resolveUpload([
        {
          ufsUrl: storedPhotoUrl,
          serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
        },
      ]),
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
    expect(
      screen.queryByRole("textbox", { name: /Job No\./ }),
    ).not.toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it.each(["warehouse", "actor"] as const)(
  "disposes photo acquisition on a %s scope switch without applying late uploads to the new draft",
  async (scope) => {
    mocks.resize.mockResolvedValue(
      new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
    );
    mocks.extract.mockResolvedValue(successfulExtraction());
    let finishOld!: (
      result: { serverData: { url: string; assetId: string } }[],
    ) => void;
    mocks.upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    vi.mocked(URL.createObjectURL)
      .mockReturnValueOnce("blob:old")
      .mockReturnValueOnce("blob:new");
    const view = start(true);
    submitPhoto();
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    if (scope === "warehouse") mocks.warehouseId = "warehouse-b";
    else mocks.actorId = "actor-b";
    view.rerender(<JobScanScreen />);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:old");
    fireEvent.click(
      screen.getByRole("button", { name: "Choose demo location" }),
    );
    expect(
      screen.queryByRole("textbox", { name: /Job No\./ }),
    ).not.toBeInTheDocument();
    mocks.upload.mockResolvedValue([
      { serverData: { url: storedPhotoUrl, assetId: "new-asset" } },
    ]);
    submitPhoto();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
    );
    await act(async () =>
      finishOld([
        { serverData: { url: storedPhotoUrl, assetId: "old-asset" } },
      ]),
    );
    expect(
      screen.getAllByRole("button", { name: /^Edit ticket/ }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({
      warehouseId: mocks.warehouseId,
      items: [expect.objectContaining({ imageAssetId: "new-asset" })],
    });
    view.unmount();
    expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([
      ["blob:old"],
      ["blob:new"],
    ]);
  },
);

it("acquires photos after StrictMode lifetime replay and releases each preview once", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());
  mocks.upload.mockResolvedValue([
    { serverData: { url: storedPhotoUrl, assetId: "asset-owned" } },
  ]);
  const view = renderWithIntl(
    <StrictMode>
      <JobScanScreen />
    </StrictMode>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  submitPhoto();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
  expect(mocks.upload).toHaveBeenCalledOnce();
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
});

it("returns to the location question when page Back follows a location choice", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose demo location" }),
    ).toBeVisible(),
  );
  expect(new URLSearchParams(window.location.search).has("jobScanStep")).toBe(
    false,
  );
});
it("browser Back restores the question with the locale, search and hash intact", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods/scan?source=keep#question",
  );
  start();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose demo location" }),
    ).toBeVisible(),
  );
  expect(window.location.pathname).toBe("/th/finished-goods/scan");
  expect(window.location.search).toBe("?source=keep");
  expect(window.location.hash).toBe("#question");
});
it("explicit Change consumes the ticket step and the next Back uses the safe parent", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose demo location" }),
    ).toBeVisible(),
  );
  mocks.replace.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(mocks.replace).toHaveBeenCalledWith("/finished-goods");
});
it("Forward restores the retained ticket draft after returning to the location question", async () => {
  start();
  addTicket();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose demo location" }),
    ).toBeVisible(),
  );
  act(() => window.history.forward());
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: /Job No/ })).toHaveValue(
      "FO69070073",
    ),
  );
});
it("Forward restores unsent Photo AI photos after Back returns to the location question", async () => {
  mocks.realPhotos = true;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi
        .fn()
        .mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  start();
  await waitFor(() => expect(window.location.search).toContain("jobScanStep"));
  const photo = screen.getByRole("button", { name: "Photo AI" });
  fireEvent.click(photo);
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: {
        files: [new File(["kept"], "kept.jpg", { type: "image/jpeg" })],
      },
    },
  );
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose demo location" });
  act(() => window.history.forward());
  fireEvent.click(await screen.findByRole("button", { name: "Photo AI" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("a refresh or deep link without local data falls back to the location question", () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?jobScanStep=1&source=keep#question",
  );
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  expect(
    screen.getByRole("button", { name: "Choose demo location" }),
  ).toBeVisible();
  expect(window.location.search).toBe("?source=keep");
  expect(window.location.hash).toBe("#question");
});

it.each([
  ["group", "Scan code"],
  ["field", "Scan Job No."],
])(
  "native Back closes the %s scanner and ignores late acquisition callbacks",
  async (_kind, action) => {
    window.history.replaceState(
      { __NA: true },
      "",
      "/th/finished-goods/scan?source=kept#tickets",
    );
    start();
    addTicket();
    fireEvent.click(screen.getByRole("button", { name: action }));
    const late = mocks.decode!;
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByText("QA barcode scanner active")).toBeNull(),
    );
    act(() => late("FO99999999"));
    expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
      "FO69070073",
    );
    expect(
      screen.getByRole("textbox", { name: /Product barcode/ }),
    ).toHaveValue("DEMO-BOX");
    expect(window.location.pathname).toBe("/th/finished-goods/scan");
    expect(window.location.search).toContain("source=kept");
    expect(window.location.hash).toBe("#tickets");
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it.each([
  ["partName", "Part name", "x".repeat(501), "x".repeat(500), 500],
  ["customer", "Customer", "x".repeat(501), "x".repeat(500), 500],
  ["deliveryDate", "Delivery date", "x".repeat(101), "x".repeat(100), 100],
  ["manufacturingDate", "MFG date", "x".repeat(101), "x".repeat(100), 100],
  ["quantity", "Quantity", 1_000_000_001, "1000000000", undefined],
  [
    "factoryQuantity",
    "Qty/pallet (leaving factory)",
    1_000_000_001,
    "1000000000",
    undefined,
  ],
  [
    "customerQuantity",
    "Qty/pallet (at customer)",
    1_000_000_001,
    "1000000000",
    undefined,
  ],
] as const)(
  "names and blocks an out-of-range AI %s until corrected",
  async (field, label, invalid, corrected, maxLength) => {
    mocks.resize.mockResolvedValue(
      new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
    );
    mocks.upload.mockResolvedValue([
      {
        ufsUrl: storedPhotoUrl,
        serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
      },
    ]);
    mocks.extract.mockResolvedValue(
      querySuccess({
        ok: true,
        fields: {
          factoryOrder: "FO69070073",
          productBarcodeText: "DEMO-BOX",
          [field]: invalid,
        },
        raw: "{}",
        mock: false,
      }),
    );
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    start();
    submitPhoto();
    await screen.findByText("Fix 1 ticket");
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(label);
    fireEvent.click(
      screen.getByRole("button", { name: /^(Quantity|Other fields) \(1\)$/ }),
    );
    const input = screen.getByRole("textbox", { name: label });
    expect(input).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({
      behavior: "instant",
      block: "start",
    });
    expect(input).toHaveAttribute("aria-invalid", "true");
    if (maxLength !== undefined)
      expect(input).toHaveAttribute("maxlength", String(maxLength));
    // Clearing an optional error is a normal intermediate edit before
    // typing the replacement. It must not collapse or discard focus.
    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveFocus();
    expect(screen.getByRole("textbox", { name: label })).toBe(input);
    fireEvent.change(input, { target: { value: corrected } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]![0].items[0][field]).toBe(
      maxLength === undefined ? Number(corrected) : corrected,
    );
  },
);

it("shows translated quota refusal while retaining the independently uploaded photo for manual save", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "photo.webp", { type: "image/webp" }),
  );
  mocks.upload.mockResolvedValue([
    { serverData: { url: storedPhotoUrl, assetId: "asset-owned" } },
  ]);
  mocks.extract.mockResolvedValue(
    querySuccess({
      ok: false,
      error: { code: "RATE_LIMITED" },
      retryAfterMs: 1000,
    }),
  );
  const { container } = start();
  submitPhoto();
  await screen.findByText(
    "Too many AI photo requests. Wait up to 10 minutes, then try again. You can enter the details manually.",
  );
  expect(container.querySelector("img")).toHaveAttribute("src", storedPhotoUrl);
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070073" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "DEMO-BOX" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
    imageAssetId: "asset-owned",
  });
  expect(mocks.save.mock.calls[0]![0].items[0]).not.toHaveProperty("imageUrl");
});

it("only offers a recently verified location for the current warehouse and requires an explicit Use", async () => {
  const view = renderWithIntl(<JobScanScreen />, { locale: "en" });
  fireEvent.click(
    screen.getByRole("button", { name: "Choose mapped location" }),
  );
  expect(screen.getByRole("heading", { name: "Scan pallet" })).toBeVisible();
  view.unmount();
  window.history.replaceState({ __NA: true }, "", "/en/finished-goods/scan");
  const verified = {
    locationId: "location-f1",
    code: "F1-L1-1",
    buildingName: "Current building",
  };
  let result: unknown;
  mocks.customerQuery.mockImplementation((query) =>
    query === fgRefs.resolveJobScanLocation ? result : undefined,
  );
  const revisit = renderWithIntl(<JobScanScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.queryByRole("button", { name: "Use location" })).toBeNull();
  result = querySuccess({ ok: true, location: verified });
  revisit.rerender(<JobScanScreen />);
  expect(screen.getByText(/Current building/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Where are we?" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  expect(mocks.customerQuery).toHaveBeenCalledWith(
    fgRefs.resolveJobScanLocation,
    {
      warehouseId: "warehouse-a",
      code: "ISAS:LOCATION:1:location-f1",
    },
  );

  mocks.warehouseId = "warehouse-b";
  revisit.rerender(<JobScanScreen />);
  expect(screen.queryByRole("button", { name: "Use location" })).toBeNull();
  mocks.warehouseId = "warehouse-a";
  result = querySuccess({ ok: false, error: { code: "LOCATION_UNAVAILABLE" } });
  revisit.rerender(<JobScanScreen />);
  expect(screen.queryByRole("button", { name: "Use location" })).toBeNull();

  result = querySuccess({ ok: true, location: verified });
  revisit.rerender(<JobScanScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Use location" }));
  expect(screen.getByRole("heading", { name: "Scan pallet" })).toBeVisible();
  expect(screen.getByRole("group", { name: "Location" })).toHaveTextContent(
    "Current building",
  );
});

it("keeps the source photo beside the fields and updates only the edited field provenance", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());
  mocks.upload.mockResolvedValue([
    {
      serverData: { url: storedPhotoUrl, assetId: "asset-owned" },
    },
  ]);
  start();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit demo photo" }));
  const edit = await screen.findByRole("button", { name: "Edit ticket #1" });
  expect(screen.queryByRole("button", { name: "Open photo" })).toBeNull();
  fireEvent.click(edit);
  const job = screen.getByRole("textbox", { name: /Job No\./ });
  const product = screen.getByRole("textbox", { name: /Product barcode/ });
  expect(job).toHaveAccessibleDescription("Extracted from photo");
  expect(product).toHaveAccessibleDescription("Extracted from photo");
  expect(screen.getByRole("button", { name: "Open photo" })).toBeVisible();
  fireEvent.change(job, { target: { value: "FO69070074" } });
  expect(job).toHaveAccessibleDescription("Reviewed by you");
  expect(product).toHaveAccessibleDescription("Extracted from photo");
});

it("reopens a collapsed duplicate editor and restores group focus after removing a ticket", () => {
  start();
  addTicket();
  addTicket(1);
  addTicket(2);
  fireEvent.click(screen.getByRole("button", { name: "Collapse ticket #1" }));
  expect(screen.getByRole("button", { name: "Edit ticket #1" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Duplicates (3)" }));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[0]).toHaveFocus();
  const review = screen.getByRole("region", {
    name: "Review duplicate tickets",
  });
  fireEvent.click(within(review).getByRole("checkbox", { name: /Keep all/ }));
  fireEvent.click(
    within(review).getByRole("button", { name: "Remove duplicate ticket #2" }),
  );
  expect(within(review).getByRole("heading", { level: 3 })).toHaveFocus();
  expect(
    within(review).getByRole("checkbox", { name: /Keep both/ }),
  ).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Save 2 tickets" })).toBeDisabled();
});
