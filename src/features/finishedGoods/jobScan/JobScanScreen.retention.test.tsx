import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { writeFailure } from "@tests/fixtures/finished-goods-ui";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { WorkspaceProvider } from "@/components/providers/WorkspaceProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { trackAppHistory } from "@/lib/browser/appHistory";
import {
  WAREHOUSE_STORAGE_KEY,
  readStoredWarehouse,
} from "@/lib/workspace/warehouseStore";
import { chooseOption } from "@tests/fixtures/select-control";
import type * as BarcodeImage from "../barcodeImage";
import { JobScanScreen } from "./JobScanScreen";

// Caller regressions for unsent Job ticket work (FG-UX-02, FG-UX-03, FG-UX-05).
// The real JobScanScreen, PhotoCapture, BarcodeCameraBox, BarcodeImagePicker,
// QueryGate, WorkspaceProvider, warehouse store and navigation guard run here.
// Only camera hardware, the image decoder and Convex transport are substituted.

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  decode: vi.fn<(...args: unknown[]) => Promise<string[]>>(),
  camera: undefined as ((code: string) => void) | undefined,
  locations: [] as string[],
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery_experimental: () => ({
    status: "success",
    data: {
      ok: true,
      value: {
        organization: { id: "org", name: "Company" },
        warehouses: [
          { id: "warehouse-a", code: "A", name: "Warehouse A" },
          { id: "warehouse-b", code: "B", name: "Warehouse B" },
        ],
        navigationPermissions: [],
        complete: true,
      },
    },
  }),
  useMutation: () => mocks.save,
  useAction: () => vi.fn(),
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
vi.mock("@/hooks/useDraftKey", () => ({ useDraftKey: () => "actor-a" }));
vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => true }));
vi.mock("@/lib/uploadthing", () => ({
  useUploadThing: () => ({ startUpload: vi.fn() }),
}));
vi.mock("./playShutterSound", () => ({
  createShutterSound: () => ({
    prime: vi.fn(),
    play: vi.fn(),
    dispose: vi.fn(),
  }),
}));
vi.mock("./LocationPicker", () => ({
  LocationPicker: ({
    warehouseId,
    onPick,
  }: {
    warehouseId: string;
    onPick: (location: { text: string; name?: string }) => void;
  }) => (
    mocks.locations.push(warehouseId),
    (
      <button
        onClick={() => onPick({ text: "DOCK-01", name: "Dock staging area" })}
      >
        Choose dock in {warehouseId}
      </button>
    )
  ),
}));
vi.mock("../useBarcodeCamera", () => ({
  useBarcodeCamera: ({ onCode }: { onCode: (code: string) => void }) => {
    mocks.camera = onCode;
    return {
      videoRef: { current: null },
      state: "ACTIVE",
      error: undefined,
      torchAvailable: false,
      torchOn: false,
      toggleTorch: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  },
}));
vi.mock("../barcodeImage", async (original) => ({
  ...(await original<typeof BarcodeImage>()),
  readBarcodeImage: (...args: unknown[]) =>
    mocks.decode(...args).then((codes) => ({
      codes,
      reviewRequired: false,
      attempts: 1,
      elapsedMs: 1,
    })),
}));

let release: () => void;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-a");
  mocks.save.mockReset();
  mocks.decode.mockReset();
  mocks.camera = undefined;
  mocks.locations.length = 0;
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods?view=list#units",
  );
  release = trackAppHistory();
  window.history.pushState({}, "", "/th/finished-goods/scan?source=qa#tickets");
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi
        .fn()
        .mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  let url = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:qa-${url++}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  release();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function start(locale: "en" | "th" = "en") {
  renderWithIntl(
    <WorkspaceProvider>
      <NavigationGuardProvider>
        <JobScanScreen />
      </NavigationGuardProvider>
    </WorkspaceProvider>,
    { locale, workspace: false },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Choose dock in warehouse-a" }),
  );
}
function collectPhotos(count: number) {
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: {
        files: Array.from(
          { length: count },
          (_, index) =>
            new File([`ticket-${index}`], `ticket-${index}.jpg`, {
              type: "image/jpeg",
            }),
        ),
      },
    },
  );
  expect(screen.getByText(`${count} / 20 photos`)).toBeVisible();
}
function typeTicket() {
  fireEvent.click(screen.getByRole("button", { name: "Add ticket" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO69070073" },
  });
}
function otherTab(warehouseId: string) {
  act(() => {
    localStorage.setItem(WAREHOUSE_STORAGE_KEY, warehouseId);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: WAREHOUSE_STORAGE_KEY,
        newValue: warehouseId,
        storageArea: localStorage,
      }),
    );
  });
}
async function chooseImageCodes(codes: string[]) {
  mocks.decode.mockResolvedValueOnce(codes);
  const inputs = document.querySelectorAll<HTMLInputElement>(
    'input[type="file"][aria-label="Choose image"]',
  );
  expect(inputs).toHaveLength(1);
  const input = inputs[0]!;
  expect(input).toBeInstanceOf(HTMLInputElement);
  expect(input.type).toBe("file");
  expect(input).toHaveAttribute("aria-label", "Choose image");
  expect(input).toHaveAttribute("hidden");
  expect(input).toBeEnabled();
  const picker = input.parentElement!;
  fireEvent.change(input, {
    target: {
      files: [new File(["photo"], "ticket.webp", { type: "image/webp" })],
    },
  });
  const accept = await within(picker).findByText(/^Use [12] codes?$/, {
    selector: "button",
  });
  expect(accept.tagName).toBe("BUTTON");
  expect(accept).toHaveAccessibleName(/^Use [12] codes?$/);
  expect(accept).toBeVisible();
  expect(accept).toBeEnabled();
  fireEvent.click(accept);
}

it("asks before leaving with collected photos that were not sent to AI, and Keep editing retains them", () => {
  start();
  collectPhotos(2);
  // No ticket exists yet: the photo collection is the only unsent work.
  expect(screen.queryByRole("textbox", { name: /Job No\./ })).toBeNull();
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(leave).not.toHaveBeenCalled();
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Read with AI (2)" }),
  ).toBeEnabled();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it("retains unsent photos when switching to Scan code and back to Photo AI", () => {
  start();
  collectPhotos(2);
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  expect(screen.queryByText("2 / 20 photos")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it("native Back closes Photo AI and then the ticket step without discarding unsent photos for the same location choice", async () => {
  start();
  await waitFor(() => expect(window.location.search).toContain("jobScanStep"));
  collectPhotos(1);
  await waitFor(() => expect(window.location.search).toContain("overlay"));
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Photo AI" })).toHaveAttribute(
      "aria-expanded",
      "false",
    ),
  );
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose dock in warehouse-a" });
  expect(window.location.pathname).toBe("/th/finished-goods/scan");
  expect(window.location.search).toBe("?source=qa");
  expect(window.location.hash).toBe("#tickets");
  // Returning to the location question is an earlier step, not a departure.
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Choose dock in warehouse-a" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Photo AI" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("keeps ticket image help open through accepted scans and Undo without adding history", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  await waitFor(() => expect(window.location.search).toContain("overlay"));
  // The first dirty ticket legitimately arms the existing draft guard.
  await act(async () => mocks.camera!("FO11111111"));
  const href = window.location.href;
  const length = window.history.length;
  const summary = screen.getByText("Image info");
  const details = summary.closest("details")!;
  const picker = screen.getByLabelText("Choose image", { selector: "input" });
  fireEvent.click(summary);
  expect(details.open).toBe(true);
  expect(
    within(details).getByText("On-device read · no AI or upload"),
  ).toBeVisible();
  expect(
    within(details).getByText("JPEG, PNG or WebP, up to 25 MB."),
  ).toBeVisible();
  act(() => mocks.camera!("PRODUCT-1"));
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO11111111",
  );
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "PRODUCT-1",
  );
  expect(screen.getByText("Added via: Barcode")).toBeVisible();
  expect(
    screen.getByText("Latest → ticket #1 · Product barcode read"),
  ).toBeVisible();
  expect(screen.getByText("Image info").closest("details")).toBe(details);
  expect(details.open).toBe(true);
  expect(screen.getByLabelText("Choose image", { selector: "input" })).toBe(
    picker,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Undo last scan (ticket #1)" }),
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO11111111",
  );
  expect(screen.getByRole("textbox", { name: /Product barcode/ })).toHaveValue(
    "",
  );
  expect(details.open).toBe(true);
  expect(window.location.href).toBe(href);
  expect(window.history.length).toBe(length);
  chooseOption("Unit type", "Package / box");
  expect(screen.getByRole("combobox", { name: "Unit type" })).toHaveTextContent(
    "Package / box",
  );
  expect(screen.getByText("Image info").closest("details")).toBe(details);
  expect(details.open).toBe(true);
  expect(window.location.href).toBe(href);
  expect(window.history.length).toBe(length);
  expect(mocks.save).not.toHaveBeenCalled();
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByText("Image info")).not.toBeInTheDocument(),
  );
  expect(window.location.search).toBe("?source=qa&jobScanStep=1");
  expect(window.location.hash).toBe("#tickets");
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO11111111",
  );
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose dock in warehouse-a" });
  expect(window.location.search).toBe("?source=qa");
  expect(window.location.hash).toBe("#tickets");
});

it("announces the 50-ticket refusal and a successful read on the barcode image path", async () => {
  function expectAllFiftyTickets() {
    const inputs = Array.from(document.querySelectorAll("label"))
      .filter(
        (label) =>
          label.textContent?.replace(/\s+/g, " ").trim() === "Job No. *",
      )
      .map((label) => {
        expect(label.control).toBeInstanceOf(HTMLInputElement);
        expect(label.control?.id).toBe(label.htmlFor);
        return label.control!;
      });
    expect(new Set(inputs).size).toBe(50);
    expect(inputs).toHaveLength(50);
    for (const input of inputs) {
      expect(input).toBeInstanceOf(HTMLInputElement);
      expect(input).toHaveProperty("type", "text");
      expect(input).toHaveAccessibleName("Job No.");
    }
  }
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  await chooseImageCodes(["FO00001", "PRODUCT-1"]);
  expect(await screen.findByText(/Latest → ticket #1/)).toBeVisible();
  // Fill the group through the live camera, then return to an image.
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  act(() => {
    for (let index = 2; index <= 50; index++) {
      mocks.camera!(`FO${String(index).padStart(5, "0")}`);
      mocks.camera!(`PRODUCT-${index}`);
    }
  });
  expectAllFiftyTickets();
  await chooseImageCodes(["FO99999", "PRODUCT-LAST"]);
  expect(
    await screen.findByText(/This group holds up to 50 tickets/),
  ).toBeVisible();
  expectAllFiftyTickets();
  expect(screen.queryByDisplayValue("FO99999")).not.toBeInTheDocument();
}, 30000);

it("keeps unsent tickets in their warehouse when another tab switches warehouse until discarding is approved", async () => {
  start();
  typeTicket();
  otherTab("warehouse-b");
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(readStoredWarehouse()).toBe("warehouse-a");
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(mocks.locations).not.toContain("warehouse-b");

  otherTab("warehouse-b");
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await screen.findByRole("button", { name: "Choose dock in warehouse-b" });
  expect(readStoredWarehouse()).toBe("warehouse-b");
  expect(screen.queryByDisplayValue("FO69070073")).not.toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("protects a photo-only collection from a cross-tab warehouse switch", () => {
  start();
  collectPhotos(1);
  otherTab("warehouse-b");
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(readStoredWarehouse()).toBe("warehouse-a");
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
});

it.each([
  ["FO12345678", "บาร์โค้ดสินค้า", "PRODUCT-TH"],
  ["PRODUCT-TH", "เลขที่ Job", "FO12345678"],
])(
  "names the actual next Thai field after reading %s",
  (first, missing, second) => {
    start("th");
    fireEvent.click(screen.getByRole("button", { name: "สแกนหรือใช้ภาพ" }));
    act(() => mocks.camera!(first));
    expect(
      screen.getByText(`ถัดไป: สแกน${missing} ของใบ Job #1`),
    ).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: new RegExp(missing) }),
    ).toHaveAccessibleDescription(`กรอกหรือสแกน${missing}`);
    act(() => mocks.camera!(second));
    expect(
      screen.queryByText(`ถัดไป: สแกน${missing} ของใบ Job #1`),
    ).not.toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it("shows above the camera which ticket each scan filled, even an older one, and keeps its result visible while the camera is paused", async () => {
  start();
  // Ticket #1 lacks its Job No.; ticket #2 is complete and newer.
  fireEvent.click(screen.getByRole("button", { name: "Add ticket" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "OLD-SKU" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add ticket" }));
  fireEvent.change(screen.getAllByRole("textbox", { name: /Job No\./ })[1]!, {
    target: { value: "FO11111111" },
  });
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[1]!,
    { target: { value: "NEW-SKU" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  const progress = screen.getByText("Waiting for a code").closest("div")!;
  expect(progress).toHaveAttribute("role", "status");
  expect(progress).toHaveAttribute("aria-live", "polite");
  expect(progress).toHaveTextContent("Next: scan Job No. for ticket #1");

  act(() => mocks.camera!("FOM6909081"));
  expect(progress).toHaveTextContent("Latest → ticket #1 · Job No. read");
  expect(progress).not.toHaveTextContent("FOM6909081");
  expect(progress).not.toHaveTextContent("OLD-SKU");
  expect(progress).toHaveTextContent(/Job No\.done/);
  expect(progress).toHaveTextContent(/Product barcodedone/);
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[0],
  ).toHaveValue("OLD-SKU");
  expect(progress).toHaveTextContent("All tickets complete");
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[0]).toHaveValue(
    "FOM6909081",
  );

  act(() => mocks.camera!("PRODUCT-3"));
  expect(progress).toHaveTextContent(
    "Latest → ticket #3 · Product barcode PRODUCT-3",
  );
  expect(progress).toHaveTextContent("Job No.missing");
  expect(progress).toHaveTextContent("Next: scan Job No. for ticket #3");

  // An image pair stops the camera; its result and progress stay visible.
  await chooseImageCodes(["PRODUCT-3", "FO22222222"]);
  expect(
    await screen.findByText("Latest → ticket #3 · Job No. read"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Start camera" })).toBeVisible();
  expect(progress).toHaveTextContent("Latest → ticket #3 · Job No. read");
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[2]).toHaveValue(
    "FO22222222",
  );
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[2],
  ).toHaveValue("PRODUCT-3");
  expect(progress).toHaveTextContent("All tickets complete");
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(3);

  // The pair confirms an existing Job No. and fills only its product code.
  fireEvent.click(screen.getByRole("button", { name: "Add ticket" }));
  fireEvent.change(screen.getAllByRole("textbox", { name: /Job No\./ })[3]!, {
    target: { value: "FO33333333" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  await chooseImageCodes(["PRODUCT-4", "FO33333333"]);
  expect(
    screen.getByText("Latest → ticket #4 · Product barcode read"),
  ).toBeVisible();
  expect(screen.getByText("All tickets complete")).toBeVisible();
});

it("undoes the latest scan with the camera still open, skips the undone code until another is written, and the next Back still closes the scanner", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  await waitFor(() => expect(window.location.search).toContain("overlay"));
  act(() => mocks.camera!("FO11111111"));
  act(() => mocks.camera!("PRODUCT-1"));
  // A neighbouring pallet's Job No. starts an unwanted ticket #2.
  act(() => mocks.camera!("FO99999999"));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(2);

  fireEvent.click(
    screen.getByRole("button", { name: "Undo last scan (ticket #2)" }),
  );
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(1);
  expect(
    screen.getByText(
      "Undid the last scan on ticket #2. Move the camera off that code.",
    ),
  ).toBeVisible();
  // Undo is one step and leaves the camera running in the same panel.
  expect(screen.queryByRole("button", { name: /Undo last scan/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Close scanner" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  expect(screen.queryByRole("button", { name: "Start camera" })).toBeNull();

  // The label still in view is not re-added by the continuous camera.
  act(() => mocks.camera!("FO99999999"));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(1);
  expect(
    screen.getByText(
      "Skipped the code you just undid. Scan a different code first to add it again.",
    ),
  ).toBeVisible();

  // After a different code, the same Job No. is accepted again.
  act(() => mocks.camera!("PRODUCT-2"));
  act(() => mocks.camera!("FO99999999"));
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[1]).toHaveValue(
    "FO99999999",
  );

  // Undo clears a code written into an existing ticket without removing it.
  fireEvent.click(
    screen.getByRole("button", { name: "Undo last scan (ticket #2)" }),
  );
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })[1]).toHaveValue(
    "",
  );
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[1],
  ).toHaveValue("PRODUCT-2");

  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Scan or image" }),
    ).toHaveAttribute("aria-expanded", "false"),
  );
  expect(screen.getAllByRole("textbox", { name: /Job No\./ })).toHaveLength(2);
  expect(window.location.pathname).toBe("/th/finished-goods/scan");
});

it("offers no undo after a ticket is changed by hand, so a typed edit is never reverted", () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  act(() => mocks.camera!("FO11111111"));
  expect(
    screen.getByRole("button", { name: "Undo last scan (ticket #1)" }),
  ).toBeVisible();
  chooseOption("Unit type", "Package / box");
  expect(screen.queryByRole("button", { name: /Undo last scan/ })).toBeNull();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO11111111",
  );
});

it("names the incomplete tickets in the save blocker and jumps to the first one", () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  start();
  for (const job of ["FO11111111", "FO22222222", "FO33333333"]) {
    fireEvent.click(screen.getByRole("button", { name: "Add ticket" }));
    fireEvent.change(
      screen.getAllByRole("textbox", { name: /Job No\./ }).at(-1)!,
      { target: { value: job } },
    );
  }
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[0]!,
    { target: { value: "SKU-1" } },
  );
  expect(
    screen.getByText("Ticket #2 needs: Product barcode · Also incomplete: 3."),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: /^Save/ })).toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Go to ticket #2" }));
  const second = screen.getAllByRole("textbox", {
    name: /Product barcode/,
  })[1]!;
  expect(second).toHaveFocus();
  expect(scroll).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });

  // Completing ticket 2 moves the blocker to ticket 3.
  fireEvent.change(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[1]!,
    { target: { value: "SKU-2" } },
  );
  expect(screen.getByText("Ticket #3 needs: Product barcode")).toBeVisible();
  expect(screen.getByRole("button", { name: "Go to ticket #3" })).toBeVisible();
  const matchMedia = window.matchMedia;
  const preference = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => {
      const result = matchMedia(query);
      return query === "(prefers-reduced-motion: reduce)"
        ? { ...result, matches: true }
        : result;
    });
  fireEvent.click(screen.getByRole("button", { name: "Go to ticket #3" }));
  expect(
    screen.getAllByRole("textbox", { name: /Product barcode/ })[2],
  ).toHaveFocus();
  expect(scroll).toHaveBeenLastCalledWith({
    behavior: "instant",
    block: "center",
  });
  preference.mockRestore();
});

it("real guard retains tickets through camera Back, workflow Back and Forward before protecting departure", async () => {
  start();
  typeTicket();
  fireEvent.click(screen.getByRole("button", { name: "Scan or image" }));
  act(() => window.history.back());
  await waitFor(() => expect(window.location.search).not.toContain("overlay"));
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose dock in warehouse-a" });
  expect(window.location.search + window.location.hash).toBe(
    "?source=qa#tickets",
  );
  act(() => window.history.forward());
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
      "FO69070073",
    ),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.back());
  await screen.findByRole("button", { name: "Choose dock in warehouse-a" });
  act(() => window.history.back());
  await screen.findByRole("dialog");
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/th/finished-goods/scan?source=qa#tickets"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  act(() => window.history.forward());
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
      "FO69070073",
    ),
  );
  expect(mocks.save).not.toHaveBeenCalled();
});

it("location details preserve the ticket and add no history entry before Back to the location question", async () => {
  start();
  typeTicket();
  await waitFor(() => expect(window.location.search).toContain("jobScanStep"));
  const href = window.location.href;
  const length = window.history.length;
  const details = screen
    .getByLabelText("Location details for DOCK-01")
    .closest("details")!;
  expect(screen.getByText("Dock staging area")).not.toBeVisible();
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(screen.getByText("Dock staging area")).toBeVisible();
  details.open = false;
  fireEvent(details, new Event("toggle"));
  expect(screen.getByText("Dock staging area")).not.toBeVisible();
  expect(window.location.href).toBe(href);
  expect(window.history.length).toBe(length);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await screen.findByRole("button", { name: "Choose dock in warehouse-a" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Choose dock in warehouse-a" }),
  );
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each([
  {
    locale: "en" as const,
    manual: "Add ticket",
    photo: "Photo AI",
    choosePhotos: "Choose photos",
    remove: "Remove",
    removePhoto: "Remove photo 1",
    keep: "Keep editing",
    title: "Discard changes?",
    tickets:
      "This draft contains 2 job tickets. Discard this draft, or keep editing.",
    ticket:
      "This draft contains 1 job ticket. Discard this draft, or keep editing.",
    both: "This draft contains 1 job ticket and 2 selected photos. Discard this draft, or keep editing.",
    photos:
      "This draft contains 2 selected photos. Discard this draft, or keep editing.",
    onePhoto:
      "This draft contains 1 selected photo. Discard this draft, or keep editing.",
  },
  {
    locale: "th" as const,
    manual: "เพิ่มใบ Job",
    photo: "ถ่ายรูป AI",
    choosePhotos: "เลือกรูป",
    remove: "ลบ",
    removePhoto: "ลบรูปที่ 1",
    keep: "แก้ไขต่อ",
    title: "ละทิ้งการเปลี่ยนแปลง?",
    tickets: "ร่างนี้มีใบ Job 2 ใบ เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
    ticket: "ร่างนี้มีใบ Job 1 ใบ เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
    both: "ร่างนี้มีใบ Job 1 ใบและรูปที่เลือก 2 รูป เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
    photos: "ร่างนี้มีรูปที่เลือก 2 รูป เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
    onePhoto: "ร่างนี้มีรูปที่เลือก 1 รูป เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
  },
])(
  "describes the actual $locale ticket and photo draft as counts change and zero clauses disappear",
  async (copy) => {
    start(copy.locale);
    const leave = vi.fn();
    const inspectAndKeep = (description: string) => {
      act(() => guardedNavigate(leave));
      expect(
        screen.getByRole("dialog", { name: copy.title }),
      ).toHaveAccessibleDescription(description);
      fireEvent.click(screen.getByRole("button", { name: copy.keep }));
      expect(leave).not.toHaveBeenCalled();
    };
    fireEvent.click(screen.getByRole("button", { name: copy.manual }));
    fireEvent.click(screen.getByRole("button", { name: copy.manual }));
    inspectAndKeep(copy.tickets);
    fireEvent.click(screen.getByRole("button", { name: `${copy.remove} #2` }));
    inspectAndKeep(copy.ticket);
    fireEvent.click(screen.getByRole("button", { name: copy.photo }));
    fireEvent.change(
      screen.getByLabelText(copy.choosePhotos, { selector: "input" }),
      {
        target: {
          files: [
            new File(["a"], "a.jpg", { type: "image/jpeg" }),
            new File(["b"], "b.jpg", { type: "image/jpeg" }),
          ],
        },
      },
    );
    inspectAndKeep(copy.both);
    fireEvent.click(screen.getByRole("button", { name: `${copy.remove} #1` }));
    inspectAndKeep(copy.photos);
    fireEvent.click(screen.getByRole("button", { name: copy.removePhoto }));
    inspectAndKeep(copy.onePhoto);
    fireEvent.click(screen.getByRole("button", { name: copy.removePhoto }));
    act(() => guardedNavigate(leave));
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
    expect(
      screen.queryByRole("dialog", { name: copy.title }),
    ).not.toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  },
);

it("keeps the contextual intake draft protected while its real caller save is pending", async () => {
  let finish!: (result: ReturnType<typeof writeFailure>) => void;
  mocks.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  start();
  typeTicket();
  fireEvent.change(screen.getByRole("textbox", { name: "Product barcode" }), {
    target: { value: "SKU-A" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save 1 ticket" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(screen.getByTestId("navigation-guard-pending")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();
  expect(leave).not.toHaveBeenCalled();
  await act(async () => finish(writeFailure("DENIED")));
  await waitFor(() =>
    expect(
      screen.queryByTestId("navigation-guard-pending"),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toHaveAccessibleDescription(
    "This draft contains 1 job ticket. Discard this draft, or keep editing.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO69070073",
  );
  expect(leave).not.toHaveBeenCalled();
});
