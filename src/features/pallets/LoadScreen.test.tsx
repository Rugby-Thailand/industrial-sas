/** The loading screen on the real functions of the server, as a loader uses it. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { axe } from "jest-axe";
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
import { loadRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { CANCELLED_BLOCK } from "../../../convex/model/stock/reasons";
import * as handling from "../../../convex/stock/handling";
import * as loads from "../../../convex/stock/loads";
import * as packing from "../../../convex/stock/packing";
import * as settings from "../../../convex/stock/settings";
import { JobsScreen, LoadScreen } from ".";
import { stickerCode } from "./Sticker";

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
type Job = Id<"stockPackJobs">;
const JOBS = "/en/storage-map/jobs";
const PAGE = "/en/storage-map/load?from=map#bay";
const at = (truckId: string) =>
  `/en/storage-map/load?from=map&truck=${truckId}#bay`;
const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

let world: Awaited<ReturnType<typeof createStockWorld>>;
let siam: Job;
let hana: Job;
/** Two pallets for Siam and one for Hana, all of 400 pieces. */
let s: PalletId[];
let h: PalletId;
let stopHistory = () => {};
/** Holds the answer of the next writes until the test lets them through. */
let hold: Promise<void> | undefined;
let requests = 0;

/** Somebody else does something, on another phone or on the storage map. */
const ask = async (fn: unknown, args: object) => {
  const answer = await call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `other-${++requests}`,
    ...args,
  });
  await act(refresh);
  return answer;
};
const done = async (fn: unknown, args: object) =>
  expectWritten(await ask(fn, args)) as Id<"stockShipments">;
const inBuilding = () => ({ buildingId: world.buildingId });

async function newJob(number: string, name: string, deliveryOn = day()) {
  const jobId = await insertPackJob(world, number, {
    productId: world.products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn,
  });
  const { customerId } = (await world.get(jobId))!;
  await world.t.run((ctx) => ctx.db.patch(customerId, { name }));
  return jobId;
}
async function pack(jobId: Job) {
  const answer = await call(world, packing.full, {
    warehouseId: world.warehouseId,
    requestId: `pack-${++requests}`,
    ...{ ...inBuilding(), jobId, pieces: 400 },
  });
  const { palletIds } = expectAllowed(answer) as { palletIds: PalletId[] };
  return palletIds[0]!;
}

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "stock.planWork"]);
  hold = undefined;
  // One building, as most sites have. A test of two opens the other again.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  siam = await newJob("FO-1", "Siam");
  hana = await newJob("FO-2", "Hana");
  s = [await pack(siam), await pack(siam)];
  h = await pack(hana);
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [loadRefs.put, "loads:put"],
    [loadRefs.takeOff, "loads:takeOff"],
    [loadRefs.leave, "loads:leave"],
    [loadRefs.takeBack, "loads:takeBack"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      await hold;
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", JOBS);
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", PAGE);
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const url = () =>
  window.location.pathname + window.location.search + window.location.hash;
const show = (page: ReactNode = <LoadScreen />) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    workspace: false,
  });
const button = (name: string | RegExp) => screen.findByRole("button", { name });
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
/** The picture of one pallet: what it says, and whether it is on. */
const picture = async (id: PalletId) => button(new RegExp(await codeOf(id)));
const isOn = async (...ids: PalletId[]) => {
  for (const id of ids)
    await waitFor(async () =>
      expect(await picture(id)).toHaveAccessibleName(/, on the truck/),
    );
};
const isFree = async (...ids: PalletId[]) => {
  for (const id of ids)
    await waitFor(async () =>
      expect(await picture(id)).toHaveAccessibleName(/, not on the truck/),
    );
};
const leaves = (count: number) => press(`Truck leaves with ${count}`);
const trucks = async () =>
  (await world.rows("stockShipments")) as Doc<"stockShipments">[];
const sendings = async () =>
  ((await world.rows("stockDispatches")) as Doc<"stockDispatches">[])
    .filter(({ undoneAt }) => undoneAt === undefined)
    .map(({ to, pallets }) => ({
      to: to && "name" in to ? to.name : "",
      pallets: pallets.length,
    }));
const hasLeft = () =>
  screen.findByRole("heading", { level: 1, name: "Truck left" });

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

describe("a customer or a pallet", () => {
  it("is on with one tap, and the truck leaves with a second", async () => {
    const { container } = show();
    expect(await button(/^Siam/)).toHaveAttribute("aria-pressed", "false");
    expect(await button("Tap what goes on")).toBeDisabled();
    await press(/^Siam/);
    await isOn(...s);
    await isFree(h);
    const [truck] = await trucks();
    expect(truck).toMatchObject({ status: "LOADING" });
    await waitFor(() => expect(url()).toBe(at(truck!._id)));
    expect((await axe(container)).violations).toEqual([]);

    await leaves(2);
    expect(await hasLeft()).toBeVisible();
    expect(await sendings()).toEqual([{ to: "Siam", pallets: 2 }]);
    // 200 of the 1,000 pieces are not made yet.
    expect(await screen.findByText("200 to make")).toBeVisible();
    expect(url()).toBe(at(truck!._id));
    expect((await axe(container)).violations).toEqual([]);

    // The next truck starts empty, and this one is in the list below.
    await press("Next truck");
    expect(await button("Tap what goes on")).toBeDisabled();
    expect(url()).toBe(PAGE);
    expect(await screen.findByText("Left today")).toBeVisible();
    await isFree(h);
  });

  it("shows at once what was tapped, before the server answers", async () => {
    show();
    await button(/^Siam/);
    let letThrough = () => {};
    hold = new Promise((resolve) => {
      letThrough = resolve;
    });
    await press(/^Siam/);
    await press(/^Hana/);
    await isOn(...s, h);
    // Both go on the one truck that the first tap opens.
    await act(async () => letThrough());
    await waitFor(async () =>
      expect(await world.rows("stockShipmentPallets")).toHaveLength(3),
    );
    expect(await trucks()).toHaveLength(1);
    await leaves(3);
    await hasLeft();
    expect(await sendings()).toEqual(
      expect.arrayContaining([
        { to: "Siam", pallets: 2 },
        { to: "Hana", pallets: 1 },
      ]),
    );
  });

  it("stays on when it is tapped twice, and leaves once", async () => {
    show();
    const siamRow = await button(/^Siam/);
    fireEvent.click(siamRow);
    fireEvent.click(siamRow);
    await isOn(...s);
    const go = await button("Truck leaves with 2");
    fireEvent.click(go);
    fireEvent.click(go);
    await hasLeft();
    expect(await sendings()).toHaveLength(1);
    expect(await trucks()).toHaveLength(1);
  });

  it("is off again with a tap on the customer, and the truck is over", async () => {
    show();
    await press(/^Hana/);
    await isOn(h);
    await waitFor(() => expect(url()).not.toBe(PAGE));
    await new Promise((resolve) => setTimeout(resolve, 620));
    await press(/^Hana/);
    await isFree(h);
    await waitFor(async () =>
      expect(await trucks()).toMatchObject([{ status: "CANCELLED" }]),
    );
    // The next pallet opens another truck without a word.
    await press(/^Siam/);
    await isOn(...s);
    await waitFor(async () => expect(await trucks()).toHaveLength(2));
    await leaves(2);
    await hasLeft();
  });

  it("is asked about once when only some of a customer's are on", async () => {
    show();
    fireEvent.click(await picture(s[0]!));
    await isOn(s[0]!);
    await isFree(s[1]!);
    await leaves(1);
    expect(await screen.findByText("Siam, 1 / 2")).toBeVisible();
    // Back is not an answer: the truck stands there as before.
    await nativeBack();
    expect(screen.queryByText("Siam, 1 / 2")).toBeNull();
    expect(await sendings()).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 620));
    await leaves(1);
    await press("1 stays here");
    await hasLeft();
    expect(await sendings()).toEqual([{ to: "Siam", pallets: 1 }]);
    expect(screen.getByText("1 still here")).toBeVisible();
  });

  it("takes the rest along when all of them are on", async () => {
    show();
    fireEvent.click(await picture(s[0]!));
    await isOn(s[0]!);
    await leaves(1);
    await press("All 2 are on");
    await hasLeft();
    expect(await sendings()).toEqual([{ to: "Siam", pallets: 2 }]);
  });

  it("goes only in part, and the rest keeps its number", async () => {
    show();
    fireEvent.click(await picture(h));
    await isOn(h);
    await new Promise((resolve) => setTimeout(resolve, 620));
    fireEvent.click(await picture(h));
    await press("Only some of it goes");
    const pieces = await screen.findByLabelText("Pieces for this truck");
    fireEvent.change(pieces, { target: { value: "150" } });
    expect(
      await screen.findByText("250 pcs stay here on the same sticker"),
    ).toBeVisible();
    await press("Load 150 pcs");
    await waitFor(async () =>
      expect(await picture(h)).toHaveAccessibleName(/150 of 400/),
    );
    await leaves(1);
    await hasLeft();
    expect(await sendings()).toEqual([{ to: "Hana", pallets: 1 }]);
    expect(await world.get(h)).toMatchObject({ quantity: 250 });
  });

  it("comes off again when somebody says so", async () => {
    show();
    await press(/^Siam/);
    await isOn(...s);
    fireEvent.click(await picture(s[1]!));
    await press("Take it off");
    await isFree(s[1]!);
    await isOn(s[0]!);
  });
});

describe("a hand scanner", () => {
  it("puts on what it reads, without a field and in any order", async () => {
    show();
    await button(/^Siam/);
    const second = await codeOf(h);
    // The square code of a sticker, and the number that is written on it.
    gun(stickerCode(s[1]!));
    gun(second);
    await isOn(s[1]!, h);
    expect(await screen.findByText(`${second} is on`)).toBeVisible();
    gun("P-999999");
    expect(
      await screen.findByText("No pallet with this number: P-999999"),
    ).toBeVisible();
    expect(await world.rows("stockShipmentPallets")).toHaveLength(2);
  });

  it("has to read every pallet where the building asks for it", async () => {
    await done(settings.save, { set: { scanLabels: true } });
    show();
    await press(/^Siam/);
    await isOn(...s);
    expect(await button("2 to scan")).toBeDisabled();
    gun(await codeOf(s[0]!));
    expect(await button("1 to scan")).toBeDisabled();
    gun(await codeOf(s[1]!));
    await leaves(2);
    await hasLeft();
  });
});

describe("a change of the rule", () => {
  const rule = (scan: "off" | "skip" | "must") =>
    done(settings.save, { set: { flow: { scan } } });

  it("is followed by the open window, without a reload", async () => {
    show();
    await press(/^Siam/);
    await isOn(...s);
    expect(await button("Truck leaves with 2")).toBeEnabled();

    await rule("must");
    expect(await button("2 to scan")).toBeDisabled();
    expect(screen.getByText("Scan each pallet, in any order")).toBeVisible();

    await rule("off");
    expect(await button("Truck leaves with 2")).toBeEnabled();
    // Nothing to scan with, and nothing about it.
    expect(screen.queryByRole("button", { name: /camera/i })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();

    await rule("skip");
    expect(await screen.findByRole("textbox")).toBeVisible();
    await leaves(2);
    await hasLeft();
  });
});

describe("what somebody has to look at", () => {
  it("stops at a pallet on hold, and no tap passes it", async () => {
    await done(handling.hold, {
      ...inBuilding(),
      ...{ palletIds: [h], on: true, reason: CANCELLED_BLOCK },
    });
    const { container } = show();
    await button(/^Siam/);
    gun(await codeOf(h));
    const stop = await screen.findByRole("alert");
    expect(stop).toHaveTextContent("On hold");
    expect(stop).toHaveTextContent("Cancelled block");
    expect(stop).toHaveTextContent(await codeOf(h));
    expect(stop).toHaveFocus();
    expect(screen.queryByRole("button", { name: /Truck leaves/ })).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
    await press("Put it back");
    expect(await button(/^Siam/)).toBeVisible();
    gun(await codeOf(h));
    await screen.findByRole("alert");
    // Back is the same, also right after the server's answer.
    await waitFor(() => expect(url()).toContain("asked=1"));
    await nativeBack();
    expect(await button(/^Siam/)).toBeVisible();
    expect(url()).toBe(PAGE);
    expect(await world.rows("stockShipmentPallets")).toHaveLength(0);
  });

  it("turns red when a pallet on the truck is put on hold", async () => {
    show();
    await press(/^Siam/);
    await isOn(...s);
    await done(handling.hold, {
      ...inBuilding(),
      ...{ palletIds: [s[0]!], on: true, reason: "DAMAGED" },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Damaged");
    await press("Put it back");
    await isOn(s[1]!);
    await leaves(1);
    await hasLeft();
    expect(await sendings()).toEqual([{ to: "Siam", pallets: 1 }]);
  });

  it("stays red without a connection, and takes nothing on until it is off", async () => {
    show();
    await press(/^Hana/);
    await isOn(h);
    await done(handling.hold, {
      ...inBuilding(),
      ...{ palletIds: [h], on: true, reason: "DAMAGED" },
    });
    const stop = await screen.findByRole("alert");
    gun(await codeOf(s[0]!));
    hold = Promise.reject(new Error("offline"));
    hold.catch(() => {});
    await press("Put it back");
    await waitFor(() => expect(stop).toHaveTextContent(/try again/i));
    hold = undefined;
    // Later than the second tap of a double tap.
    await new Promise((resolve) => setTimeout(resolve, 650));
    await press("Put it back");
    expect(await button(/^Siam/)).toBeVisible();
    await isFree(...s);
    expect((await trucks())[0]).toMatchObject({ status: "CANCELLED" });
  });

  it("asks once about the same colour for another customer", async () => {
    for (const job of [siam, hana]) {
      const { customerId } = (await world.get(job))!;
      await world.t.run((ctx) => ctx.db.patch(customerId, { signColour: 8 }));
    }
    show();
    await press(/^Siam/);
    await isOn(...s);
    await press(/^Hana/);
    expect(
      await screen.findByText("Same colour, other customer"),
    ).toBeVisible();
    expect(
      screen.getByText(`${await codeOf(h)} goes to Hana, not to Siam.`),
    ).toBeVisible();
    await press("Leave it here");
    await isFree(h);
    await new Promise((resolve) => setTimeout(resolve, 620));
    await press(/^Hana/);
    await press("Take it along");
    await isOn(h);
    await leaves(3);
    await hasLeft();
  });

  it("asks once about a pallet of a later day", async () => {
    const later = await newJob("FO-3", "Proterial", day(3));
    const one = await pack(later);
    show();
    await press(/^Siam/);
    await isOn(...s);
    gun(await codeOf(one));
    expect(await screen.findByText("Not due yet")).toBeVisible();
    // A second sticker is not read while somebody is asked.
    gun(await codeOf(h));
    await press("Take it along");
    await isOn(one);
    await isFree(h);
  });

  it("only looks when the person may not load", async () => {
    await done(loads.put, { ...inBuilding(), palletIds: [h] });
    who.rights = new Set();
    show();
    expect(await screen.findByText("You may not load here")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Siam/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Scan pallets" })).toBeNull();
    expect(await screen.findByText("Being loaded")).toBeVisible();
  });
});

describe("two trucks", () => {
  it("shows what is on the other one, and does not take it", async () => {
    await done(loads.put, { ...inBuilding(), palletIds: [s[0]!] });
    show();
    expect(await picture(s[0]!)).toHaveAccessibleName(/on the other truck/);
    await press(/^Siam/);
    await isOn(s[1]!);
    expect(await trucks()).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 620));
    fireEvent.click(await picture(s[0]!));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /on another truck/,
    );
    await leaves(1);
    await hasLeft();
    expect(await sendings()).toEqual([{ to: "Siam", pallets: 1 }]);
  });

  it("says how many were taken by the other one a moment before", async () => {
    show();
    await button(/^Siam/);
    // Not on this screen yet: the other phone was faster.
    await call(world, loads.put, {
      warehouseId: world.warehouseId,
      requestId: "faster",
      ...{ ...inBuilding(), palletIds: [s[0]!] },
    });
    await press(/^Siam/);
    expect(await screen.findByText("1 pallet could not go on")).toBeVisible();
    await isOn(s[1]!);
  });

  it("goes on with a truck that another phone began", async () => {
    const truck = await done(loads.put, {
      ...{ ...inBuilding(), palletIds: [h] },
    });
    window.history.replaceState({}, "", at(truck));
    show();
    await isOn(h);
    await press(/^Siam/);
    await isOn(...s);
    await leaves(3);
    await hasLeft();
    expect(await trucks()).toHaveLength(1);
  });

  it("remembers the truck of this phone until it left", async () => {
    const first = show();
    await press(/^Hana/);
    await isOn(h);
    await waitFor(() => expect(url()).not.toBe(PAGE));
    const [truck] = await trucks();
    first.unmount();

    window.history.pushState({}, "", PAGE);
    const second = show();
    await isOn(h);
    expect(url()).toBe(at(truck!._id));
    // The other trucks are one tap away, and this one is among them.
    await press("Other trucks");
    expect(await screen.findByText("Being loaded")).toBeVisible();
    expect(url()).toBe(PAGE);
    await press(/1 pallet on/);
    await isOn(h);
    expect(url()).toBe(at(truck!._id));
    second.unmount();

    // It left on another phone, so this one starts a new truck.
    window.history.pushState({}, "", at(truck!._id));
    const third = show();
    await isOn(h);
    third.unmount();
    await done(loads.leave, { shipmentId: truck!._id });
    window.history.pushState({}, "", PAGE);
    show();
    expect(await button("Tap what goes on")).toBeDisabled();
    await waitFor(() => expect(url()).toBe(PAGE));
  });

  it("are seen above the jobs, with the way to load", async () => {
    const truck = await done(loads.put, {
      ...{ ...inBuilding(), palletIds: [h] },
    });
    window.history.replaceState({}, "", JOBS);
    show(<JobsScreen />);
    expect(await screen.findByText("Being loaded")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /1 pallet on/ }).getAttribute("href"),
    ).toContain(truck);
    expect(screen.getByRole("link", { name: "Load a truck" })).toHaveAttribute(
      "href",
      "/storage-map/load",
    );
  });
});

describe("a truck that has not left", () => {
  it("is on the screen again with its pallets", async () => {
    show();
    await press(/^Siam/);
    await isOn(...s);
    await leaves(2);
    await hasLeft();
    await press("It has not left");
    await isOn(...s);
    expect(await sendings()).toHaveLength(0);
    expect(
      screen.getByRole("heading", { level: 1, name: "On the truck" }),
    ).toBeVisible();
    await press(/^Hana/);
    await leaves(3);
    await hasLeft();
    expect(await sendings()).toHaveLength(2);
  });

  it("is found again among those that left today, also on another phone", async () => {
    const truck = await done(loads.put, {
      ...{ ...inBuilding(), palletIds: [h] },
    });
    await done(loads.leave, { shipmentId: truck });
    show();
    await press(/^1 pallet.*Hana/);
    await hasLeft();
    expect(url()).toBe(at(truck));
    await nativeBack();
    expect(url()).toBe(PAGE);
    await press(/^1 pallet.*Hana/);
    await press("It has not left");
    await isOn(h);
    expect(await sendings()).toHaveLength(0);
  });

  it("says why it cannot come back", async () => {
    const truck = await done(loads.put, {
      ...{ ...inBuilding(), palletIds: [h] },
    });
    await done(loads.leave, { shipmentId: truck });
    window.history.replaceState({}, "", at(truck));
    show();
    await hasLeft();
    // It left yesterday, as far as the books say.
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("stockHistory").collect())
        await ctx.db.patch(row._id, { at: row.at - DAY });
    });
    await press("It has not left");
    expect(await screen.findByRole("alert")).toHaveTextContent(/storage map/);
    expect(await sendings()).toHaveLength(1);
  });
});

it("asks which building the truck stands at, once for this phone", async () => {
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ACTIVE" }),
  );
  const first = show();
  expect(await screen.findByText("Choose the building")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Siam/ })).toBeNull();
  first.unmount();
  window.localStorage.setItem(
    `pallets:load:${world.warehouseId}`,
    JSON.stringify({ truckId: null, buildingId: world.buildingId }),
  );
  show();
  await press(/^Siam/);
  await isOn(...s);
});
