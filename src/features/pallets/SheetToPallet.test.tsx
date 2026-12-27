/** Old sheets become pallets, on the real functions of the server. */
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
import { trackAppHistory } from "@/lib/browser/appHistory";
import { historyRefs, oldSheetRefs } from "@/lib/convex/stockApi";
import { oldSheetsPath } from "@/lib/storageMapPaths";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  LEAVES,
  oldSheetsWorld,
  onSheet,
  thaiDay,
  type OldSheetsWorld,
} from "@tests/fixtures/old-sheets";
import { expectWritten } from "@tests/fixtures/stock-world";
import { SheetToPalletScreen } from ".";
import { writePrintAtOnce } from "./printMemory";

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

let world: OldSheetsWorld;
let stopHistory = () => {};
/** What the page sent, the last one last. */
let sent: Record<string, unknown>[] = [];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  window.localStorage.clear();
  sent = [];
  world = await oldSheetsWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set([
    "stock.handleGoods",
    "scanRecords.update",
    "customers.read",
  ]);
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [oldSheetRefs.convert, "jobsFromSheets:convert"],
    [historyRefs.undo, "history:undo"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      sent.push(args);
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
});
afterEach(async () => {
  cleanup();
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const show = (number = "FO-1", locale: "en" | "th" = "en") => {
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    `/${locale}${oldSheetsPath(number)}`,
  );
  stopHistory = trackAppHistory();
  return renderWithIntl(
    <NavigationGuardProvider>
      <SheetToPalletScreen />
    </NavigationGuardProvider>,
    { locale, workspace: false },
  );
};
const press = async (name: string | RegExp) => {
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
const threeSheets = async () => {
  await world.sheet({ at: "A02", days: 12 });
  await world.sheet({ at: "SH1", days: 11 });
  await world.sheet({ at: "A01", days: 10 });
};
const rowsOf = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
const jobs = () => world.rows("stockPackJobs");
/** The print window of the browser, and the pallets on each paper. */
function printer() {
  const papers: (string | null)[][] = [];
  vi.stubGlobal("print", () =>
    papers.push(
      [...document.querySelectorAll("[data-print-root] [data-sticker]")].map(
        (sticker) => sticker.getAttribute("data-sticker"),
      ),
    ),
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
  return {
    papers,
    closed: () => fireEvent(window, new Event("afterprint")),
  };
}

it("turns three sheets into three pallets with one tap, prints in the order of the spots, and undoes", async () => {
  await threeSheets();
  const paper = printer();
  const { container } = show();
  await screen.findByRole("button", { name: "Change into 3 pallets" });
  expect(rowsOf("Sheets that are here")).toEqual([
    expect.stringMatching(/^A01.*1,000/),
    expect.stringMatching(/^A02.*1,000/),
    expect.stringMatching(/^SH1.*1,000/),
  ]);
  // It says what the lists do from now on, before the tap.
  expect(
    screen.getByText(
      "From now on the lists show this job as one line instead of 3.",
    ),
  ).toBeVisible();
  expect((await axe(container)).violations).toEqual([]);
  expect(await jobs()).toEqual([]);

  await press("Change into 3 pallets");
  await screen.findByRole("button", { name: "Print 3 stickers" });
  expect(await jobs()).toMatchObject([
    { number: "FO-1", ordered: 3000, deliveryOn: LEAVES, palletsHere: 3 },
  ]);
  expect(rowsOf("Pallets of this job")).toEqual([
    expect.stringMatching(/^P-000001.*A01/),
    expect.stringMatching(/^P-000002.*A02/),
    expect.stringMatching(/^P-000003.*SH1/),
  ]);
  expect((await axe(container)).violations).toEqual([]);

  await press("Print 3 stickers");
  await waitFor(() => expect(paper.papers).toHaveLength(1));
  expect(paper.papers[0]).toEqual(["P-000001", "P-000002", "P-000003"]);
  paper.closed();
  // Then the first one is stored, and its old spot is the one offered.
  const store = await screen.findByRole("link", {
    name: "Store P-000001 at A01",
  });
  const [pallet] = await world.rows("finishedGoodsPallets");
  expect(store).toHaveAttribute(
    "href",
    `/storage-map/store?pallet=${pallet!._id}&spot=${world.places.A01.id}`,
  );

  await press("Undo");
  await screen.findByRole("button", { name: "Change into 3 pallets" });
  expect(screen.getByText(/^Undone\./)).toBeVisible();
  expect(rowsOf("Sheets that are here")).toHaveLength(3);
  expect((await jobs())[0]).toMatchObject({
    status: "CLOSED",
    closedBecause: "CANCELLED",
  });
});

it("prints by itself only on a computer that is set to do so", async () => {
  await threeSheets();
  writePrintAtOnce(true);
  const paper = printer();
  show();
  await press("Change into 3 pallets");
  await waitFor(() => expect(paper.papers).toHaveLength(1));
  expect(paper.papers[0]).toHaveLength(3);
  paper.closed();
  await screen.findByText("Sent to the printer");
  // Somebody who opens the page later prints nothing by looking.
  cleanup();
  show();
  await screen.findByRole("button", { name: "Print 3 stickers" });
  expect(paper.papers).toHaveLength(1);
});

it("shows two days and two customers, and takes none by itself", async () => {
  await world.sheet({ at: "A01" });
  await world.sheet({ at: "A02", deliveryDate: onSheet(thaiDay(6)) });
  await world.sheet({ at: "SH1", customer: "Somebody new" });
  show();
  const day = await screen.findByRole("group", {
    name: "Which day does it leave?",
  });
  const days = within(day).getAllByRole("radio");
  expect(days).toHaveLength(2);
  for (const one of days) expect(one).not.toBeChecked();
  expect(day).toHaveTextContent("on 2 sheets");
  expect(screen.getByText("The sheet says: Somebody new")).toBeVisible();

  // The first question without an answer is marked, and nothing is sent.
  await press("Change into 3 pallets");
  const customer = screen.getByRole("group", { name: "Which customer?" });
  expect(within(customer).getByRole("alert")).toHaveTextContent(
    "Choose the customer",
  );
  expect(within(customer).getByRole("radio")).toHaveFocus();
  expect(sent).toEqual([]);
  fireEvent.click(within(customer).getByRole("radio"));
  await press("Change into 3 pallets");
  expect(within(day).getByRole("alert")).toHaveTextContent("Choose the day");
  fireEvent.click(days[1]!);
  await press("Change into 3 pallets");
  await screen.findByText(/^P-000001/);
  expect(await jobs()).toMatchObject([
    { customerId: world.customerId, deliveryOn: thaiDay(6) },
  ]);
});

it("asks for the pieces a sheet does not say, once for all of them", async () => {
  await world.sheet({ at: "A01", without: ["factoryQuantity"] });
  await world.sheet({ at: "A02", factoryQuantity: 9_999 });
  await world.sheet({ at: "SH1" });
  show();
  await press("Change into 3 pallets");
  const first = await screen.findByLabelText("Pieces on the pallet at A01");
  expect(first).toHaveFocus();
  expect(screen.getAllByText("Enter the pieces on the pallet")).toHaveLength(2);
  expect(screen.getByText(/The sheet says: 9,999/)).toBeVisible();
  fireEvent.change(first, { target: { value: "1000" } });
  await press(/^1,000 .* on every empty one$/);
  expect(screen.getByLabelText("Pieces on the pallet at A02")).toHaveValue(
    "1000",
  );
  await press("Change into 3 pallets");
  await screen.findByText(/^P-000001/);
  expect(
    (await world.rows("finishedGoodsPallets")).map(({ quantity }) => quantity),
  ).toEqual([1000, 1000, 1000]);
});

it("asks whether more is made when less is here than was ordered", async () => {
  await world.sheet({ at: "A01" });
  await world.sheet({ at: "A02" });
  show();
  const whole = await screen.findByRole("group", {
    name: "How many is the whole job?",
  });
  const [here, all] = within(whole).getAllByRole("radio");
  expect(whole).toHaveTextContent(/2,000.*no more to come/);
  expect(whole).toHaveTextContent(/3,000.*1,000 .* still to make/);
  fireEvent.click(all!);
  expect(all).toBeChecked();
  fireEvent.click(here!);
  await press("Change into 2 pallets");
  await screen.findByText(/^P-000001/);
  expect(await jobs()).toMatchObject([{ ordered: 2000, orderedFirst: 3000 }]);
});

it("asks for a product that the app does not know", async () => {
  await world.sheet({
    at: "A01",
    factoryQuantity: 3_000,
    productBarcodeText: "UNKNOWN-9",
    partName: "Strange box",
  });
  show();
  await screen.findByText("The sheet says: Strange box");
  await press("Change into 1 pallet");
  expect(screen.getByRole("alert")).toHaveTextContent("Choose the product");
  fireEvent.click(screen.getByRole("button", { name: /Film/ }));
  await press("Change into 1 pallet");
  await screen.findByText(/^P-000001/);
  expect(await jobs()).toMatchObject([
    { productId: world.products.film, productText: "Strange box" },
  ]);
});

it("sends somebody who may not see customers to the office", async () => {
  who.rights.delete("customers.read");
  await world.sheet({ customer: "Somebody new", factoryQuantity: 3_000 });
  show();
  await screen.findByText(/^This customer is not in the app/);
  expect(
    screen.getByRole("button", { name: "Change into 1 pallet" }),
  ).toBeDisabled();
});

it("shows the second person the pallets of the first", async () => {
  await threeSheets();
  show();
  await screen.findByRole("button", { name: "Change into 3 pallets" });
  // Somebody else is faster, and this phone has not heard of it.
  expectWritten(await world.convert());
  await press("Change into 3 pallets");
  await screen.findByRole("button", { name: "Print 3 stickers" });
  expect(await jobs()).toHaveLength(1);
});

it("says so when there is nothing to change", async () => {
  show("FO-NONE");
  // It may be drawn a second time, so it is looked up again.
  await waitFor(() =>
    expect(screen.getByText("No sheets of FO-NONE are here")).toBeVisible(),
  );
});

it("asks for the number when it was opened without one", async () => {
  await threeSheets();
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/storage-map/sheets",
  );
  stopHistory = trackAppHistory();
  renderWithIntl(
    <NavigationGuardProvider>
      <SheetToPalletScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  const field = await screen.findByLabelText(/^Job number/);
  fireEvent.change(field, { target: { value: "fo-1" } });
  fireEvent.submit(field.closest("form") ?? field);
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(window.location.search).toBe("?number=fo-1"));
});

it("speaks Thai", async () => {
  await threeSheets();
  show("FO-1", "th");
  await press("เปลี่ยนเป็น 3 พาเลท");
  await screen.findByRole("button", { name: "พิมพ์สติกเกอร์ 3 ใบ" });
});

it("asks whether a product with the sheet's name and another code is it", async () => {
  await world.world.t.run((ctx) =>
    ctx.db.patch(world.products.film, { name: "Film roll" }),
  );
  await world.sheet({ productBarcodeText: "NEW-CODE", quantity: 1_000 });
  show();
  await press("Is it this one?");
  await press("Change into 1 pallet");
  await screen.findByText(/^P-000001/);
  expect(await jobs()).toMatchObject([{ productId: world.products.film }]);
});
