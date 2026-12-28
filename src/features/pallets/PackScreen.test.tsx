/** The packing screen on the real functions of the server, as a packer uses it. */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { axe } from "jest-axe";
import { NextIntlClientProvider } from "next-intl";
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
import { messagesFor } from "@/i18n/messages";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { historyRefs, packingRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import * as handling from "../../../convex/stock/handling";
import * as history from "../../../convex/stock/history";
import * as packing from "../../../convex/stock/packing";
import { JobsScreen, PackScreen } from ".";
import { ByLink } from "@tests/fixtures/by-link";
import { nativeBack } from "@tests/fixtures/native-back";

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
const JOBS = "/en/storage-map/jobs";
const PAGE = "/en/storage-map/pack?from=map#bay";
const at = (jobId: string) => `/en/storage-map/pack?from=map&job=${jobId}#bay`;

let world: Awaited<ReturnType<typeof createStockWorld>>;
let jobId: Id<"stockPackJobs">;
let stopHistory = () => {};
/** Holds the answer of the next writes until the test lets them through. */
let hold: Promise<void> | undefined;
/** The next write does not get to the server, or its answer does not. */
let lose: "request" | "answer" | undefined;
/** The writes that were sent, in this order. */
let sent: string[] = [];

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "stock.planWork"]);
  hold = lose = undefined;
  sent = [];
  // One building, as most sites have. A test of two opens the other again.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  jobId = await newJob("FO-1");
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [packingRefs.full, "packing:full"],
    [packingRefs.change, "packing:change"],
    [historyRefs.undo, "history:undo"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      await hold;
      sent.push(name);
      if (lose === "request") throw new Error("Connection lost");
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      if (lose === "answer") {
        lose = undefined;
        // The page hears of the change, but not that it was this one.
        await refresh();
        throw new Error("Connection lost");
      }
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

const newJob = (
  number: string,
  fields: Parameters<typeof insertPackJob>[2] = {},
) =>
  insertPackJob(world, number, {
    productId: world.products.film,
    ordered: 1000,
    perPallet: 400,
    ...fields,
  });
const url = () =>
  window.location.pathname + window.location.search + window.location.hash;
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <PackScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
const button = (name: string | RegExp) => screen.findByRole("button", { name });
/** Like a finger: a button that waits is tapped once it can be. */
const press = async (name: string | RegExp) => {
  await button(name);
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
const pieces = () => screen.findByLabelText("Pieces on the pallet");
const setPieces = async (value: string) =>
  fireEvent.change(await pieces(), { target: { value } });
/** The numbers on the screen after Full. */
const numbers = async () =>
  (await screen.findByRole("list", { name: "Pallet number" })).textContent;
const palletsNow = async () =>
  (await world.rows("finishedGoodsPallets")) as Doc<"finishedGoodsPallets">[];
const jobNow = async () => (await world.get(jobId))!;
/** The office changes the job while it is on this phone. */
const changeJob = (fields: Partial<Doc<"stockPackJobs">>) =>
  act(async () => {
    await world.t.run((ctx) => ctx.db.patch(jobId, fields));
    await refresh();
  });
/** Somebody else packs a pallet of the job. */
const packElsewhere = (pieces: number) =>
  act(async () => {
    expectWritten(
      await call(world, packing.full, {
        warehouseId: world.warehouseId,
        requestId: crypto.randomUUID(),
        jobId,
        buildingId: world.buildingId,
        pieces,
      }),
    );
    await refresh();
  });
/** The page is opened again on this device, without a job in its address. */
const openAgain = () => {
  cleanup();
  window.history.pushState({}, "", PAGE);
  return show();
};
/** Chooses the job from the list and waits for its number. */
async function open(number = "FO-1") {
  const view = show();
  await press(new RegExp(number));
  await pieces();
  return view;
}

it("asks for the job once, and every Full is a pallet with its own number", async () => {
  await newJob("FO-DONE", { ordered: 400, here: 400, palletsHere: 1 });
  const { unmount } = show();
  expect(await button(/FO-1/)).toBeVisible();
  // Nothing of this one is still to be packed, so it is folded away.
  expect(screen.queryByRole("button", { name: /FO-DONE/ })).toBeNull();
  expect(await button(/All packed, still here/)).toBeVisible();
  await press(/FO-1/);
  expect(
    await screen.findByRole("heading", { level: 1, name: "Film roll" }),
  ).toBeVisible();
  expect(await pieces()).toHaveValue("400");
  expect(screen.getByRole("img", { name: "3 to make" })).toBeInTheDocument();
  expect(url()).toBe(at(jobId));

  await press("Full");
  await numbers();
  const [first] = await palletsNow();
  expect(await numbers()).toContain(first!.code);
  expect(await numbers()).toContain("Pallet 1");
  expect(first).toMatchObject({
    quantity: 400,
    waitingBuildingId: world.buildingId,
  });

  await press("Next pallet");
  expect(await screen.findByText("400 of 1,000 packed")).toBeVisible();
  await press("Full");
  await press("Next pallet");
  // The last pallet holds what is still missing.
  expect(await pieces()).toHaveValue("200");
  expect((await palletsNow()).map(({ code }) => code)).toHaveLength(2);
  expect(new Set((await palletsNow()).map(({ code }) => code)).size).toBe(2);

  // Tomorrow the same job is on the screen again.
  unmount();
  window.history.pushState({}, "", PAGE);
  show();
  expect(await pieces()).toHaveValue("200");
  expect(url()).toBe(at(jobId));
});

it("makes one pallet of two quick taps, and stays until it has its number", async () => {
  await open();
  let letThrough = () => {};
  hold = new Promise((resolve) => {
    letThrough = resolve;
  });
  const full = await button("Full");
  fireEvent.click(full);
  fireEvent.click(full);
  await nativeBack();
  expect(await pieces()).toBeVisible();
  await act(async () => letThrough());
  expect(await numbers()).toContain("P-");
  expect(await palletsNow()).toHaveLength(1);
});

it("asks whether more is coming when a pallet has fewer pieces", async () => {
  await open();
  await setPieces("350");
  await press("Full");
  expect(await screen.findByText("50 fewer than planned")).toHaveFocus();
  expect(await palletsNow()).toHaveLength(0);
  // Back takes the question away, not the number.
  await nativeBack();
  expect(screen.queryByText("50 fewer than planned")).toBeNull();
  expect(await pieces()).toHaveValue("350");
  expect(url()).toBe(at(jobId));

  await press("Full");
  await press("Yes, on another pallet");
  expect(await numbers()).toContain("350");
  await press("Next pallet");
  expect(await pieces()).toHaveValue("400");
  expect(await jobNow()).toMatchObject({ ordered: 1000, here: 350 });
});

it("finishes the job with its last pallet, and Undo takes both back", async () => {
  await open();
  await press("Full");
  await press("Next pallet");
  await setPieces("350");
  await press("Full");
  await press("No, the job is done with 750");
  expect(await screen.findByText("This job is done")).toBeVisible();
  expect(await jobNow()).toMatchObject({
    ordered: 750,
    orderedFirst: 1000,
    here: 750,
  });

  await press("Undo");
  expect(
    await screen.findByText(
      "Undone. Throw the sticker away. This number is not used again.",
    ),
  ).toBeVisible();
  await waitFor(async () =>
    expect(await jobNow()).toMatchObject({ ordered: 1000, here: 400 }),
  );
  expect(screen.queryByText("This job is done")).toBeNull();
  await press("Next pallet");
  await press("Full");
  await numbers();
  const codes = (await palletsNow()).map(({ code }) => code);
  expect(new Set(codes).size).toBe(3);
});

it("takes a question back when somebody else changed the job", async () => {
  await open();
  await setPieces("350");
  await press("Full");
  await screen.findByText("50 fewer than planned");
  // Another phone packs 900 of the 1,000, so 350 is not too few any more.
  await packElsewhere(900);
  await waitFor(() =>
    expect(screen.queryByText(/than planned|than ordered/)).toBeNull(),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This job just changed",
  );
  expect(await pieces()).toHaveValue("350");
  await waitFor(() => expect(url()).toBe(at(jobId)));

  await press("Full");
  expect(await screen.findByText("250 more than ordered")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  // And now the office takes a larger order.
  await changeJob({ ordered: 2000 });
  await waitFor(() =>
    expect(screen.queryByText(/than planned|than ordered/)).toBeNull(),
  );
  expect(await pieces()).toHaveValue("350");
  await press("Full");
  expect(await screen.findByText("50 fewer than planned")).toBeVisible();
  // Only the answer to this question packs something.
  expect(sent).toEqual([]);
  await press("Yes, on another pallet");
  expect(await numbers()).toContain("350");
  expect(await jobNow()).toMatchObject({ here: 1250 });
});

it("closes the question with the job, and one Back leaves", async () => {
  await newJob("FO-2");
  await open();
  await setPieces("350");
  await press("Full");
  await screen.findByText("50 fewer than planned");
  await changeJob({ status: "CLOSED", closedAt: 1 });
  expect(await screen.findByText("This job is closed")).toBeVisible();
  await waitFor(() => expect(url()).toBe(at(jobId)));
  await press("Choose a job");
  expect(await button(/FO-2/)).toBeVisible();
  expect(url()).toBe(PAGE);
  await nativeBack();
  expect(await screen.findByText("This job is closed")).toBeVisible();
  await nativeBack();
  expect(await button(/FO-2/)).toBeVisible();
});

it("goes to another job from an open question, and leaves nothing of it", async () => {
  await newJob("FO-2");
  await open();
  await setPieces("350");
  await press("Full");
  await screen.findByText("50 fewer than planned");
  await press("Another job");
  expect(await button(/FO-2/)).toBeVisible();
  expect(url()).toBe(PAGE);
});

it("packs the last pallet and ends the job as one change, both or neither", async () => {
  await open();
  await press("Full");
  await press("Next pallet");
  await setPieces("350");
  await press("Full");
  sent = [];
  // It does not get there: nothing is done, and the same tap is the way on.
  lose = "request";
  await press("No, the job is done with 750");
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(await jobNow()).toMatchObject({ ordered: 1000, here: 400 });
  lose = undefined;
  await press("No, the job is done with 750");
  expect(await screen.findByText("This job is done")).toBeVisible();
  expect(sent).toEqual(["packing:full", "packing:full"]);
  expect(await jobNow()).toMatchObject({ ordered: 750, here: 750 });

  // One Undo gives the job its ordered pieces back as well.
  sent = [];
  await press("Undo");
  expect(await screen.findByText(/^Undone\./)).toBeVisible();
  expect(sent).toEqual(["history:undo"]);
  expect(await jobNow()).toMatchObject({ ordered: 1000, here: 400 });
});

it("shows the job as it is when only the answer was lost", async () => {
  await open();
  await setPieces("350");
  await press("Full");
  lose = "answer";
  await press("No, the job is done with 350");
  // All of it was done: the pallet is there with its number, and so is Undo.
  expect(await button("Choose a job")).toBeVisible();
  expect(screen.getByText("All packed, 350 of 350")).toBeVisible();
  await waitFor(() => expect(url()).toBe(at(jobId)));
  await press("Show P-000001 again");
  expect(await screen.findByText("This job is done")).toBeVisible();
  await press("Undo");
  expect(await screen.findByText(/^Undone\./)).toBeVisible();
  expect(await jobNow()).toMatchObject({ ordered: 1000, here: 0 });
  expect(await palletsNow()).toHaveLength(1);
});

it("keeps the job done with fewer pieces, unless somebody may not say so", async () => {
  await open();
  await setPieces("350");
  await press("Full");
  await press("No, the job is done with 350");
  await press("P-000001 is not full");
  await setPieces("340");
  await press("Save");
  await waitFor(async () => expect(await numbers()).toContain("340"));
  expect(await jobNow()).toMatchObject({ ordered: 340, here: 340 });
  expect(screen.getByText("This job is done")).toBeVisible();
  await press("Undo");
  expect(await screen.findByText(/^Undone\./)).toBeVisible();
  expect(await jobNow()).toMatchObject({ ordered: 1000, here: 0 });
});

it("does not say that a job is done while pieces of it are to make", async () => {
  await changeJob({ ordered: 400 });
  await open();
  await press("Full");
  expect(await screen.findByText("This job is done")).toBeVisible();
  await press("P-000001 is not full");
  await setPieces("380");
  await press("Save");
  await waitFor(() =>
    expect(screen.queryByText("This job is done")).toBeNull(),
  );
  expect(await jobNow()).toMatchObject({ ordered: 400, here: 380 });
  await press("Next pallet");
  expect(await pieces()).toHaveValue("20");
});

it("does not let a packer say that the job is done", async () => {
  who.rights.delete("stock.planWork");
  await open();
  await setPieces("350");
  await press("Full");
  expect(await button("Yes, on another pallet")).toBeVisible();
  expect(screen.queryByRole("button", { name: /job is done/ })).toBeNull();
});

it("asks what to do with more than was ordered", async () => {
  await open();
  await setPieces("1100");
  await press("Full");
  expect(await screen.findByText("100 more than ordered")).toBeVisible();
  expect(screen.getByText("Siam Print ordered 1,000.")).toBeVisible();
  await press("Keep 100 here, without a day");
  expect(await numbers()).toContain("No job, stays here");
  expect((await palletsNow()).map(({ quantity }) => quantity)).toEqual([
    1000, 100,
  ]);
  expect(await jobNow()).toMatchObject({ here: 1000, palletsHere: 1 });

  // All of it is packed: the next thing is another job, not one more pallet.
  await press("Next pallet");
  expect(await screen.findByText("All packed, 1,000 of 1,000")).toBeVisible();
  expect(await button("Choose a job")).toBeVisible();
  expect(screen.queryByLabelText("Pieces on the pallet")).toBeNull();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
  expect(await button("Show P-000001 again")).toHaveTextContent("P-000001");
  await press("Pack one more");
  await setPieces("60");
  await press("Full");
  await press("Send all 60");
  expect(await numbers()).toContain("Pallet 2");
  expect(await jobNow()).toMatchObject({ here: 1060, ordered: 1000 });
  await press("Next pallet");
  expect(await button("Show P-000003 again")).toBeVisible();
  await waitFor(() => expect(url()).toBe(at(jobId)));
});

it("shows both numbers when Undo takes both, also from the last pallet", async () => {
  await open();
  await setPieces("1100");
  await press("Full");
  await press("Keep 100 here, without a day");
  await press("Next pallet");
  // Only the pallet of the job is asked for. The spare one goes with it.
  await press("Show P-000001 again");
  await waitFor(async () => expect(await numbers()).toContain("P-000002"));
  expect(await numbers()).toContain("No job, stays here");
  expect(
    screen.queryByRole("button", { name: "P-000002 is not full" }),
  ).toBeNull();
  await press("Undo both");
  expect(
    await screen.findByText(
      "Undone. Throw both stickers away. These numbers are not used again.",
    ),
  ).toBeVisible();
  expect(await numbers()).toContain("P-000001");
  expect(await numbers()).toContain("P-000002");
  expect((await palletsNow()).map((p) => p.retirementKind)).toEqual([
    "UNDONE",
    "UNDONE",
  ]);
});

it("Back closes Not full first, and asks before a number is lost", async () => {
  await open();
  await setPieces("1100");
  await press("Full");
  await press("Keep 100 here, without a day");
  await press("P-000001 is not full");
  await waitFor(() => expect(url()).toContain("recount=1"));
  // One number at a time: opening the other one would lose this one.
  expect(screen.queryByRole("button", { name: /is not full/ })).toBeNull();
  await nativeBack();
  expect(await button("P-000002 is not full")).toBeVisible();
  expect(await numbers()).toContain("P-000001");

  await press("P-000001 is not full");
  await setPieces("990");
  await nativeBack();
  const question = { name: "Discard changes?" };
  expect(await screen.findByRole("dialog", question)).toBeVisible();
  await press("Keep editing");
  await waitFor(() =>
    expect(screen.queryByRole("dialog", question)).toBeNull(),
  );
  expect(await pieces()).toHaveValue("990");
  await nativeBack();
  await press("Discard changes");
  // Only the number is gone, not the page with the pallets.
  expect(await button("P-000001 is not full")).toBeVisible();
  expect(await numbers()).toContain("1,000");

  await press("P-000001 is not full");
  await setPieces("980");
  await press("Save");
  await waitFor(async () => expect(await numbers()).toContain("980"));
  expect(screen.queryByRole("dialog", question)).toBeNull();
  await waitFor(() => expect(url()).not.toContain("recount"));
  await press("Next pallet");
  expect(await pieces()).toHaveValue("20");
  await waitFor(() => expect(url()).toBe(at(jobId)));
});

it("says what is missing when Full is tapped without a number", async () => {
  await open();
  await setPieces("");
  await press("Full");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Enter how many pieces are on the pallet",
  );
  await setPieces("0");
  await press("Full");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Enter how many pieces are on the pallet",
  );
  expect(sent).toEqual([]);
  await setPieces("400");
  expect(screen.queryByRole("alert")).toBeNull();
  await press("Full");
  expect(await numbers()).toContain("400");
});

it("sends the packer to the office for a product that needs a lot", async () => {
  await usualPallet(world, world.products.film, { shelfLifeDays: 90 });
  await open();
  await press("Full");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This product needs a lot number, and that is not possible here. Tell the office.",
  );
});

it("sets other pieces on the same number, also more than was ordered", async () => {
  await open();
  await press("Full");
  const before = await numbers();
  const [{ code }] = (await palletsNow()) as [Doc<"finishedGoodsPallets">];
  await press(`${code} is not full`);
  expect(await button("Save")).toBeDisabled();
  await setPieces("380");
  await press("Save");
  await waitFor(async () => expect(await numbers()).toContain("380"));
  expect(await numbers()).toContain(code);
  expect(before).toContain(code);
  expect(await jobNow()).toMatchObject({ here: 380 });

  await press(`${code} is not full`);
  await setPieces("1200");
  await press("Save");
  await press("Send all 1,200");
  await waitFor(async () => expect(await numbers()).toContain("1,200"));
  expect(await jobNow()).toMatchObject({ here: 1200, palletsHere: 1 });

  // The whole pallet goes, whatever was set on it meanwhile.
  await press("Undo");
  await waitFor(async () =>
    expect(await jobNow()).toMatchObject({ here: 0, palletsHere: 0 }),
  );
});

it("shows the last number again, and leaves a stored pallet alone", async () => {
  await usualPallet(world, world.products.film);
  await open();
  await press("Full");
  await press("Next pallet");
  const [{ _id: palletId, code }] = (await palletsNow()) as [
    Doc<"finishedGoodsPallets">,
  ];
  await press(`Show ${code} again`);
  expect(await numbers()).toContain(code);
  expect(await button("Undo")).toBeVisible();
  expectWritten(
    await call(world, handling.putAway, {
      warehouseId: world.warehouseId,
      requestId: "store-it",
      buildingId: world.buildingId,
      locationId: world.places.A01.id,
      palletIds: [palletId],
      how: "PLACE",
    }),
  );
  await act(() => refresh());
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull(),
  );
  expect(screen.queryByRole("button", { name: /is not full/ })).toBeNull();
});

it("asks once in which building, and keeps it", async () => {
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ACTIVE" }),
  );
  const { unmount } = await open();
  await press("Full");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Choose the building",
  );
  expect(await palletsNow()).toHaveLength(0);
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: "Building B" }));
  await press("Full");
  await numbers();
  expect((await palletsNow())[0]).toMatchObject({
    waitingBuildingId: world.otherBuildingId,
  });
  unmount();
  window.history.pushState({}, "", PAGE);
  show();
  expect(await button("Packing in Building B, change it")).toBeVisible();
});

it("Back goes from the number to the job, to the list, and out", async () => {
  await newJob("FO-2");
  await changeJob({ ordered: 2000 });
  await open();
  await press("Full");
  await numbers();
  await waitFor(() => expect(url()).toContain("packed=1"));
  await nativeBack();
  expect(await pieces()).toBeVisible();
  expect(url()).toBe(at(jobId));
  // "Next pallet" leaves no steps behind, however many were packed.
  for (let i = 0; i < 2; i++) {
    await press("Full");
    await press("Next pallet");
    await pieces();
  }
  fireEvent.click(await button("Back"));
  await waitFor(() => expect(url()).toBe(PAGE));
  expect(await button(/FO-2/)).toBeVisible();
  await nativeBack();
  await waitFor(() => expect(url()).toBe(JOBS));
});

it("goes to another job and Back to the one before", async () => {
  const other = await newJob("FO-2");
  await open();
  await press("Another job");
  await press(/FO-2/);
  await waitFor(() => expect(url()).toBe(at(other)));
  await nativeBack();
  await nativeBack();
  await waitFor(() => expect(url()).toBe(at(jobId)));
});

it("goes to the floor from a direct link, and keeps the language", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    `/th/storage-map/pack?job=${jobId}`,
  );
  show();
  await pieces();
  fireEvent.click(await button("Back"));
  await waitFor(() => expect(url()).toBe("/th/storage-map/floor"));
});

it("says when the job is closed or gone, and does not choose it again", async () => {
  await world.t.run((ctx) =>
    ctx.db.patch(jobId, { status: "CLOSED", closedAt: 1 }),
  );
  await newJob("FO-2");
  window.history.replaceState({}, "", at(jobId));
  const { unmount } = show();
  expect(await screen.findByText("This job is closed")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
  await press("Choose a job");
  expect(await button(/FO-2/)).toBeVisible();
  unmount();
  window.history.replaceState({}, "", PAGE);
  const again = show();
  expect(await button(/FO-2/)).toBeVisible();
  again.unmount();
  window.history.replaceState({}, "", at("nothing"));
  show();
  expect(
    await screen.findByText("This job is not here any more"),
  ).toBeVisible();
});

/** The print window of the browser, and what was on the paper each time. */
function printer() {
  const sheets: { codes: string[]; page: string; text: string }[] = [];
  const print = vi.fn(() => {
    const root = document.querySelector("[data-print-root]")!;
    sheets.push({
      codes: [...root.querySelectorAll("[data-sticker]")].map((sticker) =>
        sticker.getAttribute("data-sticker")!,
      ),
      page: root.querySelector("style")?.textContent ?? "",
      text: root.textContent ?? "",
    });
  });
  vi.stubGlobal("print", print);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
  const closed = () => fireEvent(window, new Event("afterprint"));
  return { sheets, print, closed };
}

it("sends one sticker to the printer, and only then offers the next pallet first", async () => {
  const paper = printer();
  await open();
  await press("Full");
  await numbers();
  expect(paper.print).not.toHaveBeenCalled();
  await press("Print the sticker");
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(1));
  const [{ codes, page, text }] = paper.sheets as [(typeof paper.sheets)[0]];
  expect(codes).toEqual(["P-000001"]);
  expect(page).toBe("@page { size: 100mm 150mm; margin: 0 }");
  // Thai in an English app, and "pallet 1", never "1 of 3".
  for (const words of ["P-000001", "400", "จ. 28 ธ.ค.", "พาเลทที่ 1", "FO-1"])
    expect(text).toContain(words);
  expect(text).not.toMatch(/1\s*(\/|จาก|of)\s*3/);
  expect(screen.queryByText("Sent to the printer")).toBeNull();
  paper.closed();
  expect(await screen.findByText("Sent to the printer")).toBeVisible();
  // The paper and its size are gone with the window.
  expect(document.querySelector("[data-print-root]")).toBeNull();
  expect(document.head.innerHTML + document.body.innerHTML).not.toContain(
    "@page",
  );
  await press("Print again");
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(2));
  paper.closed();
  await press("Next pallet");
});

it("prints at once after Full when this device is set so, before the first one", async () => {
  const paper = printer();
  await open();
  const atOnce = await button("Print at once: off");
  expect(atOnce).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(atOnce);
  expect(await button("Print at once: on")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await press("Full");
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(1));
  paper.closed();
  expect(await screen.findByText("Sent to the printer")).toBeVisible();
  expect(paper.sheets[0]!.codes).toEqual(["P-000001"]);
  // Looking at it again prints nothing.
  await press("Next pallet");
  await press("Show P-000001 again");
  await numbers();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(paper.print).toHaveBeenCalledTimes(1);
});

it("does not print what Not full or Undo stopped while it waited", async () => {
  const paper = printer();
  let lettersThere = () => {};
  document.fonts.load = () =>
    new Promise((resolve) => {
      lettersThere = () => resolve([]);
    });
  const letters = () =>
    act(async () => {
      lettersThere();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  await open();
  await press("Full");
  await numbers();
  const [{ code }] = (await palletsNow()) as [Doc<"finishedGoodsPallets">];
  await press("Print the sticker");
  await press(`${code} is not full`);
  await letters();
  await nativeBack();
  await letters();
  expect(paper.print).not.toHaveBeenCalled();

  await press("Print the sticker");
  await press("Undo");
  await letters();
  expect(paper.print).not.toHaveBeenCalled();
});

it("shows how to write the number by hand only when the printer is empty", async () => {
  await open();
  await press("Full");
  await numbers();
  expect(screen.queryByText("Write this number on the film")).toBeNull();
  await press("Printer empty?");
  expect(
    await screen.findByText("Write this number on the film"),
  ).toBeVisible();
  expect(await numbers()).toContain("P-000001");
  await nativeBack();
  expect(await button("Print the sticker")).toBeVisible();
});

it("says which dot goes on only when the customer has a round sticker", async () => {
  const { customerId } = (await jobNow()) as Doc<"stockPackJobs">;
  await world.t.run((ctx) => ctx.db.patch(customerId, { signColour: 7 }));
  await open();
  await press("Full");
  await numbers();
  expect(screen.queryByText("Stick this dot on the sticker")).toBeNull();
});

it("prints both stickers of a tap that made two pallets", async () => {
  const paper = printer();
  await open();
  await setPieces("1100");
  await press("Full");
  await press("Keep 100 here, without a day");
  await press("Print the sticker");
  await waitFor(() => expect(paper.print).toHaveBeenCalled());
  expect(paper.sheets[0]!.codes).toEqual(["P-000001", "P-000002"]);
  expect(paper.sheets[0]!.text).toContain("ไม่มีงาน");
});

it("finds a pallet by a part of its number and prints its sticker again", async () => {
  const paper = printer();
  await open();
  await press("Full");
  await press("Next pallet");
  await press("Print a sticker again");
  await waitFor(() => expect(url()).toContain("find=1"));
  fireEvent.change(
    await screen.findByLabelText("Last 3 digits of the number, or more"),
    {
      target: { value: "๐๐1" },
    },
  );
  await press(/P-000001/);
  expect(
    await screen.findByText("Sending to the printer…"),
  ).toBeInTheDocument();
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(1));
  expect(paper.sheets[0]!.codes).toEqual(["P-000001"]);
  paper.closed();
  expect(await screen.findByText("Sent to the printer")).toBeVisible();
  await nativeBack();
  expect(await pieces()).toBeVisible();
});

it("does not open with a job that is packed, or that somebody left", async () => {
  await newJob("FO-2");
  await changeJob({ ordered: 400 });
  await open();
  await press("Full");
  await numbers();
  // The last pallet was packed. The next person chooses.
  openAgain();
  expect(await button(/FO-2/)).toBeVisible();
  expect(url()).toBe(PAGE);

  await press(/FO-2/);
  await press("Another job");
  openAgain();
  expect(await button(/FO-2/)).toBeVisible();
  expect(url()).toBe(PAGE);
});

it("opens the job of a link, whatever this device packed last", async () => {
  await open();
  const other = await newJob("FO-2", { perPallet: 250 });
  cleanup();
  window.history.pushState({}, "", JOBS);
  renderWithIntl(
    <NavigationGuardProvider>
      <ByLink to={at(other)}>
        <PackScreen />
      </ByLink>
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  expect(await pieces()).toHaveValue("250");
  expect(url()).toBe(at(other));
});

it("keeps the job of this device when one of another warehouse is looked at", async () => {
  await open();
  const other = await newJob("FO-FAR", {
    warehouseId: world.warehouses.bravoA,
  });
  cleanup();
  window.history.pushState({}, "", at(other));
  show();
  expect(
    await screen.findByText("This job is not here any more"),
  ).toBeVisible();
  openAgain();
  expect(await pieces()).toHaveValue("400");
  expect(url()).toBe(at(jobId));
});

it("keeps packed jobs in reach, and asks before one more pallet", async () => {
  await newJob("FO-DONE", { ordered: 400, here: 400, palletsHere: 1 });
  show();
  await button(/FO-1/);
  await press(/All packed, still here/);
  await press(/FO-DONE/);
  expect(await screen.findByText("All packed, 400 of 400")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
  await press("Pack one more");
  await press("Full");
  expect(await screen.findByText("400 more than ordered")).toBeVisible();
  // Every Back is one step: the question, and then the way to one more.
  await nativeBack();
  expect(await screen.findByText("All packed, 400 of 400")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
  await press("Choose a job");
  expect(await button(/FO-1/)).toBeVisible();
  expect(url()).toBe(PAGE);
});

it("takes its words from the floor's own part of the messages", async () => {
  const { PalletsOffice, ...floor } = messagesFor("en");
  expect(PalletsOffice).toBeDefined();
  await newJob("FO-DONE", { ordered: 400, here: 400, palletsHere: 1 });
  await newJob("FO-LATE", { deliveryOn: "2020-01-01" });
  const missing: string[] = [];
  renderWithIntl(
    <NextIntlClientProvider
      locale="en"
      messages={floor}
      onError={(error) => missing.push(error.message)}
    >
      <NavigationGuardProvider>
        <PackScreen />
      </NavigationGuardProvider>
    </NextIntlClientProvider>,
    { locale: "en", workspace: false },
  );
  await press(/All packed, still here/);
  await button(/FO-DONE/);
  await button(/FO-LATE/);
  await press(/FO-1/);
  await press("Full");
  await numbers();
  expect(missing).toEqual([]);
});

it("only shows the job to somebody who may not pack", async () => {
  who.rights.clear();
  show();
  await press(/FO-1/);
  expect(await screen.findByText("You may not pack here")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
});

it("lists the pallets of a job on the jobs page, with where each of them is", async () => {
  await usualPallet(world, world.products.film);
  const { warehouseId, buildingId } = world;
  const pack = async (requestId: string) => {
    const answer = await call(world, packing.full, {
      warehouseId,
      requestId,
      jobId,
      buildingId,
      pieces: 100,
    });
    expectWritten(answer);
    return expectAllowed(answer) as unknown as {
      palletIds: Id<"finishedGoodsPallets">[];
      historyId: string;
    };
  };
  const { palletIds } = await pack("one");
  await pack("two");
  const { historyId } = await pack("three");
  expectWritten(
    await call(world, history.undo, {
      warehouseId,
      requestId: "back",
      historyId,
    }),
  );
  expectWritten(
    await call(world, handling.putAway, {
      warehouseId,
      requestId: "store",
      buildingId,
      locationId: world.places.A01.id,
      palletIds,
      how: "PLACE",
    }),
  );
  await world.t.run(async (ctx) => {
    const companyId = await ctx.db.insert("customerCompanies", {
      orgId: world.orgA,
      code: "TG",
      name: "Top Gold",
      colour: 11,
      order: 1,
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    const { customerId } = (await ctx.db.get(jobId))!;
    await ctx.db.patch(customerId, { companyId, signColour: 7 });
  });
  window.history.replaceState({}, "", `${JOBS}?job=${jobId}`);
  const { container } = renderWithIntl(
    <NavigationGuardProvider>
      <JobsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  const list = await screen.findByRole("list", { name: "Pallets of this job" });
  // Only a pallet that is still here can get its sticker again.
  await waitFor(() =>
    expect(
      within(list)
        .getAllByRole("button")
        .map((one) => one.getAttribute("aria-label")),
    ).toEqual([
      "Print the sticker of P-000002",
      "Print the sticker of P-000001",
    ]),
  );
  await waitFor(() =>
    expect(
      within(list)
        .getAllByRole("link")
        .map((row) => row.textContent),
    ).toEqual(["P-000003Undone", "P-000002100Waiting", "P-000001100A01"]),
  );
  expect(within(list).getAllByRole("link")[2]).toHaveAttribute(
    "href",
    `/storage-map?at=pallet&id=${palletIds[0]}`,
  );
  expect(container.querySelector("[data-sign=customer]")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Pack" })).toHaveAttribute(
    "href",
    `/storage-map/pack?job=${jobId}`,
  );
  expect(await axe(container)).toHaveNoViolations();
});

/** 200 of FO-1 are left, so there is room for FO-2 of the same customer. */
async function lastOfTwo(fields: Partial<Doc<"stockPackJobs">> = {}) {
  const { customerId } = await jobNow();
  await world.t.run((ctx) => ctx.db.patch(jobId, { ordered: 200 }));
  return newJob("FO-2", { customerId, ordered: 500, ...fields });
}
const ofJob = (number: string) => screen.findByLabelText(`Pieces of ${number}`);
const setOfJob = async (number: string, value: string) =>
  fireEvent.change(await ofJob(number), { target: { value } });
const another = () => screen.queryByRole("button", { name: "Another job too" });

it("does not speak of another job where none can stand on the pallet", async () => {
  // It fills whole pallets, or the other is of another product or customer.
  const other = await lastOfTwo({ productId: world.products.label });
  await newJob("FO-3");
  await open();
  expect(another()).toBeNull();
  await act(async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(other, { productId: world.products.film }),
    );
    await refresh();
  });
  await waitFor(() => expect(another()).toBeVisible());
  await changeJob({ ordered: 1000 });
  await waitFor(() => expect(another()).toBeNull());
});

it("puts the rest of two jobs on one pallet, with one number", async () => {
  const other = await lastOfTwo();
  const { container } = await open();
  await press("Another job too");
  expect(
    await screen.findByRole("heading", { name: "Which job goes on it too?" }),
  ).toHaveFocus();
  expect(
    screen.getByText(/Another product gets its own pallet and number/),
  ).toBeVisible();
  expect(await axe(container)).toHaveNoViolations();
  // Back leaves everything as it was.
  await nativeBack();
  expect(await pieces()).toHaveValue("200");
  await press("Another job too");
  await press(/FO-2/);
  // It is filled up to a whole pallet, and then nothing more is offered.
  expect(await ofJob("FO-1")).toHaveValue("200");
  expect(await ofJob("FO-2")).toHaveValue("200");
  expect(another()).toBeNull();
  expect(url()).toBe(at(jobId));
  // No more than the other job needs.
  await setOfJob("FO-2", "501");
  await press("Full");
  expect(screen.getByText("A number from 1 to 500")).toBeVisible();
  await setOfJob("FO-2", "");
  await press("Full");
  expect(
    screen.getByText("Enter how many pieces are on the pallet"),
  ).toBeVisible();
  expect(await palletsNow()).toHaveLength(0);
  await setOfJob("FO-2", "150");
  expect(await axe(container)).toHaveNoViolations();
  await press("Full");
  expect(await numbers()).toContain("350");
  expect(await numbers()).toContain("Pallet 1 +1");
  const [pallet] = await palletsNow();
  expect(pallet).toMatchObject({
    quantity: 350,
    jobs: [
      { jobId, pieces: 200 },
      { jobId: other, pieces: 150 },
    ],
  });
  expect(container.querySelector("[data-sticker]")).toHaveTextContent(
    "FO-1 +1",
  );

  // "Not full" asks for each job.
  await press(`${pallet!.code} is not full`);
  expect(await button("Save")).toBeDisabled();
  await setOfJob("FO-2", "100");
  expect(await axe(container)).toHaveNoViolations();
  await press("Save");
  await waitFor(async () => expect(await numbers()).toContain("300"));
  expect(await jobNow()).toMatchObject({ here: 200 });
  expect(await world.get(other)).toMatchObject({ here: 100 });
  await press("Undo");
  await waitFor(async () => expect(await jobNow()).toMatchObject({ here: 0 }));
  expect(await world.get(other)).toMatchObject({ here: 0 });
  // The next pallet is of the one job again.
  await press("Next pallet");
  expect(await pieces()).toHaveValue("200");
});

it("stops before Full when the other job cannot go any more", async () => {
  const other = await lastOfTwo();
  await open();
  await press("Another job too");
  await press(/FO-2/);
  await ofJob("FO-2");
  await act(async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(other, { status: "CLOSED", closedBecause: "CANCELLED" }),
    );
    await refresh();
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "FO-2 cannot go on this pallet any more. Take it off first.",
  );
  expect(await button("Full")).toBeDisabled();
  await press("Take FO-2 off");
  expect(await pieces()).toHaveValue("200");
  await press("Full");
  expect(await numbers()).toContain("200");
  expect((await palletsNow())[0]).not.toHaveProperty("jobs");
});

it("can say that its job is done, on a pallet with another job", async () => {
  const other = await lastOfTwo();
  await open();
  await press("Another job too");
  await press(/FO-2/);
  await setOfJob("FO-1", "150");
  await press("Full");
  await press("No, the job is done with 150");
  await numbers();
  const { code } = (await palletsNow())[0]!;
  expect(await jobNow()).toMatchObject({ ordered: 150, orderedFirst: 200 });
  // It stays done with fewer, and the other one is not.
  await press(`${code} is not full`);
  await setOfJob("FO-1", "140");
  await press("Save");
  await waitFor(async () =>
    expect(await jobNow()).toMatchObject({ ordered: 140, here: 140 }),
  );
  expect(await world.get(other)).toMatchObject({ ordered: 500, here: 200 });
});

it("can be used without seeing it", async () => {
  const { container } = await open();
  expect(await axe(container)).toHaveNoViolations();
  await setPieces("300");
  await press("Full");
  await screen.findByText("100 fewer than planned");
  expect(await axe(container)).toHaveNoViolations();
  await press("Yes, on another pallet");
  await numbers();
  expect(await axe(container)).toHaveNoViolations();
  expect(
    within(container).getByRole("heading", { level: 1 }),
  ).toHaveTextContent("Film roll");
});
