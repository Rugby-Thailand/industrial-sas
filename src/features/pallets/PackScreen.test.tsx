/** The packing screen on the real functions of the server, as a packer uses it. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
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
import { historyRefs, packingRefs, packJobRefs } from "@/lib/convex/stockApi";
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
  jobId = await newJob("FO-1");
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [packingRefs.full, "packing:full"],
    [packingRefs.change, "packing:change"],
    [packJobRefs.change, "jobs:change"],
    [packJobRefs.finish, "jobs:finish"],
    [historyRefs.undo, "history:undo"],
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
const nativeBack = () =>
  act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
const pieces = () => screen.findByLabelText("Pieces on the pallet");
const setPieces = async (value: string) =>
  fireEvent.change(await pieces(), { target: { value } });
/** The numbers on the screen after Full. */
const numbers = async () =>
  (await screen.findByRole("list", { name: "Pallet number" })).textContent;
const palletsNow = async () =>
  (await world.rows("finishedGoodsPallets")) as Doc<"finishedGoodsPallets">[];
const jobNow = async () => (await world.get(jobId))!;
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
  // Nothing of this one is still to be packed.
  expect(screen.queryByText(/FO-DONE/)).toBeNull();
  await press(/FO-1/);
  expect(
    await screen.findByRole("heading", { level: 1, name: "Film roll" }),
  ).toBeVisible();
  expect(await pieces()).toHaveValue("400");
  expect(screen.getByRole("img", { name: "3 to make" })).toBeInTheDocument();
  expect(url()).toBe(at(jobId));

  await press("Full");
  expect(
    await screen.findByText("Write this number on the film"),
  ).toBeVisible();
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
  await setPieces("60");
  await press("Full");
  await press("Send all 60");
  expect(await numbers()).toContain("Pallet 2");
  expect(await jobNow()).toMatchObject({ here: 1060, ordered: 1000 });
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
    const answer = screen.queryByRole("button", { name: /Send all/ });
    if (answer) fireEvent.click(answer);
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

it("goes to the jobs from a direct link, and keeps the language", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    `/th/storage-map/pack?job=${jobId}`,
  );
  show();
  await pieces();
  fireEvent.click(await button("Back"));
  await waitFor(() => expect(url()).toBe("/th/storage-map/jobs"));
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

it("prints at once after Full when this device is set so", async () => {
  const paper = printer();
  await open();
  await press("Full");
  await numbers();
  fireEvent.click(screen.getByLabelText("Print at once after Full"));
  // Not what is on the screen already: only from the next Full on.
  await press("Next pallet");
  await press("Full");
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(1));
  paper.closed();
  expect(await screen.findByText("Sent to the printer")).toBeVisible();
  expect(paper.sheets[0]!.codes).toEqual(["P-000002"]);
  // Looking at it again prints nothing.
  await press("Next pallet");
  await press("Show P-000002 again");
  await numbers();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(paper.print).toHaveBeenCalledTimes(1);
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
  fireEvent.change(await screen.findByLabelText("Pallet number, or a part"), {
    target: { value: "1" },
  });
  await press(/P-000001/);
  await waitFor(() => expect(paper.print).toHaveBeenCalledTimes(1));
  expect(paper.sheets[0]!.codes).toEqual(["P-000001"]);
  paper.closed();
  expect(await screen.findByText("Sent to the printer")).toBeVisible();
  await nativeBack();
  expect(await pieces()).toBeVisible();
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
