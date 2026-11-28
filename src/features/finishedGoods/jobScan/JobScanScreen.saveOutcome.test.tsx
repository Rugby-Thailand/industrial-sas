import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { ComponentProps } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "../../../../convex/_generated/api";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { JobScanScreen } from "./JobScanScreen";

// Every write goes through the registered Convex functions (validators
// included); the draft read republishes after each one, as it would live.
const live = vi.hoisted(() => ({
  draft: undefined as unknown,
  listeners: new Set<() => void>(),
  warehouseId: "",
  location: { text: "Dock" } as Record<string, unknown>,
}));
vi.mock("convex/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const { getFunctionName } = await import("convex/server");
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  return {
    useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
      useSyncExternalStore(
        (listener) => {
          live.listeners.add(listener);
          return () => live.listeners.delete(listener);
        },
        () =>
          getFunctionName(ref).endsWith(":readJobScanDraft")
            ? live.draft
            : undefined,
      ),
    useMutation: getTestMutation,
    useAction: () => vi.fn(),
  };
});
vi.mock("@/features/finishedGoods/jobScan/LocationPicker", () => ({
  LocationPicker: ({
    onPick,
  }: {
    onPick: (location: Record<string, unknown>) => void;
  }) => <button onClick={() => onPick(live.location)}>Pick location</button>,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => unknown }) =>
    children(live.warehouseId),
}));
vi.mock("@/hooks/useDraftKey", () => ({
  useDraftKey: () => "inventory-actor",
}));
vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => true }));
vi.mock("@/lib/uploadthing", () => ({
  useUploadThing: () => ({ startUpload: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({ __NA: true }, "", "/en/finished-goods/scan");
});

async function connect(options: {
  loseFirstResponse: boolean;
  signedOut?: boolean;
}) {
  const world: ConvexTenantWorld = await createConvexTenantWorld({
    "../convex/finishedGoods/jobScans.ts": () =>
      import("../../../../convex/finishedGoods/jobScans"),
    "../convex/finishedGoods/jobScanDrafts.ts": () =>
      import("../../../../convex/finishedGoods/jobScanDrafts"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  await world.t.mutation(
    internal.finishedGoods.jobScanDrafts.setJobScanDraftRetention,
    { orgId: world.orgA, minutes: 60 },
  );
  const actor = world.t.withIdentity(identity);
  const warehouseId = world.warehouses.alphaA;
  live.warehouseId = warehouseId;
  const refresh = async () => {
    live.draft = await actor.query(
      api.finishedGoods.jobScanDrafts.readJobScanDraft,
      { warehouseId },
    );
    act(() => live.listeners.forEach((listener) => listener()));
  };
  registerTestMutation(fgRefs.writeJobScanDraft, async (args: never) => {
    const result = await actor.mutation(
      api.finishedGoods.jobScanDrafts.writeJobScanDraft,
      args,
    );
    await refresh();
    return result;
  });
  registerTestMutation(fgRefs.discardJobScanDraft, async (args: never) => {
    const result = await actor.mutation(
      api.finishedGoods.jobScanDrafts.discardJobScanDraftAt,
      args,
    );
    await refresh();
    return result;
  });
  const saves: unknown[] = [];
  const commands: { requestId: string }[] = [];
  registerTestMutation(fgRefs.saveJobScans, async (args: never) => {
    commands.push(args);
    // Signed out: the registered mutation throws ANONYMOUS before any write.
    const result = await (options.signedOut ? world.t : actor).mutation(
      api.finishedGoods.jobScans.saveJobScans,
      args,
    );
    saves.push(result);
    await refresh();
    if (options.loseFirstResponse && saves.length === 1)
      throw new Error("Connection lost");
    return result;
  });
  await refresh();
  const scans = () =>
    world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect());
  return { world, actor, saves, commands, scans, refresh };
}

function addManualTicket() {
  fireEvent.click(screen.getByRole("button", { name: "Pick location" }));
  fireEvent.click(screen.getByRole("button", { name: "Add manually" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Job No\./ }), {
    target: { value: "FO77001" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Product barcode/ }), {
    target: { value: "PRODUCT-77" },
  });
}
const saveButton = () =>
  screen.getByText(/^Save 1 ticket/, { selector: "button" });

it("a save with a lost response locks its group until the exact retry, so an edit cannot save the ticket twice", async () => {
  live.location = { text: "Dock" };
  const { saves, scans } = await connect({ loseFirstResponse: true });
  const user = userEvent.setup();
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  addManualTicket();
  fireEvent.click(saveButton());
  await waitFor(() => expect(saves).toHaveLength(1));
  await waitFor(() => expect(saveButton()).toBeEnabled());
  expect(await scans()).toHaveLength(1);

  // The outcome is unknown: the operator cannot change the group.
  const product = screen.getByRole("textbox", { name: /Product barcode/ });
  expect(product).toBeDisabled();
  await user.type(product, "8");
  expect(product).toHaveValue("PRODUCT-77");

  // The exact retry replays the committed command.
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Saved 1 ticket" }),
    ).toBeVisible(),
  );
  expect(saves).toHaveLength(2);
  expect(saves[1]).toMatchObject({
    ok: true,
    value: { written: true, replayed: true },
  });
  expect(await scans()).toHaveLength(1);
}, 40_000);

it("a definitely refused save releases the autosave hold, so its unsaved tickets survive a remount", async () => {
  const { world, saves, scans } = await connect({ loseFirstResponse: false });
  const locationId = await world.t.run(async (ctx) => {
    const id = await ctx.db.insert("locations", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code: "GONE-01",
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    // Removed after the operator picked it: the save is refused.
    await ctx.db.delete(id);
    return id;
  });
  live.location = { text: "GONE-01", code: "GONE-01", locationId };
  const view = renderWithIntl(<JobScanScreen />, { locale: "en" });
  addManualTicket();
  fireEvent.click(saveButton());
  await waitFor(() => expect(saves).toHaveLength(1));
  expect(saves[0]).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "LOCATION_UNAVAILABLE" } },
  });
  expect(await scans()).toHaveLength(0);
  // The answer is definite: the group is editable and autosave resumes.
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: /Product barcode/ }),
    ).toBeEnabled(),
  );
  await waitFor(
    () =>
      expect(live.draft).toMatchObject({
        ok: true,
        value: {
          draft: { tickets: [{ values: { factoryOrder: "FO77001" } }] },
        },
      }),
    { timeout: 5_000 },
  );
  view.unmount();
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  expect(
    await screen.findByText(/1 unsaved ticket/, { exact: false }),
  ).toBeVisible();
}, 40_000);

const receiptOf = (link: HTMLElement) =>
  JSON.parse(
    new URL(link.getAttribute("href")!, "http://x").searchParams.get("scans")!,
  ).receipt;

it("two tabs: a restored draft another tab already saved shows as saved, never a second row", async () => {
  live.location = { text: "Dock" };
  const { actor, world, saves, scans, refresh } = await connect({
    loseFirstResponse: false,
  });
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  addManualTicket();
  await waitFor(
    () =>
      expect(live.draft).toMatchObject({
        value: {
          draft: { tickets: [{ values: { factoryOrder: "FO77001" } }] },
        },
      }),
    { timeout: 5_000 },
  );
  const stored = (live.draft as { value: { draft: Record<string, unknown> } })
    .value.draft;
  // The other tab restored the same generation and committed it.
  await actor.mutation(api.finishedGoods.jobScans.saveJobScans, {
    warehouseId: world.warehouses.alphaA,
    requestId: "other-tab-save",
    locationText: "Dock",
    items: [
      {
        factoryOrder: "FO77001",
        productBarcodeText: "PRODUCT-77",
        source: "MANUAL",
      },
    ],
    clearDraftGeneration: stored["generation"] as string,
    clearDraftVersion: stored["version"] as number,
    clearDraftTab: "other-tab",
  });
  await refresh();
  fireEvent.click(saveButton());
  expect(
    await screen.findByRole("heading", { name: "Already saved" }),
  ).toBeVisible();
  expect(saves[0]).toMatchObject({
    value: { written: false, error: { code: "DRAFT_ALREADY_SAVED" } },
  });
  const link = screen.getByRole("link", { name: "View the saved records" });
  expect(receiptOf(link)).toBe("other-tab-save");
  // Closed: nothing to edit or save again.
  expect(
    screen.queryByRole("textbox", { name: /Product barcode/ }),
  ).not.toBeInTheDocument();
  expect(await scans()).toHaveLength(1);
}, 40_000);

it("an exact retry after the replay window keeps the committed group closed", async () => {
  live.location = { text: "Dock" };
  const { world, saves, commands, scans } = await connect({
    loseFirstResponse: true,
  });
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  addManualTicket();
  fireEvent.click(saveButton());
  await waitFor(() => expect(saves).toHaveLength(1));
  await waitFor(() => expect(saveButton()).toBeEnabled());
  // The 30-day replay record expires; only the durable receipt remains.
  await world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("idempotencyRecords").collect())
      await ctx.db.patch(row._id, { expiresAt: 1 });
  });
  fireEvent.click(saveButton());
  expect(
    await screen.findByRole("heading", { name: "Already saved" }),
  ).toBeVisible();
  expect(saves[1]).toMatchObject({
    value: { written: false, error: { code: "REQUEST_IDENTITY_REUSED" } },
  });
  expect(commands[1]!.requestId).toBe(commands[0]!.requestId);
  expect(
    receiptOf(screen.getByRole("link", { name: "View the saved records" })),
  ).toBe(commands[0]!.requestId);
  expect(
    screen.queryByRole("textbox", { name: /Product barcode/ }),
  ).not.toBeInTheDocument();
  expect(await scans()).toHaveLength(1);
}, 40_000);

it("a thrown ANONYMOUS answer is definite: the group unlocks and its tickets survive a remount", async () => {
  live.location = { text: "Dock" };
  const { commands, scans } = await connect({
    loseFirstResponse: false,
    signedOut: true,
  });
  const view = renderWithIntl(<JobScanScreen />, { locale: "en" });
  addManualTicket();
  fireEvent.click(saveButton());
  await waitFor(() => expect(commands).toHaveLength(1));
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: /Product barcode/ }),
    ).toBeEnabled(),
  );
  expect(await scans()).toHaveLength(0);
  await waitFor(
    () =>
      expect(live.draft).toMatchObject({
        value: {
          draft: { tickets: [{ values: { factoryOrder: "FO77001" } }] },
        },
      }),
    { timeout: 5_000 },
  );
  view.unmount();
  renderWithIntl(<JobScanScreen />, { locale: "en" });
  expect(
    await screen.findByText(/1 unsaved ticket/, { exact: false }),
  ).toBeVisible();
}, 40_000);
