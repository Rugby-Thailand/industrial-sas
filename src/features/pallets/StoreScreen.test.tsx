/** Storing with a phone, on the real functions of the server. */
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

import {
  asked,
  late,
  refresh,
  refused,
  signIn,
} from "@tests/fixtures/live-convex";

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
    navigationPermissions: [],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  usePathname: () => window.location.pathname.slice(3),
  useRouter: () => ({
    push() {},
    replace() {},
    back: () => window.history.back(),
  }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { ConnectionStallContext } from "@/components/system/connectionStall";
import { appHistoryIndex, trackAppHistory } from "@/lib/browser/appHistory";
import {
  historyRefs,
  packingRefs,
  palletRefs,
  problemRefs,
} from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import * as handling from "../../../convex/stock/handling";
import * as packing from "../../../convex/stock/packing";
import * as settings from "../../../convex/stock/settings";
import { StoreScreen } from ".";
import { loadMemory } from "./loadMemory";
import { nativeBack } from "@tests/fixtures/native-back";
import { scannerKeys } from "@tests/fixtures/scanner";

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
const START = "/en/storage-map/store";

let world: Awaited<ReturnType<typeof createStockWorld>>;
let palletId: Id<"finishedGoodsPallets">;
let stopHistory = () => {};
/** The next write does not get to the server, or its answer does not. */
let lose: "request" | "answer" | undefined;
/** So many milliseconds an answer takes. */
let slow: number;
let requests = 0;

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.movePallets", "stock.handleGoods"]);
  lose = undefined;
  slow = 0;
  await usualPallet(world, world.products.film);
  palletId = await packOne();
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [palletRefs.putAway, "handling:putAway"],
    [palletRefs.confirm, "handling:confirm"],
    [palletRefs.setPoleHeight, "handling:setPoleHeight"],
    [packingRefs.change, "packing:change"],
    [historyRefs.undo, "history:undo"],
    [problemRefs.report, "problems:report"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      if (lose === "request") {
        lose = undefined;
        throw new Error("Connection lost");
      }
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
      await refresh();
      if (lose === "answer") {
        lose = undefined;
        throw new Error("Connection lost");
      }
      return answer;
    });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", START);
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const write = (fn: unknown, args: object) =>
  call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `elsewhere-${++requests}`,
    ...args,
  });
let jobId: Id<"stockPackJobs"> | undefined;
async function packOne() {
  if (!jobId || !(await world.get(jobId)))
    jobId = await insertPackJob(world, "FO-1", {
      productId: world.products.film,
      ordered: 10_000,
      perPallet: 400,
    });
  return (
    expectAllowed(
      await write(packing.full, {
        jobId,
        buildingId: world.buildingId,
        pieces: 400,
      }),
    ) as { palletIds: Id<"finishedGoodsPallets">[] }
  ).palletIds[0]!;
}
const rule = async (flow: object) =>
  expectWritten(await write(settings.save, { set: { flow } }));
const storeElsewhere = (id: Id<"finishedGoodsPallets">, place: "A01" | "A02") =>
  act(async () => {
    expectWritten(
      await write(handling.putAway, {
        buildingId: world.buildingId,
        locationId: world.places[place].id,
        palletIds: [id],
        how: "PLACE",
      }),
    );
    await refresh();
  });
const pallet = async () =>
  (await world.get(palletId)) as Doc<"finishedGoodsPallets">;

const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <StoreScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
const press = async (name: string | RegExp) => {
  await screen.findByRole("button", { name });
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
/** A hand scanner: the letters and Enter, faster than any finger. */
const scan = (code: string) =>
  act(async () => {
    scannerKeys(code);
  });
const spotInAddress = () =>
  new URLSearchParams(window.location.search).get("spot");
/** The pallet's page, once its spot is offered. */
const open = async () => {
  await press("Next: P-000001");
  await waitFor(() => expect(spotInAddress()).not.toBeNull());
  return (await world.get(spotInAddress() as Id<"locations">))!.code as string;
};

it("stores with one scan and one tap, keeps the spot over a reload, and undoes", async () => {
  const { container } = show();
  expect(await screen.findByText("1 waits")).toBeVisible();
  await scan("P-000001");
  await waitFor(() => expect(spotInAddress()).not.toBeNull());
  const chosen = spotInAddress();

  cleanup();
  const again = show();
  await screen.findByRole("button", { name: "It stands here" });
  expect(spotInAddress()).toBe(chosen);
  expect((await axe(again.container)).violations).toEqual([]);

  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect((await pallet()).status).toBe("STORED");
  await press("Undo");
  await screen.findByRole("button", { name: "It stands here" });
  expect((await pallet()).status).not.toBe("STORED");
  expect(container).toBeDefined();
});

it("shows the way to the spot without the whole layout", async () => {
  await world.drawDoor();
  show();
  const spot = await open();
  const name = `The way from the nearest door to ${spot}`;
  expect(await screen.findByRole("img", { name })).toBeVisible();

  // A reload asks for no new spot, only for the way to this one.
  cleanup();
  show();
  expect(await screen.findByRole("img", { name })).toBeVisible();
  expect([...asked].filter((one) => one.includes("layout"))).toEqual([]);
});

it("goes back to the list with Back", async () => {
  show();
  await open();
  await nativeBack();
  expect(window.location.search).toBe("");
  expect(await screen.findByText("Scan the sticker of a pallet")).toBeVisible();
});

it("says which spot was scanned before the pallet", async () => {
  show();
  await screen.findByText("Scan the sticker of a pallet");
  await scan("A02");
  expect(
    await screen.findByText("Spot A02. Now scan the pallet."),
  ).toBeVisible();
  await scan("P-000001");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(screen.getByText("A02")).toBeVisible();
});

it("asks which is meant when another label is scanned", async () => {
  show();
  const offered = await open();
  const other = offered === "A02" ? "A01" : "A02";
  await scan(other);
  expect(await screen.findByText("Another label")).toBeVisible();
  await nativeBack();
  await screen.findByRole("button", { name: "It stands here" });
  await scan(other);
  await press(`It stands in ${other}`);
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(screen.getByText(other)).toBeVisible();
});

it("goes on with the next scan after that question, and Back as before", async () => {
  const next = await packOne();
  show();
  const offered = await open();
  const other = offered === "A02" ? "A01" : "A02";
  const before = window.history.length;
  // As slow as a server is: Back arrives long before the answer.
  slow = 100;
  await scan(other);
  await press(`It stands in ${other}`);
  expect(await screen.findByText("Stored")).toBeVisible();
  await waitFor(() =>
    expect(new URLSearchParams(window.location.search).get("label")).toBeNull(),
  );
  // The page takes its mark of an unfinished write out of the history.
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await scan((await world.get(next))!.code);
  expect(
    await screen.findByRole("heading", { name: "P-000002" }),
  ).toBeVisible();
  // The question and the write have left nothing to go back through.
  expect(appHistoryIndex()).toBe(1);
  expect(window.history.length).toBeLessThanOrEqual(before + 1);
  await nativeBack();
  expect(await screen.findByText("1 waits")).toBeVisible();
});

/** One that leaves sooner than the others stands on A02. */
async function soonerOnA02() {
  const soon = await insertPackJob(world, "FO-9", {
    ...{ productId: world.products.film, ordered: 400, perPallet: 400 },
    deliveryOn: "2026-12-20",
  });
  const { palletIds } = expectAllowed(
    await write(packing.full, {
      ...{ jobId: soon, buildingId: world.buildingId, pieces: 400 },
    }),
  ) as { palletIds: Id<"finishedGoodsPallets">[] };
  await storeElsewhere(palletIds[0]!, "A02");
}

it("says in red that a pallet would stand in front of one that leaves sooner", async () => {
  await rule({ deep: "skip" });
  await soonerOnA02();
  show();
  expect(await open()).not.toBe("A02");
  expect(screen.queryByText(/leaves sooner/)).not.toBeInTheDocument();
  await scan("A02");
  expect(
    await screen.findByText("In front of 1 that leaves sooner"),
  ).toBeVisible();
  await press("Put it here anyway");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(screen.getByText("A02")).toBeVisible();
});

it("says it too when the pallet has a place that is kept for it", async () => {
  await rule({ deep: "skip" });
  await soonerOnA02();
  expectWritten(
    await write(handling.putAway, {
      ...{ buildingId: world.buildingId, locationId: world.places.A01.id },
      ...{ palletIds: [palletId], how: "RESERVE" },
    }),
  );
  show();
  await scan("P-000001");
  expect(await screen.findByText("A place is kept here")).toBeVisible();
  await scan("A02");
  expect(
    await screen.findByText("In front of 1 that leaves sooner"),
  ).toBeVisible();
  await press("Put it here anyway");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(screen.getByText("A02")).toBeVisible();
});

it("has no way to put it there where rows have to stay free", async () => {
  await rule({ deep: "must" });
  await soonerOnA02();
  show();
  const offered = await open();
  await scan("A02");
  expect(
    await screen.findByText(
      "At A02, P-000001 would stand in front of 1 pallet that leaves sooner.",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "It stands in A02" }),
  ).toBeDisabled();
  await press(`It goes in ${offered}`);
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("stores on the label alone when the label is a must", async () => {
  await rule({ label: "must" });
  show();
  const offered = await open();
  expect(
    screen.queryByRole("button", { name: "It stands here" }),
  ).not.toBeInTheDocument();
  await scan(offered);
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("asks the number first when counting is a must", async () => {
  await rule({ count: "must" });
  show();
  await press("Next: P-000001");
  expect(await screen.findByText("How many are on P-000001?")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Pieces"), {
    target: { value: "380" },
  });
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(
    screen.getByText("The number changed. Print the sticker again."),
  ).toBeVisible();
  expect((await pallet()).quantity).toBe(380);
});

/** Another phone at the bay says another number. */
const countElsewhere = (pieces: number) =>
  act(async () => {
    expectWritten(await write(packing.change, { palletId, pieces }));
    await refresh();
  });
const counting = async () => {
  await rule({ count: "must" });
  show();
  await press("Next: P-000001");
  await screen.findByText("How many are on P-000001?");
};

it("starts the count again when another phone counted meanwhile", async () => {
  await counting();
  fireEvent.change(screen.getByLabelText("Pieces"), {
    target: { value: "390" },
  });
  await countElsewhere(380);
  expect(
    await screen.findByText("Somebody else counted it: 380 now"),
  ).toBeVisible();
  expect(screen.getByLabelText("Pieces")).toHaveValue("380");
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect((await pallet()).quantity).toBe(380);
});

it("shows the new number to somebody who has typed nothing", async () => {
  await counting();
  await countElsewhere(380);
  await waitFor(() =>
    expect(screen.getByLabelText("Pieces")).toHaveValue("380"),
  );
  expect(screen.queryByText(/Somebody else counted/)).toBeNull();
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("asks a confirmed number again when the pallet has another", async () => {
  await counting();
  await press("Save 400");
  await screen.findByRole("button", { name: "It stands here" });
  await countElsewhere(380);
  expect(await screen.findByText("How many are on P-000001?")).toBeVisible();
  expect(screen.getByText("Somebody else counted it: 380 now")).toBeVisible();
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect((await pallet()).quantity).toBe(380);
});

it("asks again also where nobody had to count", async () => {
  show();
  await press("Next: P-000001");
  fireEvent.click(
    await screen.findByRole("button", { name: "Change the number of pieces" }),
  );
  await press("Save 400");
  await screen.findByRole("button", { name: "It stands here" });
  await countElsewhere(380);
  expect(await screen.findByText("How many are on P-000001?")).toBeVisible();
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect((await pallet()).quantity).toBe(380);
});

it("asks of each job when the pallet that is counted is shared", async () => {
  await rule({ count: "must" });
  const first = (await world.get(jobId!))!;
  const more = await insertPackJob(world, "FO-2", {
    productId: world.products.film,
    customerId: first.customerId,
    ordered: 1_000,
    perPallet: 400,
  });
  const shared = (
    expectAllowed(
      await write(packing.full, {
        jobId,
        buildingId: world.buildingId,
        pieces: 300,
        also: [{ jobId: more, pieces: 100 }],
      }),
    ) as { palletIds: Id<"finishedGoodsPallets">[] }
  ).palletIds[0]!;
  show();
  await screen.findByText("2 wait");
  await scan((await world.get(shared))!.code);
  await screen.findByRole("button", { name: "Save 400" });
  fireEvent.change(screen.getByLabelText("Pieces of FO-2"), {
    target: { value: "80" },
  });
  await press("Save 380");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(await world.get(shared)).toMatchObject({
    status: "STORED",
    quantity: 380,
    jobs: [
      { jobId, pieces: 300 },
      { jobId: more, pieces: 80 },
    ],
  });
});

it("shows the next spot at once when another phone was faster", async () => {
  // A02 takes two pallets.
  const others = [await packOne(), await packOne()];
  show();
  await screen.findByText("3 wait");
  await scan("A02");
  await screen.findByText("Spot A02. Now scan the pallet.");
  await scan("P-000001");
  await waitFor(() => expect(spotInAddress()).toBe(world.places.A02.id));
  for (const other of others) await storeElsewhere(other, "A02");
  expect(await screen.findByRole("alert")).toHaveTextContent("A02 is taken");
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("never asks about the spot before the one that was just tapped", async () => {
  await world.t.run(async (ctx) => {
    for (const code of ["A01", "A02"] as const)
      await ctx.db.patch(world.places[code].zoneId, { rowName: "A" });
  });
  show();
  const to = (await open()) === "A01" ? "A02" : "A01";
  const isShown = () => screen.queryByText(to, { selector: "p" }) !== null;
  expect(isShown()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: `Spot ${to}, free` }));
  // The answer about it is still on its way.
  expect(isShown()).toBe(true);
  expect(screen.getByRole("button", { name: "Spot is taken" })).toBeDisabled();
  await press("Spot is taken");
  expect(await screen.findByText(`Something stands in ${to}?`)).toBeVisible();
});

it("does not store on a spot that was just tapped before it says what stands behind", async () => {
  await rule({ deep: "skip" });
  await soonerOnA02();
  await world.t.run(async (ctx) => {
    for (const code of ["A01", "A02"] as const)
      await ctx.db.patch(world.places[code].zoneId, { rowName: "A" });
  });
  show();
  await screen.findByRole("button", { name: "Next: P-000001" });
  await scan("A01");
  await screen.findByText("Spot A01. Now scan the pallet.");
  await scan("P-000001");
  let answer = () => {};
  const waits = new Promise<void>((resolve) => (answer = resolve));
  late.set("stock/storing:spotFor", waits);
  fireEvent.click(await screen.findByRole("button", { name: /^Spot A02/ }));
  await scan("A02");
  expect(
    await screen.findByText("That did not work. Scan it again."),
  ).toBeVisible();
  expect((await pallet()).status).not.toBe("STORED");
  late.clear();
  await act(async () => answer());
  expect(
    await screen.findByText("In front of 1 that leaves sooner"),
  ).toBeVisible();
  await scan("A02");
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("does not report the next spot when the one in question filled up", async () => {
  const others = [await packOne(), await packOne()];
  show();
  await screen.findByText("3 wait");
  await scan("A02");
  await screen.findByText("Spot A02. Now scan the pallet.");
  await scan("P-000001");
  await press("Spot is taken");
  await screen.findByText("Something stands in A02?");
  for (const other of others) await storeElsewhere(other, "A02");
  await waitFor(() => expect(spotInAddress()).not.toBe(world.places.A02.id));
  expect(screen.getByText("Something stands in A02?")).toBeVisible();
  await press("Report it, give me another");
  await screen.findByRole("button", { name: "It stands here" });
  expect(await world.rows("stockProblems")).toEqual([]);
});

it("says where it stands when it was stored on another screen", async () => {
  show();
  await open();
  await storeElsewhere(palletId, "A01");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(screen.getByText("A01")).toBeVisible();
});

it("can tap again after a request that was lost, and sees one that arrived", async () => {
  show();
  await open();
  lose = "request";
  await press("It stands here");
  expect(await screen.findByRole("alert")).toBeVisible();
  expect((await pallet()).status).not.toBe("STORED");
  lose = "answer";
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
});

it("has no storing when storing is off", async () => {
  await rule({ store: "off" });
  show();
  expect(await screen.findByText("Storing is switched off")).toBeVisible();
});

/** A spot that takes nothing, as somebody set it on the map. */
const close = (...codes: PlaceCode[]) =>
  world.t.run(async (ctx) => {
    for (const code of codes)
      await ctx.db.insert("stockPlaceSettings", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        locationId: world.places[code].id,
        closedReason: "Wet floor",
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      });
  });
const ALL_BUT_A02 = ["A01", "SH1", "OUT", "DRY"] as const;

it("says that the last free spot is full now, with no dead button", async () => {
  await close(...ALL_BUT_A02);
  const others = [await packOne(), await packOne()];
  show();
  await screen.findByText("3 wait");
  await scan("P-000001");
  await screen.findByRole("button", { name: "It stands here" });
  for (const other of others) await storeElsewhere(other, "A02");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "A02 is full now. No other spot is free.",
  );
  for (const name of ["It stands here", "Another spot", "Spot is taken"])
    await waitFor(() =>
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument(),
    );
  expect(screen.getByRole("button", { name: "Scan label" })).toBeEnabled();
});

it("says so when somebody asks for another spot and there is none", async () => {
  await close(...ALL_BUT_A02);
  show();
  await open();
  await press("Another spot");
  expect(await screen.findByText("No other spot is free.")).toBeVisible();
});

it("takes a scanned label when no spot is offered, and every scan after it", async () => {
  await close("A01", "A02", "SH1", "OUT", "DRY");
  const next = await packOne();
  show();
  await press("Next: P-000001");
  expect(
    await screen.findByText("No free spot in A takes this pallet"),
  ).toBeVisible();
  await scan("A01");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "A01 is closed: Wet floor",
  );
  await scan("A02");
  await waitFor(() => expect(spotInAddress()).toBe(world.places.A02.id));
  await scan((await world.get(next))!.code);
  expect(
    await screen.findByRole("heading", { name: "P-000002" }),
  ).toBeVisible();
});

it("works in the building this phone works in, and names the other one", async () => {
  loadMemory.write(world.warehouseId, {
    truckId: null,
    buildingId: world.otherBuildingId,
  });
  const view = show();
  expect(await screen.findByText("Nothing waits")).toBeVisible();
  expect(view.container.querySelector(".bay-check")).not.toBeNull();
  expect(
    screen.getByRole("button", { name: "Building B, change the building" }),
  ).toBeVisible();
  // Offline never shows the all-clear bay illustration, even with a cached answer.
  view.unmount();
  const offline = renderWithIntl(
    <ConnectionStallContext value="dropped">
      <NavigationGuardProvider>
        <StoreScreen />
      </NavigationGuardProvider>
    </ConnectionStallContext>,
    { locale: "en", workspace: false },
  );
  expect(await screen.findByText("Nothing waits")).toBeVisible();
  expect(offline.container.querySelector(".bay-check")).toBeNull();
  offline.unmount();
  const online = show();
  expect(await screen.findByText("Nothing waits")).toBeVisible();
  await press("1 waits in A");
  expect(await screen.findByText("1 waits")).toBeVisible();
  expect(online.container.querySelector(".bay-check")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Building A, change the building" }),
  ).toBeVisible();
  // It stays the choice of this phone.
  cleanup();
  show();
  expect(await screen.findByText("1 waits")).toBeVisible();
  // Also when it was chosen before, and another one was loaded at since.
  cleanup();
  for (const buildingId of [world.buildingId, world.otherBuildingId])
    loadMemory.write(world.warehouseId, { truckId: null, buildingId });
  show();
  await press("1 waits in A");
  expect(await screen.findByText("1 waits")).toBeVisible();
  cleanup();
  show();
  expect(await screen.findByText("1 waits")).toBeVisible();
});

it("says nothing about buildings where there is one", async () => {
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  show();
  await screen.findByText("1 waits");
  expect(
    screen.queryByRole("button", { name: /change the building/ }),
  ).not.toBeInTheDocument();
});

it("tells somebody who may not count who has to", async () => {
  await rule({ count: "must" });
  who.rights = new Set(["stock.movePallets"]);
  show();
  await press("Next: P-000001");
  expect(
    await screen.findByText("Somebody who packs has to count it first"),
  ).toBeVisible();
  expect(screen.queryByText("You may not store pallets")).toBeNull();
});

it("tells somebody who may not store that first, before any counting", async () => {
  await rule({ count: "must" });
  who.rights = new Set(["stock.handleGoods"]);
  show();
  await press("Next: P-000001");
  expect(await screen.findByText("You may not store pallets")).toBeVisible();
  expect(screen.queryByText("How many are on P-000001?")).toBeNull();
});

it("has no camera button on a question that ignores a scan", async () => {
  show();
  const offered = await open();
  expect(screen.getByRole("button", { name: "Scan" })).toBeVisible();
  await scan(offered === "A02" ? "A01" : "A02");
  await screen.findByText("Another label");
  expect(screen.queryByRole("button", { name: "Scan" })).toBeNull();
});

it("asks again when somebody comes back after a minute", async () => {
  await close("A01", "A02", "SH1", "OUT", "DRY");
  show();
  await press("Next: P-000001");
  await screen.findByText("No free spot in A takes this pallet");
  const visible = (state: "hidden" | "visible") =>
    act(async () => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  // A spot is opened again while the phone is in a pocket.
  await world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("stockPlaceSettings").collect())
      if (row.locationId === world.places.A02.id) await ctx.db.delete(row._id);
  });
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await visible("hidden");
  clock.mockReturnValue(now + 61_000);
  await visible("visible");
  clock.mockRestore();
  await waitFor(() => expect(spotInAddress()).toBe(world.places.A02.id));
});

it("asks the height on the pole before the first spot where that is a must", async () => {
  await rule({ height: "must" });
  const { container } = show();
  await press("Next: P-000001");
  expect(await screen.findByText("How high is it on the pole?")).toBeVisible();
  expect(screen.queryByRole("button", { name: "It stands here" })).toBeNull();
  expect((await axe(container)).violations).toEqual([]);
  await press(/^Low/);
  await press("It stands here");
  expect(await screen.findByText("Stored")).toBeVisible();
  expect((await pallet()).heightMm).toBe(900);
});

it("keeps the spot that was scanned before the height, where it is high enough", async () => {
  await rule({ height: "must" });
  const { id } = world.places.A02;
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    `${START}?pallet=${palletId}&spot=${id}`,
  );
  show();
  await press(/^Low/);
  await screen.findByRole("button", { name: "It stands here" });
  expect(spotInAddress()).toBe(id);
});

it("changes the height where it can be skipped, and Back leaves it alone", async () => {
  await rule({ height: "skip" });
  show();
  await open();
  const before = (await pallet()).heightMm;
  const word = /^Height on the pole: /;
  await press(word);
  expect(await screen.findByText("How high is it on the pole?")).toBeVisible();
  await nativeBack();
  expect(
    await screen.findByRole("button", { name: "It stands here" }),
  ).toBeVisible();
  expect((await pallet()).heightMm).toBe(before);
  await press(word);
  await press(/^High/);
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Height on the pole: High. Change it",
      }),
    ).toBeVisible(),
  );
  expect((await pallet()).heightMm).toBe(2_200);
});
