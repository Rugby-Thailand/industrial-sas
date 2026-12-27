import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { ComponentProps, ReactNode } from "react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GenericMutationCtx } from "convex/server";
import type { DataModel } from "../../../../convex/schema";
import { saveJobScans } from "../../../../convex/finishedGoods/jobScans";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "@tests/fixtures/convex-tenant-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import { JobScanScreen } from "./JobScanScreen";
import type * as PreparePhotoModule from "./prepareJobTicketPhoto";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  imageCodes: undefined as ((codes: string[]) => void) | undefined,
  warehouseId: "warehouse-a",
  decode: undefined as ((code: string) => void) | undefined,
  photos: undefined as ((files: File[]) => boolean | void) | undefined,
  maxPhotos: undefined as number | undefined,
}));
vi.mock("@/features/finishedGoods/BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({
    onImageCodes,
    onCode,
    feedback,
    actions,
  }: {
    onImageCodes: (codes: string[]) => void;
    onCode: (code: string) => void;
    feedback?: string;
    actions?: ReactNode;
  }) => {
    mocks.imageCodes = onImageCodes;
    mocks.decode = onCode;
    return (
      <div>
        Inventory scanner{feedback && <p role="status">{feedback}</p>}
        {actions}
      </div>
    );
  },
}));
vi.mock("@/features/finishedGoods/jobScan/LocationPicker", () => ({
  LocationPicker: ({
    onPick,
  }: {
    onPick: (location: { text: string }) => void;
  }) => <button onClick={() => onPick({ text: "Dock" })}>Pick Dock</button>,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(mocks.warehouseId),
}));
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: () => "inventory-actor",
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
vi.mock("convex/react", () => ({
  useConvex: () => ({ mutation: vi.fn(), query: vi.fn() }),
  useQuery: () => undefined,
  useMutation: getTestMutation,
  useAction: () => vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

vi.mock("./PhotoCapture", () => ({
  PhotoCapture: ({
    onSubmit,
    selection,
    feedback,
  }: {
    feedback?: string;
    onSubmit: (files: File[]) => boolean | void;
    selection: { limit: number };
  }) => {
    mocks.photos = onSubmit;
    mocks.maxPhotos = selection.limit;
    return (
      <div>
        Inventory photo panel{feedback && <p role="status">{feedback}</p>}
      </div>
    );
  },
}));
vi.mock("./prepareJobTicketPhoto", async (original) => ({
  ...(await original<typeof PreparePhotoModule>()),
  prepareJobTicketPhoto: () => Promise.reject(new Error("Bad test photo")),
}));
beforeEach(() => {
  registerTestMutation(fgRefs.saveJobScans, mocks.save);

  mocks.save.mockReset();
  window.history.replaceState(
    { appNavigationIndex: 1 },
    "",
    "/en/finished-goods/scan",
  );
  vi.spyOn(URL, "createObjectURL").mockImplementation(
    () => `blob:${crypto.randomUUID()}`,
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
function start() {
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Pick Dock" }));
}
function ticketRows() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-ticket-key]"),
  );
}
// Scope button names to the acquisition controls and the camera dialog.
function modeButton(name: string) {
  const group = screen.getByRole("group", { name: "Add job tickets by" });
  return within(group).getByRole("button", { name });
}
function finishScanning() {
  const dialog = screen.getByRole("dialog", { name: "Scan code" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
}
function scanPairs(count: number) {
  fireEvent.click(modeButton("Scan code"));
  act(() => {
    for (let i = 0; i < count; i++)
      mocks.imageCodes?.([`FO${String(i).padStart(5, "0")}`, `PRD-${i % 3}`]);
  });
}

/** Saves through the actual backend, in a world of its own. */
async function actualBackend() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  mocks.warehouseId = world.warehouses.alphaA;
  mocks.save.mockImplementation((args: unknown) =>
    world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .run((ctx) =>
        (
          saveJobScans as unknown as {
            _handler: (
              ctx: GenericMutationCtx<DataModel>,
              args: unknown,
            ) => Promise<unknown>;
          }
        )._handler(ctx as GenericMutationCtx<DataModel>, args),
      ),
  );
  return world;
}

it("INV-09 rejects the 51st ticket before save and persists the accepted 50 through the actual backend", async () => {
  const world = await actualBackend();
  start();
  scanPairs(51);
  expect(ticketRows()).toHaveLength(50);
  expect(
    screen.queryByText("Save 51 tickets", { selector: "button" }),
  ).not.toBeInTheDocument();
  finishScanning();
  expect(
    screen.getByText("Save 50 tickets", { selector: "button" }),
  ).toBeEnabled();
  fireEvent.click(screen.getByText("Save 50 tickets", { selector: "button" }));
  // The save also writes ~1,250 search postings, which convex-test takes
  // seconds to apply (184 ms on the real backend): wait for it, not 1 s.
  await waitFor(
    () => expect(screen.getByText("Saved 50 tickets at Dock")).toBeVisible(),
    { timeout: 15_000 },
  );
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(
    await world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toHaveLength(50);
}, 40000);

it("names the ticket whose job is on pallets and saves nothing", async () => {
  const world = await actualBackend();
  await insertPackJob(world, "FO00001");
  start();
  scanPairs(3);
  finishScanning();
  fireEvent.click(screen.getByText("Save 3 tickets", { selector: "button" }));
  expect(
    await screen.findByText(
      "Ticket 2: job FO00001 is on pallets, so it has no paper ticket. Remove this ticket, then save.",
      {},
      { timeout: 15_000 },
    ),
  ).toBeVisible();
  expect(ticketRows()).toHaveLength(3);
  expect(
    await world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toEqual([]);
}, 40000);

it("caps manual additions and permits completing an existing 50th ticket with a single barcode", () => {
  start();
  fireEvent.click(modeButton("Manual"));
  fireEvent.click(modeButton("Scan code"));
  act(() => {
    for (let i = 0; i < 49; i++)
      mocks.imageCodes?.([`FO${String(i).padStart(5, "0")}`, `PRODUCT-${i}`]);
    mocks.decode?.("FO99999");
    mocks.decode?.("LAST-PRODUCT");
    mocks.decode?.("FO88888");
  });
  expect(ticketRows()).toHaveLength(50);
  expect(
    within(ticketRows().at(-1)!).getByLabelText(/Product barcode/, {
      selector: "input",
    }),
  ).toHaveValue("LAST-PRODUCT");
  expect(screen.getByText(/This group holds up to 50 tickets/)).toBeVisible();
  finishScanning();
  expect(modeButton("Manual")).toBeDisabled();
  expect(ticketRows()).toHaveLength(50);
  expect(
    screen.getByText("Save 50 tickets", { selector: "button" }),
  ).toBeEnabled();
}, 20000);

it("rejects an oversized multi-code image atomically without keeping only part of its tickets", () => {
  start();
  scanPairs(49);
  act(() => mocks.imageCodes?.(["FO60000", "FO60001", "NEW-A", "NEW-B"]));
  expect(ticketRows()).toHaveLength(49);
  expect(screen.queryByDisplayValue("FO60000")).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue("FO60001")).not.toBeInTheDocument();
}, 20000);

it("caps repeated photo groups and leaves an oversized group in its panel for correction", async () => {
  start();
  const files = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => new File(["photo"], `ticket-${i}.jpg`, { type: "image/jpeg" }),
    );
  for (let i = 0; i < 2; i++) {
    fireEvent.click(modeButton("Photo AI"));
    act(() => {
      expect(mocks.photos?.(files(20))).toBe(true);
    });
  }
  await waitFor(() => expect(ticketRows()).toHaveLength(40));
  fireEvent.click(modeButton("Photo AI"));
  expect(mocks.maxPhotos).toBe(10);
  act(() => {
    expect(mocks.photos?.(files(11))).toBe(false);
  });
  expect(screen.getByText("Inventory photo panel")).toBeVisible();
  expect(screen.getByText(/This group holds up to 50 tickets/)).toBeVisible();
  expect(ticketRows()).toHaveLength(40);
  expect(mocks.save).not.toHaveBeenCalled();
}, 20000);

it("saves a ticket acquired just before submit without silently dropping it from an older render", async () => {
  mocks.save.mockResolvedValue({
    ok: true,
    requestId: "save",
    value: { written: true, replayed: false, documentId: "scan" },
  });
  start();
  scanPairs(49);
  const submit = screen.getByText("Save 49 tickets", { selector: "button" });
  act(() => {
    mocks.imageCodes?.(["FO99999", "LAST-PRODUCT"]);
    fireEvent.click(submit);
  });
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]?.[0].items).toHaveLength(50);
  expect(await screen.findByText("Saved 50 tickets at Dock")).toBeVisible();
}, 20000);
