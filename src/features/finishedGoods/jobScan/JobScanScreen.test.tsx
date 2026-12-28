import { createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { LOCALES } from "@/i18n/routing";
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
import { afterEach, describe, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, type ComponentProps, type ReactNode } from "react";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "@tests/fixtures/convex-tenant-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  querySuccess,
  writeFailure,
  writeSuccess,
} from "@tests/fixtures/finished-goods-ui";
import { JobScanScreen } from "./JobScanScreen";
import type * as PhotoCaptureModule from "./PhotoCapture";
import type * as PreparePhotoModule from "./prepareJobTicketPhoto";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  save: vi.fn(),
  customerQuery: vi.fn(),
  canReadCustomers: false,
  selectWarehouse: vi.fn(),
  warehouses: [
    { id: "warehouse-a", code: "WH-A", name: "Warehouse A" },
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ] as { id: string; code: string; name: string; sheetsOff?: true }[],
  resize: vi.fn(),
  prepareUpload: vi.fn(),
  upload: vi.fn(),
  beginUpload: vi.fn(),
  finishUpload: vi.fn(),
  extract: vi.fn(),
  toDataUrl: vi.fn(),
  imageCodes: undefined as ((codes: string[]) => void) | undefined,
  decode: undefined as ((code: string) => void) | undefined,
  pickerPresentation: [] as (string | undefined)[],
  realPhotos: false,
  warehouseId: "warehouse-a",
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
    navigationPermissions: mocks.canReadCustomers
      ? ["masterData.customer.read"]
      : [],
    warehouses: mocks.warehouses,
    selectWarehouse: mocks.selectWarehouse,
  }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(mocks.warehouseId),
}));
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: (scope: string) => `${scope}:${mocks.actorId}`,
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
      ...(mocks.canReadCustomers ? ["masterData.customer.read"] : []),
    ],
  ),
);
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
    const upload: File | undefined = await mocks.prepareUpload(image);
    return upload && { image: upload };
  },
}));

beforeEach(() => {
  registerTestMutation(fgRefs.saveJobScans, mocks.save);
  registerTestMutation(fgRefs.beginTicketUpload, mocks.beginUpload);
  registerTestMutation(fgRefs.finishTicketUpload, mocks.finishUpload);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      await mocks.upload(init.body);
      return new Response(null);
    }),
  );

  mocks.realPhotos = false;
  mocks.canReadCustomers = false;
  mocks.customerQuery.mockReset();
  mocks.warehouseId = "warehouse-a";
  mocks.actorId = "actor-a";
  window.history.replaceState({ __NA: true }, "", "/en/finished-goods/scan");
  mocks.beginUpload.mockReset().mockResolvedValue(uploadIntent("asset-owned"));
  mocks.upload.mockReset().mockResolvedValue(undefined);
  mocks.finishUpload.mockReset().mockResolvedValue(querySuccess(null));
  mocks.extract
    .mockReset()
    .mockResolvedValue(
      querySuccess({ ok: false, error: { code: "AI_UNREADABLE" } }),
    );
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
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
    preserveProviders,
  });
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  return view;
}
function addTicket(index = 0) {
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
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

it.each(LOCALES)("formats a scoped job scan receipt in %s", async (locale) => {
  const t = createTranslator({
    locale,
    namespace: "JobScan",
    messages: messagesFor(locale),
  });
  renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale,
  });
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  fireEvent.click(screen.getByRole("button", { name: t("manual") }));
  fireEvent.change(screen.getByRole("textbox", { name: t("factoryOrder") }), {
    target: { value: "FO69070073" },
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: t("productBarcodeText") }),
    { target: { value: "DEMO-BOX" } },
  );
  fireEvent.click(
    screen.getByRole("button", { name: t("save", { count: 1 }) }),
  );
  expect(
    await screen.findByText(
      t("savedAtLocation", { count: 1, location: "DEMO-L01" }),
    ),
  ).toBeVisible();
});

it("waits for a pending customer lookup before creating a manual ticket", () => {
  mocks.canReadCustomers = true;
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?customer=customer-a",
  );
  const view = start(true);
  const manual = screen.getByRole("button", { name: "Manual" });
  expect(manual).toBeDisabled();
  fireEvent.click(manual);
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  allowCustomer();
  view.rerender(<JobScanScreen />);
  expect(manual).toBeEnabled();
  addTicket();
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

it("Back and Forward after saving preserve the customer scan location and restore the workspace origin", async () => {
  allowCustomer();
  const origin =
    "/th/master-data/customers/customer-a?section=jobs&warehouse=warehouse-a&filter=unmapped#recent";
  const scanQuery =
    "/th/finished-goods/scan?customer=customer-a&warehouseId=warehouse-b&source=quick";
  const scanEntry = `${scanQuery}#scanner`;
  const locationEntry = `${scanQuery}&jobScanStep=1#scanner`;
  const currentUrl = () =>
    window.location.pathname + window.location.search + window.location.hash;
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  window.history.pushState(
    { appNavigationIndex: 1, appRouteOrigin: { href: origin, index: 0 } },
    "",
    scanEntry,
  );
  const view = start();
  expect(currentUrl()).toBe(locationEntry);
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await screen.findByText("Saved 1 ticket at DEMO-L01");
  const recordsLink = screen.getByRole<HTMLAnchorElement>("link", {
    name: "View records",
  });
  const recordsUrl = new URL(recordsLink.href);
  expect(recordsUrl.pathname).toBe("/finished-goods/scan/records");
  expect(recordsUrl.searchParams.get("warehouseId")).toBe("warehouse-b");
  expect(JSON.parse(recordsUrl.searchParams.get("scans")!)).toEqual({
    filter: "ALL",
    search: "",
  });
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  expect(currentUrl()).toBe(locationEntry);
  expect(mocks.replace).not.toHaveBeenCalled();

  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose demo location" });
  expect(currentUrl()).toBe(scanEntry);
  act(() => window.history.forward());
  await screen.findByRole("heading", { name: "Scan pallet" });
  expect(currentUrl()).toBe(locationEntry);
  expect(
    screen.queryByRole("textbox", { name: /Job No/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("Saved 1 ticket at DEMO-L01"),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  await screen.findByRole("button", { name: "Choose demo location" });
  act(() => window.history.back());
  await waitFor(() => expect(currentUrl()).toBe(origin));
  view.unmount();
  act(() => window.history.forward());
  await waitFor(() => expect(currentUrl()).toBe(scanEntry));
  renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Choose demo location" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "View customer jobs" }),
  ).not.toBeInTheDocument();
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
    expect(screen.getByText("Saved 1 ticket at DEMO-L01")).toBeVisible(),
  );
});

it("starts an empty batch at the same location and gives identical tickets a fresh request", async () => {
  // Even if storage cleanup fails, a finished batch's ID must not be reused.
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("Removal blocked");
  });
  start();
  const status = within(screen.getByTestId("job-scan-save-notice")).getByRole(
    "status",
  );
  expect(status).toHaveTextContent(/^$/);
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() =>
    expect(status).toHaveTextContent("Saved 1 ticket at DEMO-L01"),
  );
  expect(screen.getByRole("heading", { name: "Scan pallet" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Scan code" })).toHaveFocus();
  expect(
    screen.queryByRole("textbox", { name: /Job No/ }),
  ).not.toBeInTheDocument();
  addTicket();
  expect(
    screen.queryByText("Saved 1 ticket at DEMO-L01"),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  const [first, second] = mocks.save.mock.calls.map(([args]) => args);
  // Same physical values, separate units: the server must insert both.
  expect({ ...second, requestId: first.requestId }).toEqual(first);
  expect(second.requestId).not.toBe(first.requestId);
  expect(await screen.findByText("Saved 1 ticket at DEMO-L01")).toBeVisible();
});

it("clears the previous batch's photo selection warning after saving", async () => {
  mocks.realPhotos = true;
  start();
  const warning = "Choose a JPEG, PNG, or WebP image.";
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: {
        files: [new File(["text"], "test.txt", { type: "text/plain" })],
      },
    },
  );
  expect(screen.getByText(warning)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));

  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await screen.findByText("Saved 1 ticket at DEMO-L01");
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByRole("dialog", { name: "Photo AI" })).toBeVisible();
  expect(screen.queryByText(warning)).not.toBeInTheDocument();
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
  expect(screen.getByRole("button", { name: "Manual" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Saving/ }));
  expect(mocks.save).toHaveBeenCalledTimes(1);
  resolve(writeSuccess("scan-a"));
  await waitFor(() =>
    expect(screen.getByText("Saved 1 ticket at DEMO-L01")).toBeVisible(),
  );
});

it("scans into the selected ticket field without choosing a different incomplete ticket", () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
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
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO12345678",
  );
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "DEMO-PRODUCT",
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
  expect(
    screen.getByText(
      "Tickets 1, 2 repeat the same Job No. and product barcode. Review before saving.",
    ),
  ).toBeVisible();
  Element.prototype.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "Go to review" }));
  expect(screen.getByRole("checkbox")).toHaveFocus();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(save).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Go to review" }),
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
  const strip = screen.getByRole("region", { name: "Location" });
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
    renderWithIntl(<JobScanScreen />, {
      finishedGoodsWorkflow: "jobScan",
      locale: "en",
    });
    fireEvent.click(screen.getByRole("button", { name: choice }));
    const strip = screen.getByRole("region", { name: "Location" });
    expect(within(strip).getAllByText(code, { exact: false })).toHaveLength(1);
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
  expect(screen.getByText("Capturing photo…")).toBeVisible();
  expect(shutter).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(photo).toHaveFocus());
  expect(screen.queryByText("Capturing photo…")).not.toBeInTheDocument();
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
  expect(screen.queryByRole("button", { name: "Manual" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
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
  const strip = screen.getByRole("region", { name: "Location" });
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
  const link = await screen.findByRole<HTMLAnchorElement>("link", {
    name: "View records",
  });
  const target = new URL(link.href);
  expect(target.searchParams.get("warehouseId")).toBe("warehouse-a");
  expect(JSON.parse(target.searchParams.get("scans")!)).toEqual({
    filter: "ALL",
    search: "F1-L1-1",
    locationId: "location-f1",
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
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it("opts only its location step into the job-scan scanner presentation", () => {
  mocks.pickerPresentation.length = 0;
  renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
  expect(screen.getByRole("heading", { name: "Where are we?" })).toBeVisible();
  expect(mocks.pickerPresentation.at(-1)).toBe("jobScan");
});

function uploadIntent(assetId: string) {
  return querySuccess({
    status: "pending",
    method: "PUT",
    assetId,
    uploadUrl: `https://bucket.r2.example/org/job-tickets/${assetId}`,
    contentType: "image/jpeg",
  });
}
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
  for (const button of screen.getAllByRole("button", { name: /More details/ }))
    fireEvent.click(button);
  const [barcodeCustomer, extractedCustomer] = screen.getAllByRole("textbox", {
    name: "Customer",
  });
  expect(barcodeCustomer).toHaveValue("");
  expect(extractedCustomer).toHaveValue("Printed name");
});

it("keeps the next batch editable when an uploaded photo expires before save", async () => {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/jobScans.ts": () =>
      import("../../../../convex/finishedGoods/jobScans"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  mocks.warehouseId = world.warehouses.alphaA;
  const client = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  mocks.save.mockImplementation((args) =>
    client.mutation(api.finishedGoods.jobScans.saveJobScans, args),
  );
  const rows = () =>
    world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect());
  // convex-test loads the Convex modules on the first write, which can take
  // over a second on a loaded CI runner: settle each write before looking for
  // the message it produces.
  const settled = async (calls: number) => {
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(calls));
    await mocks.save.mock.results[calls - 1]!.value;
  };
  const assetId = await world.t.run(async (ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      createdByUserId: world.userA,
      state: "READY",
      expiresAt: Date.now() + 60_000,
      r2Key: `org/${world.orgA}/job-tickets/test`,
      mimeType: "image/jpeg",
      size: 5,
    }),
  );
  mocks.beginUpload.mockResolvedValue(uploadIntent(assetId));
  mocks.finishUpload.mockResolvedValue(querySuccess({ assetId }));
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());

  start();
  addTicket();
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await settled(1);
  await screen.findByText("Saved 1 ticket at DEMO-L01");

  addTicket();
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070074" },
  });
  submitPhoto();
  await screen.findByText("Photo stored");
  const saveButton = screen.getByRole("button", { name: /Save 2/ });
  await waitFor(() => expect(saveButton).toBeEnabled());
  await world.t.run((ctx) =>
    ctx.db.patch(assetId, { expiresAt: Date.now() - 1 }),
  );

  fireEvent.click(saveButton);
  await settled(2);
  await screen.findByText(
    "The photo is no longer available. Add it again before saving.",
  );
  expect(await rows()).toHaveLength(1);
  expect(saveButton).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Continue without photo" }),
  );
  fireEvent.click(saveButton);
  await settled(3);
  await screen.findByText("Saved 2 tickets at DEMO-L01");
  expect(await rows()).toHaveLength(3);
  expect(mocks.save.mock.calls[2]![0].items[1]).not.toHaveProperty(
    "imageAssetId",
  );
});

it("PUTs an R2 photo, binds it once and keeps its local preview", async () => {
  const resized = new File(["resized"], "resized.jpg", { type: "image/jpeg" });
  mocks.resize.mockResolvedValue(resized);
  mocks.beginUpload.mockResolvedValue(
    querySuccess({
      status: "pending",
      method: "PUT",
      assetId: "asset-r2",
      uploadUrl: "https://bucket.r2.example/org/job-tickets/key",
      contentType: "image/jpeg",
    }),
  );
  mocks.finishUpload.mockResolvedValue(querySuccess({ assetId: "asset-r2" }));
  mocks.extract.mockResolvedValue(successfulExtraction());
  const { container } = start();
  submitPhoto();
  expect(
    await screen.findByText("Photo stored", {}, { timeout: 3000 }),
  ).toBeVisible();
  expect(mocks.beginUpload).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "warehouse-a",
    contentType: "image/jpeg",
    size: resized.size,
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "https://bucket.r2.example/org/job-tickets/key",
    expect.objectContaining({
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: resized,
    }),
  );
  expect(mocks.finishUpload).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "warehouse-a",
    assetId: "asset-r2",
  });
  // R2 has no lasting link: the local preview stays and nothing is signed.
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
    imageAssetId: "asset-r2",
  });
});

it("uploads one resized image, extracts independently, and saves its owned asset ID", async () => {
  const resized = new File(["resized"], "resized.jpg", { type: "image/jpeg" });
  mocks.resize.mockResolvedValue(resized);
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());
  const { container } = start();
  submitPhoto();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith(resized);
  expect(mocks.finishUpload).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "warehouse-a",
    assetId: "asset-owned",
  });
  expect(mocks.toDataUrl).toHaveBeenCalledExactlyOnceWith(resized);
  expect(mocks.extract).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "warehouse-a",
    imageUrl: "data:image/jpeg;base64,AA",
  });
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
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
  await screen.findByText("Saved 1 ticket at DEMO-L01");
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
});

it("starts AI before the stored JPEG is ready and uploads it without waiting for the AI response", async () => {
  const jpeg = new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" });
  const stored = new File(["stored"], "ticket.jpg", { type: "image/jpeg" });
  mocks.resize.mockResolvedValue(jpeg);
  let compressed!: (image: File) => void;
  mocks.prepareUpload.mockImplementation(
    () => new Promise<File>((resolve) => (compressed = resolve)),
  );
  let extracted!: (result: ReturnType<typeof successfulExtraction>) => void;
  mocks.extract.mockImplementation(
    () => new Promise((resolve) => (extracted = resolve)),
  );
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  start();
  submitPhoto();
  await waitFor(() => expect(mocks.extract).toHaveBeenCalledOnce());
  expect(mocks.toDataUrl).toHaveBeenCalledExactlyOnceWith(jpeg);
  expect(mocks.upload).not.toHaveBeenCalled();
  await act(async () => compressed(stored));
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith(stored);
  expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
  await act(async () => extracted(successfulExtraction()));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
  );
});

it("shows editable AI fields during upload and enables Save only after a timed-out upload is retried and stored", async () => {
  const image = new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" });
  mocks.resize.mockResolvedValue(image);
  mocks.extract.mockResolvedValue(successfulExtraction());
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  const uploadError = vi.spyOn(console, "error").mockImplementation(() => {});
  let uploadSignal: AbortSignal | null | undefined;
  vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
    uploadSignal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      uploadSignal?.addEventListener("abort", () =>
        reject(uploadSignal?.reason),
      );
    });
  });
  start();
  vi.useFakeTimers();
  try {
    submitPhoto();
    await act(() => vi.advanceTimersByTimeAsync(29_999));
    expect(uploadSignal?.aborted).toBe(false);
    const jobNumber = screen.getByRole("textbox", { name: /Job No\./ });
    expect(jobNumber).toHaveValue("FO69070073");
    expect(jobNumber).toBeEnabled();
    expect(screen.getByText("Uploading photo")).toBeVisible();
    expect(
      screen.getByText("Wait for the photo to finish uploading."),
    ).toBeVisible();
    expect(screen.queryByText(/Review the photo/)).not.toBeInTheDocument();
    const save = screen.getByRole("button", { name: /Save 1/ });
    expect(save).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(uploadSignal?.reason).toMatchObject({ name: "TimeoutError" });
    expect(uploadError).toHaveBeenCalledWith(
      "Job ticket upload failed",
      uploadSignal?.reason,
    );
    expect(save).toBeDisabled();
    expect(mocks.finishUpload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry photo upload" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("Photo stored")).toBeVisible();
    expect(save).toBeEnabled();
    expect(mocks.beginUpload).toHaveBeenCalledTimes(2);
    expect(mocks.extract).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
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

it("does not upload a discarded ticket when the stored JPEG finishes late", async () => {
  mocks.resize.mockResolvedValue(
    new File(["jpeg"], "ticket.jpg", { type: "image/jpeg" }),
  );
  let compressed!: (image: File) => void;
  mocks.prepareUpload.mockImplementation(
    () => new Promise<File>((resolve) => (compressed = resolve)),
  );
  mocks.extract.mockResolvedValue(successfulExtraction());
  start();
  submitPhoto();
  expect(await screen.findByDisplayValue("FO69070073")).toBeEnabled();
  expect(mocks.upload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove #1" }));
  await act(async () =>
    compressed(new File(["stored"], "ticket.jpg", { type: "image/jpeg" })),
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
    mocks.finishUpload.mockResolvedValue(
      querySuccess({ assetId: "asset-owned" }),
    );
    start();
    submitPhoto();
    await screen.findByText(
      "AI could not read this photo. Fill in the fields by hand.",
    );
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.upload).toHaveBeenCalledOnce();
  },
);

it("keeps AI fields when the upload file exceeds the photo size limit", async () => {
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
  await screen.findByText("Local preview only. Photo storage is unconfirmed.");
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
      "Local preview only. Photo storage is unconfirmed.",
    );
    const job = screen.getByRole("textbox", { name: /Job No\./ });
    expect(job).toBeEnabled();
    expect(job).toHaveValue("FO69070073");
    expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue without photo" }),
    );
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
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  mocks.extract.mockRejectedValue(new Error("AI unavailable"));
  const { container } = start();
  submitPhoto();
  await screen.findByText(
    "AI could not read this photo. Fill in the fields by hand.",
  );
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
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

it.each(["remove", "unmount"])(
  "releases the ticket preview on %s while upload is still pending",
  async (action) => {
    mocks.resize.mockResolvedValue(
      new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
    );
    mocks.finishUpload.mockResolvedValue(
      querySuccess({ assetId: "asset-owned" }),
    );
    const uploadError = vi.spyOn(console, "error").mockImplementation(() => {});
    // Like a browser, the pending upload rejects with the abort reason.
    let signal: AbortSignal | null | undefined;
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
      signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal?.reason));
      });
    });
    mocks.extract.mockResolvedValue(successfulExtraction());
    const { unmount } = start();
    submitPhoto();
    await waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);
    if (action === "remove")
      fireEvent.click(screen.getByRole("button", { name: "Remove #1" }));
    else unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => {});
    expect(uploadError).not.toHaveBeenCalled();
    expect(mocks.finishUpload).not.toHaveBeenCalled();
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
    mocks.beginUpload
      .mockResolvedValueOnce(uploadIntent("old-asset"))
      .mockResolvedValueOnce(uploadIntent("new-asset"));
    let finishOld!: () => void;
    mocks.upload.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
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
    mocks.finishUpload.mockResolvedValue(
      querySuccess({ assetId: "new-asset" }),
    );
    submitPhoto();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Save 1/ })).toBeEnabled(),
    );
    await act(async () => finishOld());
    expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(
      1,
    );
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
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  const view = renderWithIntl(
    <StrictMode>
      <JobScanScreen />
    </StrictMode>,
    { finishedGoodsWorkflow: "jobScan", locale: "en" },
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
  renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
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
  ["Scan code", "Close camera"],
  ["Scan Job No.", "Cancel"],
])(
  "saving retires the %s camera and its callbacks for the next batch",
  async (opener, close) => {
    const { container } = start();
    addTicket();
    fireEvent.click(screen.getByRole("button", { name: opener }));
    const lateDecode = mocks.decode!;
    await waitFor(() => expect(window.location.search).toContain("overlay"));
    fireEvent.click(screen.getByRole("button", { name: close }));
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );

    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    await screen.findByText("Saved 1 ticket at DEMO-L01");
    await act(async () => {
      const traversal = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.forward();
      await traversal;
    });
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
    act(() => lateDecode("FO99999999"));
    expect(container.querySelector("[data-ticket-key]")).toBeNull();
    act(() => mocks.decode!("FO69070074"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );
    expect(screen.getByRole("textbox", { name: /Job No/ })).toHaveValue(
      "FO69070074",
    );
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
    mocks.finishUpload.mockResolvedValue(
      querySuccess({ assetId: "asset-owned" }),
    );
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
    await screen.findByText(
      "Ticket 1: fix the highlighted field before saving.",
    );
    expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(label);
    fireEvent.click(screen.getByRole("button", { name: "Go to ticket #1" }));

    expect(scroll).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    const input = screen.getByRole("textbox", { name: label });
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription();
    expect(input).toHaveAttribute("aria-invalid", "true");
    if (maxLength !== undefined)
      expect(input).toHaveAttribute("maxlength", String(maxLength));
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

it("reveals an invalid quantity after the operator continues without an unconfirmed photo", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockResolvedValue(
    querySuccess({
      ok: true,
      fields: {
        factoryOrder: "FO69070073",
        productBarcodeText: "DEMO-BOX",
        quantity: 1_000_000_001,
      },
      raw: "{}",
      mock: false,
    }),
  );
  start();
  submitPhoto();
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue without photo" }),
  );
  const save = screen.getByRole("button", { name: /Save 1/ });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Go to ticket #1" }));
  const quantity = screen.getByRole("textbox", { name: "Quantity" });
  expect(quantity).toHaveFocus();
  fireEvent.change(quantity, { target: { value: "๑,๒๓๔" } });
  fireEvent.click(save);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  const item = mocks.save.mock.calls[0]![0].items[0];
  expect(item).toMatchObject({ quantity: 1234, factoryOrder: "FO69070073" });
  expect(item).not.toHaveProperty("imageAssetId");
  expect(item).not.toHaveProperty("imageUrl");
});

it("shows translated quota refusal while retaining the independently uploaded photo for manual save", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "photo.webp", { type: "image/webp" }),
  );
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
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
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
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

it("resolves authorized warehouseId from URL on direct load/new tab and blocks save when requested warehouse is unauthorized (CUST-13)", async () => {
  mocks.warehouseId = "warehouse-a";
  mocks.warehouses = [
    { id: "warehouse-a", code: "WH-A", name: "Warehouse A" },
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
  mocks.selectWarehouse.mockClear();
  mocks.canReadCustomers = true;
  mocks.customerQuery.mockReturnValue(
    querySuccess({
      customerId: "customer-b",
      name: "Customer B",
      code: "C-0002",
      status: "ACTIVE",
    }),
  );

  // 1. Direct/new-tab URL with authorized warehouse-b while active selection is warehouse-a.
  window.history.replaceState(
    {},
    "",
    "/en/finished-goods/scan?customer=customer-b&warehouseId=warehouse-b",
  );
  const view = renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
  expect(mocks.selectWarehouse).toHaveBeenCalledWith("warehouse-b");
  fireEvent.click(screen.getByRole("button", { name: "Choose demo location" }));
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO-CUST13-B" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "BOX-B" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0]).toMatchObject({
    warehouseId: "warehouse-b",
  });
  view.unmount();

  // 2. Grant-revocation / unauthorized warehouse-b in URL MUST NOT silently save to warehouse-a.
  mocks.save.mockClear();
  mocks.warehouses = [{ id: "warehouse-a", code: "WH-A", name: "Warehouse A" }];
  window.history.replaceState(
    {},
    "",
    "/en/finished-goods/scan?customer=customer-b&warehouseId=warehouse-b",
  );
  renderWithIntl(<JobScanScreen />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
  expect(
    screen.getByTestId("job-scan-requested-warehouse-unavailable"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Choose demo location" }),
  ).not.toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();

  // Restore mock defaults.
  mocks.warehouses = [
    { id: "warehouse-a", code: "WH-A", name: "Warehouse A" },
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
});

it("rechecks the current warehouse link when the scan page stays mounted", () => {
  window.history.replaceState(
    {},
    "",
    "/en/finished-goods/scan?warehouseId=warehouse-a",
  );
  const view = renderWithIntl(
    <JobScanScreen requestedWarehouseId="warehouse-a" />,
    { finishedGoodsWorkflow: "jobScan", locale: "en", preserveProviders: true },
  );
  expect(
    screen.getByRole("button", { name: "Choose demo location" }),
  ).toBeVisible();
  window.history.replaceState(
    {},
    "",
    "/en/finished-goods/scan?warehouseId=unavailable",
  );
  view.rerender(<JobScanScreen requestedWarehouseId="warehouse-a" />);
  expect(
    screen.getByTestId("job-scan-requested-warehouse-unavailable"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Choose demo location" }),
  ).toBeNull();
});

it("binds the original stored photo on retry after AI and upload acknowledgement both fail", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.extract.mockRejectedValue(new Error("AI unavailable"));
  mocks.finishUpload.mockRejectedValue(new Error("Connection lost"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { container } = start();
  submitPhoto();
  await screen.findByText(
    "AI could not read this photo. Fill in the fields by hand.",
  );
  // The upload settles independently of the AI read.
  expect(
    await screen.findByText(
      "Local preview only. Photo storage is unconfirmed.",
    ),
  ).toBeVisible();
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:demo");
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070073" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "DEMO-BOX" },
  });
  expect(screen.getByRole("button", { name: /Save 1/ })).toBeDisabled();
  mocks.finishUpload.mockResolvedValue(
    querySuccess({ assetId: "asset-owned" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry photo upload" }));
  await screen.findByText("Photo stored");
  fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].items[0]).toMatchObject({
    imageAssetId: "asset-owned",
    factoryOrder: "FO69070073",
  });
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(mocks.beginUpload).toHaveBeenCalledOnce();
  expect(mocks.finishUpload).toHaveBeenLastCalledWith({
    warehouseId: "warehouse-a",
    assetId: "asset-owned",
  });
  expect(mocks.extract).toHaveBeenCalledOnce();
});
it("starts a fresh upload after finishUpload definitively rejects the stored photo", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.beginUpload
    .mockResolvedValueOnce(uploadIntent("rejected-asset"))
    .mockResolvedValueOnce(uploadIntent("fresh-asset"));
  mocks.finishUpload
    .mockResolvedValueOnce(querySuccess(null))
    .mockResolvedValueOnce(querySuccess({ assetId: "fresh-asset" }));

  mocks.extract.mockResolvedValue(successfulExtraction());
  start();
  submitPhoto();
  const retry = await screen.findByRole("button", {
    name: "Retry photo upload",
  });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  expect(await screen.findByText("Photo stored")).toBeVisible();
  expect(mocks.beginUpload).toHaveBeenCalledTimes(2);
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.finishUpload.mock.calls).toEqual([
    [
      {
        warehouseId: "warehouse-a",
        assetId: "rejected-asset",
      },
    ],
    [
      {
        warehouseId: "warehouse-a",
        assetId: "fresh-asset",
      },
    ],
  ]);
});

it("shows when the operator can retry a daily-limit refusal", async () => {
  mocks.resize.mockResolvedValue(
    new File(["photo"], "ticket.jpg", { type: "image/jpeg" }),
  );
  mocks.beginUpload.mockResolvedValue(
    querySuccess({ status: "limited", retryAt: Date.UTC(2027, 0, 1) }),
  );
  start();
  submitPhoto();
  expect(
    await screen.findByText(/Daily photo limit reached. Retry after .+2027/),
  ).toBeVisible();
  expect(mocks.upload).not.toHaveBeenCalled();
});

describe("a warehouse with paper sheets switched off", () => {
  const off = () =>
    mocks.warehouses.map((warehouse) =>
      warehouse.id === "warehouse-a"
        ? { ...warehouse, sheetsOff: true as const }
        : warehouse,
    );
  let on: typeof mocks.warehouses;
  beforeEach(() => {
    on = mocks.warehouses;
  });
  afterEach(() => {
    mocks.warehouses = on;
  });

  it("says so on the old address, and where to go", () => {
    mocks.warehouses = off();
    renderWithIntl(<JobScanScreen />, {
      finishedGoodsWorkflow: "jobScan",
      locale: "en",
    });
    expect(screen.getByTestId("job-scan-switched-off")).toHaveTextContent(
      "Job ticket scanning is off in this warehouse.",
    );
    expect(
      screen.getByRole("link", { name: "Open pallet jobs" }),
    ).toHaveAttribute("href", expect.stringContaining("/storage-map/jobs"));
    expect(screen.queryByRole("button", { name: "Manual" })).toBeNull();
  });

  it("keeps what was typed on a page that was already open", async () => {
    mocks.save.mockResolvedValue(writeFailure("SHEETS_ARE_OFF"));
    const view = start(true);
    addTicket();
    mocks.warehouses = off();
    view.rerender(<JobScanScreen />);
    expect(screen.queryByTestId("job-scan-switched-off")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Save 1/ }));
    expect(
      await screen.findByText(/so no new ticket can be saved/),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
      "FO69070073",
    );
    expect(screen.queryByTestId("job-scan-switched-off")).toBeNull();
  });
});
