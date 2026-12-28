/** Whose the rows are, on the real functions of the server. */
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
import { beforeEach, expect, it, vi } from "vitest";

import { refresh, signIn } from "@tests/fixtures/live-convex";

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
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  usePathname: () => "/storage-map/settings/places",
  useRouter: () => ({
    push() {},
    replace() {},
    back: () => window.history.back(),
  }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { areaRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { nativeBack } from "@tests/fixtures/native-back";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { StepState } from "../../../../convex/model/stock/flow";
import * as settings from "../../../../convex/stock/settings";
import { PlaceSettingsScreen } from "./PlacesPage";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../../convex/_generated/*.{js,ts}",
      "../../../../convex/stock/*.ts",
      "../../../../convex/customers/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../../", "../"), load]),
);

let world: Awaited<ReturnType<typeof createStockWorld>>;
/** The next save is refused by a server that cannot be reached. */
let lose: boolean;
let stopHistory = () => {};

beforeEach(async () => {
  stopHistory();
  window.localStorage.clear();
  lose = false;
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.changePlaces", "customers.read"]);
  await insertPackJob(world, "FO-1", { productId: world.products.film });
  await world.t.run(async (ctx) => {
    for (const [code, { zoneId }] of Object.entries(world.places))
      await ctx.db.patch(zoneId, { rowName: code });
  });
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  registerTestMutation(areaRefs.save, async (args: Record<string, unknown>) => {
    if (lose) throw new Error("Connection lost");
    const answer: unknown = await world.t
      .withIdentity(identity)
      .mutation(makeFunctionReference<"mutation">("stock/areas:save"), args);
    await refresh();
    return answer;
  });
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/storage-map/settings/places",
  );
  stopHistory = trackAppHistory();
});

const rule = async (height: StepState) =>
  expectWritten(
    await call(world, settings.save, {
      warehouseId: world.warehouseId,
      requestId: `rule-${height}`,
      set: { flow: { height } },
    }),
  );
const saved = async () => (await world.rows("stockSettings"))[0];
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <PlaceSettingsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
/** Back waits for a save that is on its way, and for the guard it leaves. */
const back = async (saves: () => HTMLElement) => {
  await waitFor(() => {
    expect(saves()).toBeEnabled();
    expect(JSON.stringify(window.history.state)).not.toContain("Guard");
  });
  await nativeBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const row = (name: string) =>
  screen.findByRole("button", { name: new RegExp(`^${name}`) });
const openRow = async (name: string) => {
  fireEvent.click(await row(name));
  return within(await screen.findByRole("dialog", { name }));
};

it("gives a row to a height, says so in the list, and takes it back", async () => {
  await rule("skip");
  const { container } = show();
  let dialog = await openRow("A02");
  expect(dialog.getByRole("radio", { name: "Any" })).toBeChecked();
  expect(
    (await axe(screen.getByRole("dialog", { name: "A02" }))).violations,
  ).toEqual([]);
  fireEvent.click(dialog.getByRole("radio", { name: "Low" }));
  await waitFor(async () =>
    expect((await saved())?.areas).toEqual([
      { buildingId: world.buildingId, row: "A02", height: "low" },
    ]),
  );
  await back(() => dialog.getByRole("radio", { name: "Low" }));
  expect(await row("A02")).toHaveTextContent("Low");
  expect(await row("A01")).not.toHaveTextContent("Low");
  expect((await axe(container)).violations).toEqual([]);

  dialog = await openRow("A02");
  await waitFor(() =>
    expect(dialog.getByRole("radio", { name: "Any" })).toBeEnabled(),
  );
  fireEvent.click(dialog.getByRole("radio", { name: "Any" }));
  await waitFor(async () => expect((await saved())?.areas ?? []).toEqual([]));
  await back(() => dialog.getByRole("radio", { name: "Any" }));
});

it("gives a row to a customer, also while no height is read", async () => {
  show();
  expect(
    await screen.findByText("Off under Steps: “Height on the pole”."),
  ).toBeVisible();
  const dialog = await openRow("A01");
  expect(dialog.queryByRole("radio")).toBeNull();
  const customer = dialog.getByRole("combobox", { name: "Customer" });
  await waitFor(() => expect(customer).toBeEnabled());
  fireEvent.click(customer);
  const names = (await screen.findAllByRole("option")).map(
    ({ textContent }) => textContent,
  );
  expect(names[0]).toBe("Anybody");
  fireEvent.click(screen.getByRole("option", { name: names[1]! }));
  await waitFor(async () => expect((await saved())?.areas).toHaveLength(1));
  await back(() => customer);
  expect(await row("A01")).toHaveTextContent(names[1]!);
});

it("shows the old height again when the save did not get through", async () => {
  await rule("skip");
  show();
  const dialog = await openRow("A02");
  lose = true;
  fireEvent.click(dialog.getByRole("radio", { name: "High" }));
  expect(await dialog.findByRole("alert")).toBeVisible();
  expect((await saved())?.areas ?? []).toEqual([]);
});

it("moves a colour of the pole, never past the next one", async () => {
  await rule("skip");
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "Low: 5 cm lower" }),
  );
  await waitFor(async () => expect((await saved())?.pole?.low).toBe(850));
  await act(async () => {
    const { _id } = (await saved())!;
    await world.t.run((ctx) =>
      ctx.db.patch(_id, { pole: { low: 1_400, middle: 1_450, high: 2_200 } }),
    );
    await refresh();
  });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Low: 5 cm higher" }),
    ).toBeDisabled(),
  );
  expect(
    screen.getByRole("button", { name: "Middle: 5 cm lower" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Middle: 5 cm higher" }),
  ).toBeEnabled();
});

it("only shows it to somebody who may not change spots", async () => {
  await rule("skip");
  who.rights = new Set(["customers.read"]);
  show();
  expect(
    await screen.findByText(
      "Only somebody who may change spots can change this.",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Low: 5 cm lower" }),
  ).toBeDisabled();
  expect(await row("A02")).toBeDisabled();
});
