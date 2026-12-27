/** The start screen of the floor on the real functions of the server. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refused, signIn } from "@tests/fixtures/live-convex";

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
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Id } from "../../../convex/_generated/dataModel";
import * as handling from "../../../convex/stock/handling";
import * as loads from "../../../convex/stock/loads";
import * as packing from "../../../convex/stock/packing";
import { FloorScreen } from ".";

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

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods"]);
  // One building, as most sites have.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  const jobId = await insertPackJob(world, "FO-1", {
    productId: world.products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn: "2020-01-01",
  });
  const answer = await ask(packing.full, {
    buildingId: world.buildingId,
    jobId,
    pieces: 400,
  });
  waiting = (expectAllowed(answer) as { palletIds: PalletId[] }).palletIds[0]!;
  stored = await world.pallet({ at: ["A01", 0, 0] });
  // The fixture numbers its pallets from 1, as the packed ones do.
  await world.t.run((ctx) => ctx.db.patch(stored, { code: "P-900001" }));
  signIn(world, { subject: "user_fixture_a", org_id: ORG_A });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", HOME);
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const url = () => window.location.pathname + window.location.search;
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
      <FloorScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const link = (name: string | RegExp) => screen.findByRole("link", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await button(name));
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

describe("the three rows", () => {
  it("say what waits, and open the list behind each count", async () => {
    const { container } = show();
    expect(await counted()).toHaveAttribute("href", "/storage-map/pack?pick=1");
    expect(await counted()).toHaveTextContent("1 job");
    const store = await link(/Store/);
    expect(store).toHaveTextContent("1 waiting");
    expect(store.getAttribute("href")).toContain("tab=put");
    const load = await button(/Load/);
    expect(load).toHaveTextContent("1 pallet");
    expect(load).toHaveTextContent("1 late");
    expect((await axe(container)).violations).toEqual([]);

    fireEvent.click(load);
    expect(url()).toBe("/en/storage-map/load");
    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("change the language from the button in the header", async () => {
    show();
    await press("Switch to Thai");
    await waitFor(() => expect(url()).toBe("/th/storage-map/floor"));
  });
});

describe("one scan", () => {
  it("of a stored pallet shows where it is, and Back returns", async () => {
    const { container } = show();
    await counted();
    gun("P-900001");
    expect(await screen.findByText("A01")).toBeVisible();
    expect(url()).toBe(`${PAGE}?seen=P-900001`);
    expect(await link("Open on the map")).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);

    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await button("Scan a pallet")).toBeVisible();
  });

  it("puts it on the truck from there", async () => {
    show();
    await counted();
    gun("P-900001");
    await press("Put it on the truck");
    await waitFor(() =>
      expect(url()).toBe("/en/storage-map/load?scan=P-900001"),
    );
  });

  it("offers no loading to somebody who may not handle goods", async () => {
    who.rights = new Set();
    show();
    await counted();
    gun("P-900001");
    expect(await link("Open on the map")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Put it on the truck" }),
    ).toBeNull();
  });

  it("of a pallet that waits opens it on the map at once", async () => {
    show();
    await counted();
    gun(await codeOf(waiting));
    await waitFor(() => expect(url()).toContain(`id=${waiting}`));
    await nativeBack();
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("of a pallet on a truck opens the truck", async () => {
    const truck = expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [stored],
      }),
    );
    show();
    await counted();
    gun("P-900001");
    await waitFor(() =>
      expect(url()).toBe(`/en/storage-map/load?truck=${truck}`),
    );
  });

  it("of a held pallet is a red stop, and putting it back returns", async () => {
    expectWritten(
      await ask(handling.hold, {
        buildingId: world.buildingId,
        palletIds: [stored],
        reason: "Box is torn",
        on: true,
      }),
    );
    show();
    await counted();
    gun("P-900001");
    const stop = await screen.findByRole("alert");
    expect(stop).toHaveTextContent("Box is torn");
    // A stop takes no tap in its first moment.
    const back = await button("Put it back");
    await waitFor(() => expect(back).toBeEnabled());
    fireEvent.click(back);
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await button("Scan a pallet")).toBeVisible();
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
