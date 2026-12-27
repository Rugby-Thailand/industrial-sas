/**
 * The signs for the next machine on the real functions of the server: the
 * page at the machine, the question at the bay, the truck and the settings.
 */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({
  warehouseId: "",
  rights: new Set<string>(),
}));
vi.mock("@/hooks/useCan", () => ({
  useCan: (feature: string, action: string) =>
    who.rights.has(`${feature}.${action}`),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(who.warehouseId),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    readiness: { kind: "READY_TO_QUERY" },
    selectedWarehouseId: who.warehouseId,
    navigationPermissions: ["masterData.customer.read"],
  }),
}));
vi.mock("@/i18n/navigation", () => {
  const go = (mode: "pushState" | "replaceState") => (href: string) =>
    window.history[mode](
      {},
      "",
      `/${window.location.pathname.split("/")[1]}${href}`,
    );
  const router = {
    push: go("pushState"),
    replace: go("replaceState"),
    back: () => window.history.back(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import {
  historyRefs,
  loadRefs,
  packingRefs,
  stockSettingsRefs,
} from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import * as loads from "../../../convex/stock/loads";
import * as packing from "../../../convex/stock/packing";
import * as settings from "../../../convex/stock/settings";
import { LoadScreen, MachineScreen, PackScreen, SignSettingsScreen } from ".";

// The first answer waits for the server's files, also on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../convex/_generated/*.{js,ts}",
      "../../../convex/stock/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../", "../"), load]),
);
type PalletId = Id<"finishedGoodsPallets">;
type Pallet = Doc<"finishedGoodsPallets">;
const FLOOR = "/en/storage-map/floor";

let world: Awaited<ReturnType<typeof createStockWorld>>;
let jobId: Id<"stockPackJobs">;
let stopHistory = () => {};
let requests = 0;

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set([
    "stock.handleGoods",
    "stock.planWork",
    "stock.changePlaces",
  ]);
  // One building, as most sites have.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  jobId = await insertPackJob(world, "FO-1", {
    productId: world.products.film,
    ordered: 5_000,
    perPallet: 1_200,
  });
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [packingRefs.full, "packing:full"],
    [packingRefs.change, "packing:change"],
    [packingRefs.machineDone, "packing:machineDone"],
    [historyRefs.undo, "history:undo"],
    [loadRefs.put, "loads:put"],
    [stockSettingsRefs.save, "settings:save"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", FLOOR);
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

/** Somebody else does something, on another phone. */
const ask = async (fn: unknown, args: object) => {
  const answer = await call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `other-${++requests}`,
    ...args,
  });
  await act(refresh);
  return expectWritten(answer);
};
const pallets = async () =>
  (await world.rows("finishedGoodsPallets")) as Pallet[];
const row = async (id: PalletId) => (await world.get(id)) as Pallet;
async function pack(next?: "PRINT" | "CUT" | "MIX", pieces = 400) {
  await ask(packing.full, {
    ...{ jobId, buildingId: world.buildingId, pieces },
    ...(next ? { next } : {}),
  });
  return (await pallets()).at(-1)!._id;
}
const rule = async (set: object) => void (await ask(settings.save, { set }));

const open = (path: string, page: ReactNode) => {
  window.history.pushState({}, "", path);
  return renderWithIntl(
    <NavigationGuardProvider>{page}</NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
};
const machine = (id: PalletId) =>
  open(`/en/storage-map/machine?pallet=${id}`, <MachineScreen />);
const button = (name: string | RegExp) => screen.findByRole("button", { name });
/** Like a finger: a button that waits is tapped once it can be. */
const press = async (name: string | RegExp) => {
  await button(name);
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
const nativeBack = () =>
  act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
const counted = async () =>
  (await screen.findByRole("textbox", {
    name: "Pieces on the pallet",
  })) as HTMLInputElement;
const type = async (value: string) =>
  fireEvent.change(await counted(), { target: { value } });
const saved = () => screen.findByRole("list", { name: "Pallet number" });

describe("at the machine", () => {
  it("goes from each sign to the next", async () => {
    const id = await pack("PRINT");
    machine(id);
    await press("Printed, now die cut");
    await saved();
    expect(await row(id)).toMatchObject({ next: "CUT" });
    cleanup();
    machine(id);
    await press(/^Mixed paper$/);
    await press("Next: Mixed paper");
    await saved();
    expect(await row(id)).toMatchObject({ next: "MIX" });
    cleanup();
    machine(id);
    await press("Done, ready to ship");
    await saved();
    expect((await row(id)).next).toBeUndefined();
  });

  it("takes another count with it, also from 1,000 pieces on", async () => {
    const id = await pack("CUT", 1_200);
    machine(id);
    await press("1,200 pcs, change it");
    await type("1100");
    await press("Done, ready to ship");
    await saved();
    expect(await row(id)).toMatchObject({ quantity: 1_100 });
  });

  it("has a way out of the count", async () => {
    const id = await pack("CUT");
    machine(id);
    await press("400 pcs, change it");
    await type("390");
    await press("Cancel");
    expect(screen.queryByRole("textbox")).toBeNull();
    await press("Done, ready to ship");
    await saved();
    expect(await row(id)).toMatchObject({ quantity: 400 });
  });

  it("starts the count again when another phone counted meanwhile", async () => {
    const id = await pack("CUT");
    machine(id);
    await press("400 pcs, change it");
    await type("390");
    await ask(packing.change, { palletId: id, pieces: 380 });
    expect(
      await screen.findByText("Somebody else counted it: 380 now"),
    ).toBeVisible();
    expect(await counted()).toHaveValue("380");
    await type("370");
    await press("Done, ready to ship");
    await saved();
    expect(await row(id)).toMatchObject({ quantity: 370 });
  });

  it("shows the new number when nothing was typed", async () => {
    const id = await pack("CUT");
    machine(id);
    await press("400 pcs, change it");
    await ask(packing.change, { palletId: id, pieces: 380 });
    await waitFor(async () => expect(await counted()).toHaveValue("380"));
    expect(screen.queryByText(/Somebody else counted/)).toBeNull();
  });

  it("keeps what was typed when only the sign changed meanwhile", async () => {
    const id = await pack("PRINT");
    machine(id);
    await press("400 pcs, change it");
    await type("390");
    await ask(packing.machineDone, {
      palletId: id,
      next: "CUT",
      rev: (await row(id)).updatedAt,
    });
    expect(await counted()).toHaveValue("390");
    await press("Done, ready to ship");
    await saved();
    expect(await row(id)).toMatchObject({ quantity: 390 });
  });

  it("does not come back with the old sticker after Done", async () => {
    const id = await pack("CUT");
    machine(id);
    await press("Done, ready to ship");
    await saved();
    await press("Done");
    await waitFor(() => expect(window.location.pathname).toBe(FLOOR));
    // The sticker's step is gone: the floor stands right after the pallet.
    expect(window.history.state).toMatchObject({ appNavigationIndex: 2 });
    await nativeBack();
    expect(await button(/^Die cut$/)).toBeVisible();
    expect(screen.queryByRole("list", { name: "Pallet number" })).toBeNull();
  });

  it("takes back a count made after it, then the machine step", async () => {
    const id = await pack("CUT");
    machine(id);
    await press("Done, ready to ship");
    await saved();
    await press(/is not full$/);
    await type("390");
    await press("Save");
    await waitFor(async () =>
      expect(await row(id)).toMatchObject({ quantity: 390 }),
    );
    await press("Undo");
    await waitFor(async () =>
      expect(await row(id)).toMatchObject({ quantity: 400, next: "CUT" }),
    );
    expect(await button("Done, ready to ship")).toBeVisible();
  });

  it.each([
    ["the pallet is gone", "This pallet is not in the warehouse"],
    ["somebody may not", "You may not change pallets here"],
    ["no sign is on", "No machine signs are switched on in Settings"],
  ])("says so when %s", async (why, words) => {
    const id = await pack("CUT");
    if (why === "somebody may not") who.rights = new Set();
    if (why === "no sign is on")
      await rule({ signs: { print: false, cut: false, mix: false } });
    if (why === "the pallet is gone")
      await world.t.run((ctx) => ctx.db.patch(id, { retiredAt: Date.now() }));
    machine(id);
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByRole("button", { name: /ready to ship/ })).toBeNull();
  });
});

describe("the sign at the bay", () => {
  const bay = () => open(`/en/storage-map/pack?job=${jobId}`, <PackScreen />);
  const chooser = () => screen.queryByRole("button", { name: /^Next: / });

  it("can be changed where it may be skipped, and Full is one tap", async () => {
    bay();
    expect(await button("Next: Ready to ship. Change it")).toBeVisible();
    await press("Full");
    await saved();
    expect((await pallets())[0]!.next).toBeUndefined();
  });

  it("is asked at Full where it is a must", async () => {
    await rule({ flow: { next: "must" } });
    bay();
    await press("Full");
    expect(
      await screen.findByRole("heading", { name: "What is next?" }),
    ).toBeVisible();
    expect(await pallets()).toHaveLength(0);
    await press(/^Die cut$/);
    await saved();
    expect((await pallets())[0]!.next).toBe("CUT");
  });

  it("is nowhere where it is off", async () => {
    await rule({ flow: { next: "off" } });
    bay();
    await button("Full");
    expect(chooser()).toBeNull();
    await press("Full");
    await saved();
  });
});

describe("the red stop on the truck", () => {
  it("names the machine, and leads to where it is said finished", async () => {
    const id = await pack();
    await ask(loads.put, { buildingId: world.buildingId, palletIds: [id] });
    const [truck] = await world.rows("stockShipments");
    await ask(packing.machineDone, {
      palletId: id,
      next: "CUT",
      rev: (await row(id)).updatedAt,
    });
    open(`/en/storage-map/load?truck=${truck!._id}`, <LoadScreen />);
    expect(await screen.findByText("Not finished yet")).toBeVisible();
    const { code } = await row(id);
    expect(
      screen.getByText(`${code} still goes to the die cutter`),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "It is finished" }),
    ).toHaveAttribute("href", `/storage-map/machine?pallet=${id}`);
  });
});

describe("the settings of the signs", () => {
  it("switches off a machine the business does not have", async () => {
    open("/en/storage-map/settings/signs", <SignSettingsScreen />);
    const toggle = await screen.findByRole("switch", { name: "Die cut" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    await waitFor(async () =>
      expect(await world.rows("stockSettings")).toEqual([
        expect.objectContaining({ signs: { cut: false } }),
      ]),
    );
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it("is only read without the right to change spots", async () => {
    who.rights = new Set();
    open("/en/storage-map/settings/signs", <SignSettingsScreen />);
    expect(
      await screen.findByRole("switch", { name: "Die cut" }),
    ).toBeDisabled();
  });
});
