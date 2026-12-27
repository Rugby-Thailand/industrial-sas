/**
 * The print station and the phone that sends to it, on the real functions of
 * the server. The print window is a fake: it says what it was given, and closes
 * when the test says so.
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
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  usePathname: () => window.location.pathname.slice(3),
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    back: () => window.history.back(),
  }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { packingRefs, printRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import { createStockWorld } from "@tests/fixtures/stock-world";
import { CLAIM_MS } from "../../../convex/model/stock/prints";
import { PackScreen, PrintStation, StickerSettingsScreen } from ".";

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

let world: Awaited<ReturnType<typeof createStockWorld>>;
let identity: { subject: string; org_id: string };
let stopHistory = () => {};
let jobId: string;
/** What was given to the print window, one entry for each time it opened. */
let printed: string[] = [];
let requests = 0;
/** The changes the screens asked for, and those that get no answer. */
let called: string[] = [];
const held = new Set<string>();

const server = (kind: "mutation" | "query", name: string, args: object) =>
  (kind === "mutation"
    ? world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), {
          warehouseId: world.warehouseId,
          ...args,
        })
    : world.t
        .withIdentity(identity)
        .query(makeFunctionReference<"query">(`stock/${name}`), {
          warehouseId: world.warehouseId,
          ...args,
        })) as Promise<{ ok: boolean; value: never }>;

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "stock.changePlaces"]);
  printed = [];
  called = [];
  held.clear();
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  jobId = await insertPackJob(world, "FO-1", {
    productId: world.products.film,
    ordered: 4000,
    perPallet: 400,
  });
  identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [packingRefs.full, "packing:full"],
    [printRefs.saveSettings, "prints:saveSettings"],
    [printRefs.ask, "prints:ask"],
    [printRefs.cancel, "prints:cancel"],
    [printRefs.claim, "prints:claim"],
    [printRefs.done, "prints:done"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      called.push(name);
      if (held.has(name)) await new Promise(() => {});
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
  window.print = () => {
    printed.push(
      [...document.querySelectorAll("[data-print-root] [data-sticker]")]
        .map((sticker) => sticker.getAttribute("data-sticker"))
        .join(),
    );
  };
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", "/");
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  stopHistory();
  seen("visible");
  vi.useRealTimers();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const seen = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event("visibilitychange"));
};
const addBay = async (name: string) => {
  await server("mutation", "prints:saveSettings", {
    requestId: `bay-${++requests}`,
    set: { addBay: name },
  });
  const settings = await server("query", "prints:settings", {});
  return (settings.value as { bays: { id: string }[] }).bays.at(-1)!.id;
};
/** Somebody on another phone taps Full. */
const fullElsewhere = async (bay: string) => {
  const answer = await server("mutation", "packing:full", {
    requestId: `full-${++requests}`,
    jobId,
    buildingId: world.buildingId,
    pieces: 400,
    bay,
    printAt: bay,
  });
  await act(() => refresh());
  // As the stickers are named: by their numbers.
  const { palletIds } = answer.value as { palletIds: string[] };
  return Promise.all(
    palletIds.map(
      async (id) => ((await world.get(id as never)) as { code: string }).code,
    ),
  );
};
const render = (ui: ReactNode, path: string) => {
  window.history.pushState({}, "", path);
  return renderWithIntl(
    <NavigationGuardProvider>{ui}</NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
};
const station = (bay: string) =>
  render(<PrintStation />, `/en/storage-map/print?bay=${bay}`);
const closeWindow = () =>
  act(async () => {
    window.dispatchEvent(new Event("afterprint"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const jobs = () => world.rows("stockPrints");
const button = (name: string | RegExp) => screen.findByRole("button", { name });

it("prints what arrives, once, and not again after a reload", async () => {
  const a = await addBay("Bay A");
  const view = station(a);
  await screen.findByText("Ready to print");
  expect((await axe(view.container)).violations).toEqual([]);

  const [first] = await fullElsewhere(a);
  await waitFor(() => expect(printed).toEqual([first]));
  expect(screen.getByRole("status").textContent).toContain("P-000001");
  await closeWindow();
  await waitFor(async () => expect((await jobs())[0]!.done).toBe(true));
  await screen.findByText("Ready to print");

  // A reload of the page: nothing old comes out again.
  cleanup();
  station(a);
  await screen.findByRole("button", { name: "Print P-000001 again" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(printed).toEqual([first]);

  // Asked for on purpose, it does.
  fireEvent.click(await button("Print P-000001 again"));
  await waitFor(() => expect(printed).toEqual([first, first]));
});

it("calls nothing in ten minutes without a sticker", async () => {
  const a = await addBay("Bay A");
  takeTheClock();
  station(a);
  await screen.findByText("Ready to print");
  await pass(10 * 60_000);
  expect(called).toEqual([]);
});

it("takes what another page had and left, after a while, and warns of a second copy", async () => {
  const a = await addBay("Bay A");
  takeTheClock();
  const [first] = await fullElsewhere(a);
  // Another page takes it, and is closed before it prints.
  await server("mutation", "prints:claim", { bay: a });
  station(a);
  await screen.findByText("Ready to print");
  await pass(CLAIM_MS - 5000);
  expect(called).toEqual([]);
  await pass(5000);
  await waitFor(() => expect(printed).toEqual([first]));
  expect(called).toEqual(["prints:claim"]);
  expect(
    screen.getByText(/P-000001 may be printed a second time/),
  ).toBeDefined();
});

it("keeps a sticker it cannot read in the list, says so, and tries again", async () => {
  const a = await addBay("Bay A");
  takeTheClock();
  const [first] = await fullElsewhere(a);
  const [row] = await jobs();
  const move = (to: typeof world.warehouseId) =>
    world.t.run((ctx) => ctx.db.patch(row!.palletId, { warehouseId: to }));
  // The server says no to reading it.
  await move(world.warehouses.bravoA);
  station(a);
  await screen.findByText(
    "A sticker could not be read. It stays in the list and is tried again.",
  );
  expect(printed).toEqual([]);
  expect(called).toEqual(["prints:claim"]);
  expect((await jobs())[0]!.done).toBe(false);

  await move(world.warehouseId);
  await pass(CLAIM_MS);
  await act(() => refresh());
  await waitFor(() => expect(printed).toEqual([first]));
  // It never came out before: no second copy to warn of.
  expect(screen.queryByText(/a second time/)).toBeNull();
  await closeWindow();
  await waitFor(async () => expect((await jobs())[0]!.done).toBe(true));
});

it("takes no sticker while it is hidden", async () => {
  const a = await addBay("Bay A");
  seen("hidden");
  const [first] = await fullElsewhere(a);
  station(a);
  await screen.findByText("Ready to print");
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(printed).toEqual([]);
  expect(called).toEqual([]);
  act(() => seen("visible"));
  await waitFor(() => expect(printed).toEqual([first]));
});

/**
 * From here the clock can be moved, and it also goes by itself. Before the
 * screen is put up, so that the screen's own timers are on it.
 */
const takeTheClock = () => vi.useFakeTimers({ shouldAdvanceTime: true });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The packer's phone, at bay A, with its stickers sent to bay B. */
async function phone() {
  const a = await addBay("Bay A");
  const b = await addBay("Bay B");
  window.localStorage.setItem(
    `pallets:bay:${world.warehouseId}`,
    JSON.stringify({ bayId: a, printAt: b }),
  );
  render(<PackScreen />, `/en/storage-map/pack?job=${jobId}`);
  return { a, b };
}

const UNTAKEN = "Bay B has not taken it yet. Is its print station open?";

it("says after 8 s that nobody took it, and prints it once at the other bay", async () => {
  takeTheClock();
  const { a, b } = await phone();
  await screen.findByRole("button", {
    name: "At Bay A, prints at Bay B. Change",
  });
  fireEvent.click(await button("Full"));
  await screen.findByText("Waiting to print at Bay B");
  const [row] = await jobs();
  expect(row!.bay).toBe(b);
  expect((await world.get(row!.palletId))!.bay).toBe(a);
  expect(printed).toEqual([]);
  // Nothing big asks to print here: the next pallet is the thing to do.
  expect(await button("Next pallet")).toBeDefined();
  await pass(5000);
  expect(screen.queryByText(UNTAKEN)).toBeNull();
  const preview = () => document.querySelector("[data-preview]");
  expect(preview()).not.toBeNull();
  await pass(3000);
  await screen.findByText(UNTAKEN);
  // On a phone the picture would push "Print on this device" under the bar.
  expect(preview()).toBeNull();

  // Bay A was never said to be open, and is offered all the same.
  fireEvent.click(await button("Print at Bay A"));
  await screen.findByText("Waiting to print at Bay A");
  expect((await jobs()).map(({ bay }) => bay)).toEqual([a]);
  cleanup();
  station(a);
  await waitFor(() => expect(printed).toHaveLength(1));
  await closeWindow();
  // The first bay opens: it has nothing.
  cleanup();
  station(b);
  await screen.findByText("Ready to print");
  await pass(CLAIM_MS);
  expect(printed).toHaveLength(1);
});

it("prints on the phone at once, also when taking it back gets no answer", async () => {
  takeTheClock();
  await phone();
  fireEvent.click(await button("Full"));
  await pass(8000);
  await screen.findByText(UNTAKEN);
  held.add("prints:cancel");
  fireEvent.click(await button("Print on this device"));
  await waitFor(() => expect(printed).toHaveLength(1));
  expect(screen.queryByText(/two come out/)).toBeNull();
  await pass(3000);
  await screen.findByText(
    "The station may print it too. If two come out, throw one away.",
  );
  await closeWindow();
  await screen.findByText("Sent to the printer");
});

it("takes the waiting sticker back, and warns when a station has had it", async () => {
  takeTheClock();
  const { b } = await phone();
  fireEvent.click(await button("Full"));
  await pass(8000);
  await screen.findByText(UNTAKEN);
  fireEvent.click(await button("Print on this device"));
  await waitFor(() => expect(printed).toHaveLength(1));
  await waitFor(async () => expect(await jobs()).toEqual([]));
  expect(screen.queryByText(/two come out/)).toBeNull();
  await closeWindow();

  // The next pallet's sticker is taken by a station that never finishes.
  fireEvent.click(await button("Next pallet"));
  fireEvent.click(await button("Full"));
  await screen.findByText("Waiting to print at Bay B");
  await server("mutation", "prints:claim", { bay: b });
  await act(() => refresh());
  await screen.findByText("Printing at Bay B");
  await pass(CLAIM_MS);
  await screen.findByText(UNTAKEN);
  fireEvent.click(await button("Print on this device"));
  await screen.findByText(
    "The station may print it too. If two come out, throw one away.",
  );
});

const savedSticker = async () =>
  (await world.rows("stockSettings"))[0]!.sticker;

const press = async (role: "switch" | "radio", name: string) => {
  fireEvent.click(screen.getByRole(role, { name }));
};

it("shows each switch on the sticker at once", async () => {
  const view = render(
    <StickerSettingsScreen />,
    "/en/storage-map/settings/sticker",
  );
  const stickers = () =>
    view.container.querySelectorAll("[data-sticker]").length;
  const text = () => view.container.querySelector("[data-sticker]")!;
  await screen.findByRole("switch", { name: "Customer name" });
  expect(stickers()).toBe(1);
  expect(text().textContent).toContain("ลูกค้า");
  expect(text().querySelector("[data-bars]")).not.toBeNull();
  expect(text().querySelector("[data-ring]")).not.toBeNull();
  await press("switch", "Customer name");
  await waitFor(() => expect(text().textContent).not.toContain("ลูกค้า"));
  await press("switch", "Product barcode");
  await waitFor(() => expect(text().querySelector("[data-bars]")).toBeNull());
  await press("switch", "Made on");
  await waitFor(() => expect(text().textContent).not.toContain("ผลิต"));
  await press("radio", "Number");
  await waitFor(() =>
    expect(text().querySelector("[data-colour='none']")?.textContent).toBe("7"),
  );
  await press("radio", "Printed");
  await waitFor(() =>
    expect(text().querySelector("[data-colour='printer']")).not.toBeNull(),
  );
  await press("radio", "2");
  await waitFor(() => expect(stickers()).toBe(2));

  // And the bays, by name.
  await waitFor(async () =>
    expect(await savedSticker()).toMatchObject({ copies: 2 }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Name of a new bay" }), {
    target: { value: "Front" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add the bay" }));
  await screen.findByRole("link", { name: "Open the print station of Front" });
  expect((await axe(view.container)).violations).toEqual([]);
});

it("leaves the switches on while one saves, and saves what was tapped meanwhile", async () => {
  render(<StickerSettingsScreen />, "/en/storage-map/settings/sticker");
  const toggle = await screen.findByRole("switch", { name: "Customer name" });
  toggle.focus();
  fireEvent.click(toggle);
  // At once, before the server answered: nothing is switched off.
  for (const control of [
    ...screen.getAllByRole("switch"),
    ...screen.getAllByRole("radio"),
  ])
    expect(control).toHaveProperty("disabled", false);
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(screen.getByRole("switch", { name: "Product barcode" }));
  fireEvent.click(screen.getByRole("switch", { name: "Made on" }));
  await waitFor(async () =>
    expect(await savedSticker()).toEqual({
      customer: false,
      barcode: false,
      madeOn: false,
    }),
  );
});
