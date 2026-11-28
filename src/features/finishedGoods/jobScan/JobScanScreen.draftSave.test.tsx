import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { ComponentProps, ReactNode } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { GenericMutationCtx } from "convex/server";
import type { DataModel } from "../../../../convex/schema";
import * as drafts from "../../../../convex/finishedGoods/jobScanDrafts";
import { saveJobScans } from "../../../../convex/finishedGoods/jobScans";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { JobScanScreen } from "./JobScanScreen";

// The draft read is reactive in the app: here it republishes after each
// registered mutation runs against the same tenant world.
const draftRead = vi.hoisted(() => ({
  value: undefined as unknown,
  listeners: new Set<() => void>(),
  warehouseId: "",
  imageCodes: undefined as ((codes: string[]) => void) | undefined,
}));
vi.mock("convex/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const { getFunctionName } = await import("convex/server");
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  return {
    useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
      useSyncExternalStore(
        (listener) => {
          draftRead.listeners.add(listener);
          return () => draftRead.listeners.delete(listener);
        },
        () =>
          getFunctionName(ref).endsWith(":readJobScanDraft")
            ? draftRead.value
            : undefined,
      ),
    useMutation: getTestMutation,
    useAction: () => vi.fn(),
  };
});
vi.mock("@/features/finishedGoods/BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({
    onImageCodes,
    actions,
  }: {
    onImageCodes: (codes: string[]) => void;
    actions?: ReactNode;
  }) => {
    draftRead.imageCodes = onImageCodes;
    return <div>Inventory scanner{actions}</div>;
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
    children(draftRead.warehouseId),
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

type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const run = (world: ConvexTenantWorld, fn: unknown, args: unknown) =>
  world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
    ) as Promise<{ ok: boolean; value?: { draft?: unknown } }>;

it("a save that committed with a lost response never leaves its tickets offered as a draft", async () => {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  await world.t.run((ctx) =>
    (drafts.setJobScanDraftRetention as unknown as Runtime)._handler(
      ctx as GenericMutationCtx<DataModel>,
      { orgId: world.orgA, minutes: 60 },
    ),
  );
  const warehouseId = world.warehouses.alphaA;
  draftRead.warehouseId = warehouseId;
  const refresh = async () => {
    draftRead.value = await run(world, drafts.readJobScanDraft, {
      warehouseId,
    });
    act(() => draftRead.listeners.forEach((listener) => listener()));
  };
  const registered = (fn: unknown) => async (args: unknown) => {
    const result = await run(world, fn, args);
    await refresh();
    return result;
  };
  registerTestMutation(
    fgRefs.writeJobScanDraft,
    registered(drafts.writeJobScanDraft),
  );
  registerTestMutation(
    fgRefs.discardJobScanDraft,
    registered(drafts.discardJobScanDraftAt),
  );
  let saves = 0;
  registerTestMutation(fgRefs.saveJobScans, async (args: unknown) => {
    const result = await registered(saveJobScans)(args);
    // The first save commits, but its response never arrives.
    if (++saves === 1) throw new Error("Connection lost");
    return result;
  });
  await refresh();

  renderWithIntl(<JobScanScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Pick Dock" }));
  fireEvent.click(screen.getByRole("button", { name: "Scan code" }));
  act(() => draftRead.imageCodes?.(["FO77001", "PRODUCT-77"]));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  // Submit before the first autosave (1 s) could write a draft or a fence.
  fireEvent.click(screen.getByText(/^Save 1 ticket/, { selector: "button" }));
  await waitFor(() => expect(saves).toBe(1));
  await waitFor(() =>
    expect(
      screen.getByText(/^Save 1 ticket/, { selector: "button" }),
    ).toBeEnabled(),
  );
  // Past the autosave delay while the save's outcome is unknown.
  await act(() => new Promise((resolve) => setTimeout(resolve, 1500)));
  expect(draftRead.value).toMatchObject({ ok: true, value: { draft: null } });

  // The exact retry replays the committed save.
  fireEvent.click(screen.getByText(/^Save 1 ticket/, { selector: "button" }));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Saved 1 ticket" }),
    ).toBeVisible(),
  );
  await refresh();
  // After a reload nothing is offered to save a second time.
  expect(draftRead.value).toMatchObject({ ok: true, value: { draft: null } });
  expect(
    await world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toHaveLength(1);
}, 40_000);
