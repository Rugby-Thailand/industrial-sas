/** The start screen of the floor on the real functions of the server. */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { axe } from "jest-axe";
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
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
// What Next does: the address it reads follows every change of the history.
vi.mock("next/navigation", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    const events = ["popstate", "test:address", "app-query-state"];
    for (const event of events) window.addEventListener(event, listener);
    return () => {
      for (const event of events) window.removeEventListener(event, listener);
    };
  };
  return {
    ...(await original<object>()),
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(subscribe, () => window.location.search),
      ),
  };
});
vi.mock("@/i18n/navigation", () => {
  const go =
    (mode: "pushState" | "replaceState") =>
    (href: string, options?: { locale?: string }) => {
      const locale = options?.locale ?? window.location.pathname.split("/")[1];
      window.history[mode](window.history.state, "", `/${locale}${href}`);
      window.dispatchEvent(new Event("test:address"));
    };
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
import { loadRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import * as handling from "../../../convex/stock/handling";
import * as loads from "../../../convex/stock/loads";
import * as packing from "../../../convex/stock/packing";
import * as settings from "../../../convex/stock/settings";
import { FloorScreen, LoadScreen, StoreScreen } from ".";
import { loadMemory } from "./loadMemory";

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
const HOME = "/en/dashboard";
const PAGE = "/en/storage-map/floor";

let world: Awaited<ReturnType<typeof createStockWorld>>;
let stored: PalletId;
/** Packed for a job that is a day late, and not stored yet. */
let waiting: PalletId;
let stopHistory = () => {};
let requests = 0;

const ask = (fn: unknown, args: object) =>
  call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `other-${++requests}`,
    ...args,
  });

/** Holds the server's answers until the test lets them through. */
let gate: Promise<void> | undefined;
/** The connection is gone: no question gets an answer. */
let lost = false;
let jobNumber = 0;

async function packed(deliveryOn: string) {
  const jobId = await insertPackJob(world, `FO-${++jobNumber}`, {
    productId: world.products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn,
  });
  const answer = await ask(packing.full, {
    buildingId: world.buildingId,
    jobId,
    pieces: 400,
  });
  return (expectAllowed(answer) as { palletIds: PalletId[] }).palletIds[0]!;
}

beforeEach(async () => {
  window.localStorage.clear();
  gate = undefined;
  lost = false;
  jobNumber = 0;
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods"]);
  // One building, as most sites have.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  waiting = await packed("2020-01-01");
  stored = await world.pallet({ at: ["A01", 0, 0] });
  // The fixture numbers its pallets from 1, as the packed ones do.
  await world.t.run((ctx) => ctx.db.patch(stored, { code: "P-900001" }));
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  const real = world.t.withIdentity(identity);
  const slow = {
    query: async (...input: unknown[]) => {
      await gate;
      if (lost) throw new Error("offline");
      return (real.query as (...all: unknown[]) => Promise<unknown>)(...input);
    },
  };
  signIn({ ...world, t: { withIdentity: () => slow } } as never, identity);
  registerTestMutation(loadRefs.put, async (args: Record<string, unknown>) => {
    const answer: unknown = await world.t
      .withIdentity(identity)
      .mutation(makeFunctionReference<"mutation">("stock/loads:put"), args);
    await refresh();
    return answer;
  });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", HOME);
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const url = () => window.location.pathname + window.location.search;
/** The floor and the pages it leads to, as the address says. */
function App() {
  const path = useSyncExternalStore(
    (listener) => {
      const events = ["popstate", "test:address"];
      for (const event of events) window.addEventListener(event, listener);
      return () => {
        for (const event of events) window.removeEventListener(event, listener);
      };
    },
    () => `${window.location.pathname.slice(3)}|${who.warehouseId}`,
  ).split("|")[0];
  if (path === "/storage-map/load") return <LoadScreen />;
  if (path === "/storage-map/store") return <StoreScreen />;
  return <FloorScreen />;
}
/** Opened from another page, or `direct` from a link. */
function show(page = PAGE, direct = false) {
  if (direct)
    window.history.replaceState(
      { appNavigationIndex: 0, __NA: true },
      "",
      page,
    );
  else window.history.pushState({}, "", page);
  return renderWithIntl(
    <NavigationGuardProvider>
      <App />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const link = (name: string | RegExp) => screen.findByRole("link", { name });
/** Like a finger: a button that waits is tapped once it can be. */
const press = async (name: string | RegExp) => {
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
const codeOf = async (id: PalletId) => (await world.get(id))!.code;

let clock = 10_000;
/** What a hand scanner does: letters 5 ms apart and Enter, without a field. */
function gun(code: string) {
  for (const [i, key] of [...code, "Enter"].entries()) {
    clock += i ? 5 : 500;
    const event = new KeyboardEvent("keydown", {
      ...{ key, bubbles: true, cancelable: true },
    });
    Object.defineProperty(event, "timeStamp", { value: clock });
    act(() => void document.body.dispatchEvent(event));
  }
}
/** The page is drawn and its counts are here. */
const counted = () => link(/Pack/);

const onTrucks = async () =>
  ((await world.rows("stockShipmentPallets")) as Doc<"stockShipmentPallets">[])
    .filter(({ active }) => active)
    .map(({ palletId }) => palletId);
const putOn = (ids: PalletId[]) =>
  ask(loads.put, { buildingId: world.buildingId, palletIds: ids });
const hold = (id: PalletId) =>
  ask(handling.hold, {
    buildingId: world.buildingId,
    palletIds: [id],
    reason: "Box is torn",
    on: true,
  });
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(Date.now());
const later = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
}).format(Date.now() + 5 * DAY);

describe("the three rows", () => {
  it("say what waits, and open the page behind each count", async () => {
    const { container } = show();
    expect(await counted()).toHaveAttribute("href", "/storage-map/pack?pick=1");
    expect(await counted()).toHaveTextContent("1 job");
    const store = await link(/Store/);
    expect(store).toHaveTextContent("1 waiting");
    expect(store).toHaveAttribute("href", "/storage-map/store");
    const load = await link(/Load/);
    expect(load).toHaveTextContent("1 pallet");
    expect(load).toHaveTextContent("1 late");
    expect(load).toHaveAttribute("href", "/storage-map/load");
    // The dot of a customer has a name.
    expect(load).toHaveTextContent("Siam Print");
    expect(screen.getAllByRole("link", { name: /Load/ })).toHaveLength(1);
    expect((await axe(container)).violations).toEqual([]);
    // To type, not a second camera.
    expect(screen.queryByRole("button", { name: /camera/i })).toBeNull();
  });

  it("open the store page in the building of this device", async () => {
    loadMemory.write(world.warehouseId, {
      truckId: null,
      buildingId: world.buildingId,
    });
    show();
    expect(await link(/Store/)).toHaveAttribute(
      "href",
      `/storage-map/store?building=${world.buildingId}`,
    );
  });

  it("have no Store row and no way there where storing is off", async () => {
    expectWritten(
      await ask(settings.save, { set: { flow: { store: "off" } } }),
    );
    show();
    await counted();
    expect(screen.queryByRole("link", { name: /Store/ })).toBeNull();
    gun(await codeOf(waiting));
    expect(await button("Put it on the truck")).toBeVisible();
    expect(url()).toContain("?seen=");
  });

  it("leave one language switch to a wide screen", async () => {
    show();
    expect(await button("Switch to Thai")).toHaveClass("sm:hidden");
    await press("Switch to Thai");
    await waitFor(() => expect(url()).toBe("/th/storage-map/floor"));
  });

  it("are where Pack and Load go back to when opened directly", async () => {
    show("/en/storage-map/load", true);
    await press("Back");
    await waitFor(() => expect(url()).toBe(PAGE));
  });
});

describe("put it on the truck", () => {
  it("sends the put once and opens the truck", async () => {
    show();
    await counted();
    gun("P-900001");
    await press("Put it on the truck");
    await waitFor(() =>
      expect(url()).toMatch(/^\/en\/storage-map\/load\?truck=/),
    );
    expect(await onTrucks()).toEqual([stored]);
    // Its sticker was read here.
    const [row] = await world.rows("stockShipmentPallets");
    expect(row).toHaveProperty("scannedAt");
    expect(await button("Truck leaves with 1")).toBeVisible();
  });

  it("changes nothing by an address", async () => {
    show("/en/storage-map/load?scan=P-900001", true);
    expect(await button("Tap what goes on")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await onTrucks()).toEqual([]);
  });

  it("does not use a remembered truck that is not there any more", async () => {
    loadMemory.write(world.warehouseId, {
      truckId: "nothing",
      buildingId: world.otherBuildingId,
    });
    show();
    await counted();
    gun("P-900001");
    await press("Put it on the truck");
    await waitFor(async () => expect(await onTrucks()).toEqual([stored]));
    await waitFor(() => expect(url()).toContain("?truck="));
  });

  it("asks on the loading page what the server asks, once", async () => {
    const due = await packed(today);
    const after = await packed(later);
    const truck = expectWritten(await putOn([due]));
    loadMemory.write(world.warehouseId, {
      truckId: truck,
      buildingId: world.buildingId,
    });
    show();
    await counted();
    gun(await codeOf(after));
    // Waiting, so its store page opens; a link shows it on the floor.
    await waitFor(() => expect(url()).toContain("/storage-map/store"));
    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
    await world.t.run((ctx) => ctx.db.patch(after, { status: "STORED" }));
    gun(await codeOf(after));
    await press("Put it on the truck");
    expect(
      await screen.findByText("Not due yet", {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(await button("Take it along")).toBeVisible();
    expect(url()).not.toContain("scan=");
    expect(await onTrucks()).toEqual([due]);
  });

  it("is not offered to somebody who may not handle goods", async () => {
    who.rights = new Set();
    show();
    await counted();
    gun("P-900001");
    expect(await link("Open on the map")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Put it on the truck" }),
    ).toBeNull();
  });
});

describe("one scan", () => {
  it("of a stored pallet shows where it is, and Back returns", async () => {
    const { container } = show();
    await counted();
    gun("P-900001");
    expect(await screen.findByText("A01")).toBeVisible();
    expect(url()).toBe(`${PAGE}?seen=P-900001`);
    // The map opens in the building of the pallet.
    expect((await link("Open on the map")).getAttribute("href")).toContain(
      `building=${world.buildingId}`,
    );
    // The unit of the product, and no word "pieces" of its own.
    expect(screen.getByText("100 pcs")).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);

    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await button("Scan a pallet")).toBeVisible();
  });

  it("of a pallet that waits opens its store page at once", async () => {
    show();
    await counted();
    gun(await codeOf(waiting));
    await waitFor(() =>
      expect(url()).toBe(`/en/storage-map/store?pallet=${waiting}`),
    );
    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("of a pallet on a truck opens the truck", async () => {
    const truck = expectWritten(await putOn([stored]));
    show();
    await counted();
    gun("P-900001");
    await waitFor(() =>
      expect(url()).toBe(`/en/storage-map/load?truck=${truck}`),
    );
  });

  it("of a held pallet is a red stop with OK", async () => {
    expectWritten(await hold(stored));
    show();
    await counted();
    gun("P-900001");
    const stop = await screen.findByRole("alert");
    expect(stop).toHaveTextContent("Box is torn");
    expect(screen.queryByRole("button", { name: "Put it back" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open on the map" })).toBeNull();
    await press("OK");
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("of a pallet held on a truck opens that truck, or the map", async () => {
    who.rights.add("stock.approveStock");
    const truck = expectWritten(await putOn([stored]));
    expectWritten(await hold(stored));
    show();
    await counted();
    gun("P-900001");
    expect(await link("Open on the map")).toBeVisible();
    await press("Open the truck");
    await waitFor(() =>
      expect(url()).toBe(`/en/storage-map/load?truck=${truck}`),
    );
  });

  it("says no name, spot or count that there is none of", async () => {
    await world.t.run(async (ctx) => {
      await ctx.db.patch(stored, { holdReason: "Wet" });
    });
    show(`${PAGE}?seen=P-900001`, true);
    expect(await screen.findByRole("alert")).not.toHaveTextContent("by");
  });

  it("names the kept spot, and hides that none are left", async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(stored, { status: "RESERVED", quantity: 0 }),
    );
    show(`${PAGE}?seen=P-900001`, true);
    expect(await screen.findByText("A place is kept: A01")).toBeVisible();
    expect(screen.queryByText("0 pcs")).toBeNull();
  });

  it("lets somebody choose among pallets that end in the number", async () => {
    await world.t.run(async (ctx) => {
      await ctx.db.patch(stored, { code: "P-001418" });
      const [counter] = await ctx.db.query("finishedGoodsCounters").collect();
      await ctx.db.patch(counter!._id, { palletSequence: 1418 });
    });
    show();
    await counted();
    gun("418");
    await press(/P-001418/);
    expect(await screen.findByText("A01")).toBeVisible();
    expect(url()).toBe(`${PAGE}?seen=P-001418`);
  });

  it("shows that it works, also on the next one", async () => {
    show(`${PAGE}?seen=A01`, true);
    expect(await screen.findByText(/label of shelf A01/)).toBeVisible();
    let letThrough = () => {};
    gate = new Promise((resolve) => {
      letThrough = resolve;
    });
    gun("P-900001");
    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    await act(async () => letThrough());
    expect(await screen.findByText("A01")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  });

  it("never says there is no pallet without an answer", async () => {
    show();
    await counted();
    lost = true;
    gun("999999");
    expect(
      await screen.findByText("That did not work. Scan it again."),
    ).toBeVisible();
    expect(screen.queryByText(/No pallet/)).toBeNull();
    expect(url()).toBe(PAGE);
    refused.length = 0;
  });

  it("of an old sheet leads to where it becomes a pallet", async () => {
    await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        factoryOrder: "FO-PAPER",
        numberKey: "FO-PAPER",
        productBarcodeText: "FILM",
        locationText: "Loose",
        mapped: false,
        source: "MANUAL",
        version: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      } as never),
    );
    // Who may not change sheets only reads what it is.
    show(`${PAGE}?seen=FO-PAPER`, true);
    await screen.findByText(/^This is the sheet of job FO-PAPER/);
    cleanup();
    who.rights.add("scanRecords.update");
    show(`${PAGE}?seen=FO-PAPER`, true);
    expect(
      await screen.findByRole("link", { name: "Change into pallets" }),
    ).toHaveAttribute("href", "/storage-map/sheets?number=FO-PAPER");
    expect(
      screen.getByText("This is sheet FO-PAPER. It has no pallet number yet."),
    ).toBeVisible();
  });

  it("cuts a very long code on the screen and in the address", async () => {
    show();
    await counted();
    gun("X".repeat(200));
    expect(
      await screen.findByText(`No pallet with this code: ${"X".repeat(40)}…`),
    ).toBeVisible();
    expect(url()).toBe(`${PAGE}?seen=${"X".repeat(80)}`);
  });

  it("forgets its answer when another warehouse is chosen", async () => {
    // This person may see a second warehouse.
    await world.t.run(async (ctx) => {
      const membership = (await ctx.db.query("memberships").collect()).find(
        (row) => row.orgId === world.orgA && row.userId === world.userA,
      )!;
      await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: membership._id,
        warehouseId: world.warehouses.bravoA,
      });
    });
    show(`${PAGE}?seen=P-900001`, true);
    expect(await screen.findByText("A01")).toBeVisible();
    who.warehouseId = world.warehouses.bravoA;
    await act(async () => void window.dispatchEvent(new Event("test:address")));
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("from a link goes back to the start screen, also the next one", async () => {
    show(`${PAGE}?seen=999999`, true);
    expect(
      await screen.findByText("No pallet with this code: 999999"),
    ).toBeVisible();
    // Another scan takes the place of the answer.
    gun("A01");
    expect(await screen.findByText(/label of shelf A01/)).toBeVisible();
    expect(url()).toBe(`${PAGE}?seen=A01`);

    await press("Back");
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await button("Scan a pallet")).toBeVisible();
    expect(await counted()).toHaveTextContent("1 job");
  });
});
