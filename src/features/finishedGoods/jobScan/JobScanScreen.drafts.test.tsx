import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type * as NextNavigation from "next/navigation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { querySuccess, writeSuccess } from "@tests/fixtures/finished-goods-ui";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { WorkspaceProvider } from "@/components/providers/WorkspaceProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { WAREHOUSE_STORAGE_KEY } from "@/lib/workspace/warehouseStore";
import type * as PreparePhotoModule from "./prepareJobTicketPhoto";
import { JobScanScreen } from "./JobScanScreen";
import { JOB_SCAN_DRAFT_RETENTION_MS } from "./jobScanDraft";

// Unsaved job tickets survive a reload or a closed tab (issue #352). The real
// screen, workflow step, navigation guard, WorkspaceProvider, QueryGate and
// Web Storage run here. Convex transport, the location picker, the cameras
// and IndexedDB (an in-memory stand-in) are substituted.

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  beginUpload: vi.fn(),
  finishUpload: vi.fn(),
  extract: vi.fn(),
  customer: false,
  actorId: "actor-a",
  photos: new Map<string, unknown>(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({ mutation: vi.fn(), query: vi.fn() }),
  useQuery: (_query: unknown, args: unknown) =>
    args === "skip"
      ? undefined
      : {
          ok: true,
          requestId: "customer",
          value: {
            customerId: "customer-a",
            name: "Acme Foods",
            code: "C-001",
            status: "ACTIVE",
          },
        },
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery_experimental: () => ({
    status: "success",
    data: {
      ok: true,
      requestId: "shell",
      value: {
        workspace: {
          ok: true,
          value: {
            organization: { id: "org", name: "Company" },
            warehouses: [
              { id: "warehouse-a", code: "A", name: "Warehouse A" },
              { id: "warehouse-b", code: "B", name: "Warehouse B" },
            ],
            navigationPermissions: mocks.customer
              ? ["masterData.customer.read"]
              : [],
            complete: true,
          },
        },
      },
    },
  }),
  useMutation: getTestMutation,
  useAction: () => mocks.extract,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof NextNavigation>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: (href: string) => window.history.pushState({}, "", href),
    replace: (href: string) => window.history.replaceState({}, "", href),
    back: () => window.history.back(),
  }),
}));
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: (scope: string) => `${scope}:${mocks.actorId}`,
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => [
      "masterData.storageLayout.manage",
      "masterData.customer.read",
      "finishedGoods.scanRecords.read",
      "finishedGoods.scanRecords.create",
    ],
  ),
);
vi.mock("./LocationPicker", () => ({
  LocationPicker: ({
    warehouseId,
    onPick,
  }: {
    warehouseId: string;
    onPick: (location: { text: string }) => void;
  }) => (
    <button onClick={() => onPick({ text: "DOCK-01" })}>
      Choose dock in {warehouseId}
    </button>
  ),
}));
vi.mock("../BarcodeCameraBox", () => ({ BarcodeCameraBox: () => null }));
vi.mock("./PhotoCapture", () => ({
  PhotoCapture: ({ onSubmit }: { onSubmit: (files: File[]) => void }) => (
    <button
      onClick={() =>
        onSubmit([new File(["photo"], "ticket.jpg", { type: "image/jpeg" })])
      }
    >
      Submit demo photo
    </button>
  ),
}));
vi.mock("./imageDataUrl", () => ({
  toDataUrl: async () => "data:image/jpeg;base64,AA",
}));
vi.mock("./prepareJobTicketPhoto", async (original) => ({
  ...(await original<typeof PreparePhotoModule>()),
  prepareJobTicketPhoto: async (
    file: File,
    { onAiReady }: { onAiReady: (image: File) => Promise<void> },
  ) => {
    await onAiReady(file);
    return { image: file };
  },
}));
// IndexedDB stand-in. The screen reads it only while `indexedDB` exists.
vi.mock("@/lib/browser/draftPhotos", () => ({
  keepDraftPhoto: async (key: string, photo: unknown) => {
    mocks.photos.set(key, photo);
    return true;
  },
  readDraftPhotos: async (keys: string[]) =>
    new Map(
      keys.flatMap((key) =>
        mocks.photos.has(key) ? [[key, mocks.photos.get(key)]] : [],
      ),
    ),
  dropDraftPhotos: async (prefix: string, keep = new Set<string>()) => {
    for (const key of [...mocks.photos.keys()])
      if (key.startsWith(prefix) && !keep.has(key)) mocks.photos.delete(key);
    return true;
  },
}));

const DRAFT = "fg-job-scan-draft:actor-a:org:warehouse-a";
const REQUESTS = "fg-requests:fg-job-scan:actor-a:org:warehouse-a";
const navigatorStub = {
  mediaDevices: { getUserMedia: vi.fn() },
} as const;

let release: (() => void) | undefined;
function openPage(path: string) {
  release?.();
  window.history.replaceState({ appNavigationIndex: 0 }, "", path);
  release = trackAppHistory();
}
beforeEach(() => {
  registerTestMutation(fgRefs.saveJobScans, mocks.save);
  registerTestMutation(fgRefs.beginTicketUpload, mocks.beginUpload);
  registerTestMutation(fgRefs.finishTicketUpload, mocks.finishUpload);
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-a");
  mocks.save.mockReset().mockResolvedValue(writeSuccess("scan-a"));
  mocks.beginUpload.mockReset();
  mocks.finishUpload.mockReset();
  mocks.extract
    .mockReset()
    .mockResolvedValue(
      querySuccess({ ok: false, error: { code: "AI_UNREADABLE" } }),
    );
  mocks.customer = false;
  mocks.actorId = "actor-a";
  mocks.photos.clear();
  openPage("/th/finished-goods/scan");
  vi.stubGlobal("navigator", navigatorStub);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null)),
  );
  let url = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:qa-${url++}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  release?.();
  release = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render() {
  renderWithIntl(
    <WorkspaceProvider>
      <NavigationGuardProvider>
        <JobScanScreen />
      </NavigationGuardProvider>
    </WorkspaceProvider>,
    { locale: "en", workspace: false },
  );
}
/** A reload keeps the URL and its history entry; React state is gone. */
function reload() {
  cleanup();
  render();
}
async function chooseDock(warehouseId = "warehouse-a") {
  fireEvent.click(
    await screen.findByRole("button", {
      name: `Choose dock in ${warehouseId}`,
    }),
  );
}
function typeTicket(job = "FO69070073", product = "SKU-1") {
  fireEvent.click(screen.getByRole("button", { name: "Manual" }));
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Job No\./ }).at(-1)!,
    { target: { value: job } },
  );
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Product barcode/ }).at(-1)!,
    { target: { value: product } },
  );
}
const stored = (key = DRAFT) =>
  JSON.parse(localStorage.getItem(key) ?? "null") as {
    location: { text: string };
    customerId?: string;
    tickets: Record<string, unknown>[];
  } | null;

it("restores unsaved tickets, their location and customer after a reload and in a new tab", async () => {
  mocks.customer = true;
  openPage("/th/finished-goods/scan?customer=customer-a#tickets");
  render();
  await chooseDock();
  typeTicket();
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  expect(stored()).toMatchObject({
    location: { text: "DOCK-01" },
    customerId: "customer-a",
    tickets: [
      { values: { factoryOrder: "FO69070073", productBarcodeText: "SKU-1" } },
    ],
  });

  reload();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(screen.getByText("DOCK-01")).toBeVisible();
  expect(
    screen.getByText("Restored 1 unsaved ticket from your last visit."),
  ).toBeVisible();

  // A closed tab reopens without the ticket step or the customer query.
  cleanup();
  openPage("/th/finished-goods/scan");
  render();
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "SKU-1",
  );
  await waitFor(() => expect(window.location.search).toBe("?jobScanStep=1"));
  expect(screen.getByText("Scanning for Acme Foods · C-001")).toBeVisible();
  // Back from the restored ticket step returns to the location question.
  act(() => window.history.back());
  await chooseDock();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(mocks.save).not.toHaveBeenCalled();
});

it("Discard on the restore notice asks first, then clears the stored batch", async () => {
  render();
  await chooseDock();
  typeTicket();
  reload();
  const notice = screen.getByTestId("job-scan-draft-restored");
  fireEvent.click(within(notice).getByRole("button", { name: "Discard" }));
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(stored()).not.toBeNull();

  fireEvent.click(within(notice).getByRole("button", { name: "Discard" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull(),
  );
  expect(screen.queryByTestId("job-scan-draft-restored")).toBeNull();
  expect(stored()).toBeNull();
  // The location stays chosen, so scanning can start again at once.
  expect(screen.getByText("DOCK-01")).toBeVisible();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Scan code" })).toHaveFocus(),
  );

  reload();
  await chooseDock();
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  expect(screen.queryByTestId("job-scan-draft-restored")).toBeNull();
});

it("never shows one person's or one warehouse's batch to another", async () => {
  render();
  await chooseDock();
  typeTicket("FO11111111");

  cleanup();
  mocks.actorId = "actor-b";
  openPage("/th/finished-goods/scan");
  render();
  await chooseDock();
  expect(screen.queryByDisplayValue("FO11111111")).toBeNull();
  typeTicket("FO22222222");

  cleanup();
  // The warehouse store forgets this tab's choice a microtask after teardown.
  await act(async () => {});
  mocks.actorId = "actor-a";
  localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-b");
  openPage("/th/finished-goods/scan");
  render();
  await chooseDock("warehouse-b");
  expect(screen.queryByDisplayValue("FO11111111")).toBeNull();
  expect(screen.queryByDisplayValue("FO22222222")).toBeNull();

  cleanup();
  await act(async () => {});
  localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-a");
  openPage("/th/finished-goods/scan");
  render();
  expect(await screen.findByDisplayValue("FO11111111")).toBeVisible();
  expect(screen.queryByDisplayValue("FO22222222")).toBeNull();
  expect(
    Object.keys(localStorage)
      .filter((key) => key.startsWith("fg-job-scan-draft:"))
      .sort(),
  ).toEqual([DRAFT, "fg-job-scan-draft:actor-b:org:warehouse-a"]);
});

it("keeps scanning in memory when storage refuses writes, and ignores a damaged draft", async () => {
  localStorage.setItem(DRAFT, "{damaged");
  render();
  await chooseDock();
  const setItem = Storage.prototype.setItem;
  const refuse = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (this === localStorage)
        throw new DOMException("Full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  typeTicket();
  expect(stored()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  expect(await screen.findByText("Saved 1 ticket at DOCK-01")).toBeVisible();
  expect(mocks.save).toHaveBeenCalledOnce();
  refuse.mockRestore();

  typeTicket("FO22222222");
  reload();
  expect(await screen.findByDisplayValue("FO22222222")).toBeVisible();
});

it("drops a batch left longer than its retention, with its stored save IDs", async () => {
  mocks.save.mockImplementationOnce(() => new Promise(() => {}));
  render();
  await chooseDock();
  typeTicket();
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  cleanup();
  const old = JSON.parse(localStorage.getItem(DRAFT)!) as { savedAt: number };
  old.savedAt = Date.now() - JOB_SCAN_DRAFT_RETENTION_MS - 1;
  localStorage.setItem(DRAFT, JSON.stringify(old));

  openPage("/th/finished-goods/scan");
  render();
  await chooseDock();
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  expect(stored()).toBeNull();
  // A new, identical batch must not replay the expired batch's receipt.
  expect(localStorage.getItem(REQUESTS)).toBeNull();
});

it("resends a restored batch with its stored request ID, so a lost answer cannot save it twice", async () => {
  // The first answer never arrives: the page closes while the save is out.
  mocks.save.mockImplementationOnce(() => new Promise(() => {}));
  render();
  await chooseDock();
  typeTicket();
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  const first = mocks.save.mock.calls[0]![0] as { requestId: string };
  expect(Object.values(JSON.parse(localStorage.getItem(REQUESTS)!))).toContain(
    first.requestId,
  );

  reload();
  mocks.save.mockResolvedValueOnce({
    ok: true,
    requestId: "replay",
    value: { written: true, documentId: "scan-a", replayed: true },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  expect(await screen.findByText("Saved 1 ticket at DOCK-01")).toBeVisible();
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.save.mock.calls[1]![0]).toEqual(first);
  expect(stored()).toBeNull();
  expect(localStorage.getItem(REQUESTS)).toBeNull();
});

it("mints a new ID for an edited restored batch and retires the old one once saved", async () => {
  mocks.save.mockImplementationOnce(() => new Promise(() => {}));
  render();
  await chooseDock();
  typeTicket();
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  const first = mocks.save.mock.calls[0]![0] as { requestId: string };

  reload();
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "SKU-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  expect(await screen.findByText("Saved 1 ticket at DOCK-01")).toBeVisible();
  const second = mocks.save.mock.calls[1]![0] as { requestId: string };
  expect(second.requestId).not.toBe(first.requestId);
  // A later identical batch can no longer replay the first receipt.
  expect(localStorage.getItem(REQUESTS)).toBeNull();
});

it("keeps a photo that failed to upload on the device and retries it after a reload", async () => {
  vi.stubGlobal("indexedDB", {});
  mocks.beginUpload.mockRejectedValueOnce(new Error("offline"));
  render();
  await chooseDock();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit demo photo" }));
  expect(
    await screen.findByRole("button", { name: "Retry photo upload" }),
  ).toBeVisible();
  expect([...mocks.photos.keys()]).toEqual([
    `${DRAFT}|${stored()!.tickets[0]!["key"] as string}`,
  ]);
  expect(stored()!.tickets[0]).not.toHaveProperty("previewUrl");

  reload();
  mocks.beginUpload.mockResolvedValueOnce(
    querySuccess({
      status: "pending",
      method: "PUT",
      assetId: "asset-a",
      uploadUrl: "https://bucket.r2.example/org/job-tickets/asset-a",
      contentType: "image/jpeg",
    }),
  );
  mocks.finishUpload.mockResolvedValueOnce(
    querySuccess({ assetId: "asset-a" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry photo upload" }),
  );
  expect(await screen.findByText("Photo stored")).toBeVisible();
  await waitFor(() => expect(mocks.photos.size).toBe(0));
  expect(stored()!.tickets[0]).toMatchObject({
    imageAssetId: "asset-a",
    uploadState: "stored",
  });
});

it("asks for a decision on a photo that could not be kept on the device", async () => {
  mocks.beginUpload.mockRejectedValueOnce(new Error("offline"));
  render();
  await chooseDock();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit demo photo" }));
  await screen.findByRole("button", { name: "Retry photo upload" });

  // Without IndexedDB the photo stays behind; its ticket and fields come back.
  reload();
  expect(
    screen.getByText(
      "This photo is no longer available. Continue without it, or remove the ticket and take the photo again.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Retry photo upload" }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Continue without photo" }),
  );
  expect(stored()!.tickets[0]).toMatchObject({ uploadState: "omitted" });
});

it("waits for the tab lock before restoring, and leaves another tab's batch alone", async () => {
  render();
  await chooseDock();
  typeTicket("FO11111111");
  cleanup();

  type Granted = (lock: { name: string; mode: "exclusive" } | null) => unknown;
  const request = vi.fn((name: string, _options: unknown, granted: Granted) =>
    Promise.resolve(granted({ name, mode: "exclusive" })),
  );
  vi.stubGlobal("navigator", { ...navigatorStub, locks: { request } });
  render();
  expect(await screen.findByDisplayValue("FO11111111")).toBeVisible();
  expect(request).toHaveBeenCalledWith(
    `draft:${DRAFT}`,
    { ifAvailable: true },
    expect.any(Function),
  );
  cleanup();
  // The lock is released a task after the workflow unmounts.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  // Another tab holds the lock: this one starts empty and keeps to memory.
  request.mockImplementation((_name, _options, callback) =>
    Promise.resolve(callback(null)),
  );
  openPage("/th/finished-goods/scan");
  render();
  expect(
    await screen.findByText(
      "This scan is open in another tab. Tickets added here are not kept if this page closes.",
    ),
  ).toBeVisible();
  await chooseDock();
  expect(screen.queryByDisplayValue("FO11111111")).toBeNull();
  typeTicket("FO22222222");
  expect(stored()!.tickets).toEqual([
    expect.objectContaining({
      values: { factoryOrder: "FO11111111", productBarcodeText: "SKU-1" },
    }),
  ]);
});
