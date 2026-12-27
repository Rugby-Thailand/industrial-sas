/** What the floor does for one customer, on the real functions of the server. */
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
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  usePathname: () => "/storage-map/settings/customers",
  useRouter: () => ({ push() {}, replace() {}, back() {} }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import type { ChosenFlow } from "../../../../convex/model/stock/flow";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { CustomerSettingsScreen } from "./CustomersPage";
import { PalletSettingsScreen } from "./PalletSettings";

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

type World = Awaited<ReturnType<typeof arrivalWorld>>;
let w: World;
/** Holds the answer of the next save until the test lets it through. */
let hold: Promise<void> | undefined;
let sent: unknown[];

/** Siam and Kaona are on the wall of one company, Hana is on none. */
async function begin(flow?: ChosenFlow) {
  w = await arrivalWorld("off", { modules: MODULES });
  if (flow) await w.rule(flow);
  who.warehouseId = w.warehouseId;
  who.rights = new Set(["stock.changePlaces", "customers.read"]);
  hold = undefined;
  sent = [];
  const kaona = await w.newJob("FO-30", "Kaona");
  const { world } = w;
  await world.t.run(async (ctx) => {
    const stamps = {
      ...{ createdAt: 1, createdByUserId: world.userA },
      ...{ updatedAt: 1, updatedByUserId: world.userA },
    };
    const companyId = await ctx.db.insert("customerCompanies", {
      ...{ orgId: world.orgA, code: "TG", name: "Top Gold" },
      ...{ colour: 9, order: 1, version: 1, ...stamps },
    });
    for (const [i, jobId] of [w.siam, kaona].entries()) {
      const { customerId } = (await ctx.db.get(jobId))!;
      await ctx.db.patch(customerId, { companyId, signColour: i + 2 });
    }
  });
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  registerTestMutation(
    stockSettingsRefs.saveCustomer,
    async (args: Record<string, unknown>) => {
      sent.push(args.set);
      await hold;
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(
          makeFunctionReference<"mutation">("stock/settings:saveCustomer"),
          args,
        );
      await refresh();
      return answer;
    },
  );
}
beforeEach(() => window.localStorage.clear());

const show = (page: ReactNode = <CustomerSettingsScreen />) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    workspace: false,
  });
const choose = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
/** The switches of the customer that is open. */
const part = (name: string) => screen.findByRole("region", { name });
const toggle = async (customer: string, name: string) =>
  within(await part(customer)).getByRole("switch", { name });
const floorOf = async (job: World["siam"]) =>
  (await w.world.get(await w.customerOf(job)))!.floor;

describe("one customer of the wall", () => {
  it("has three switches below the colours, and a mark once one is on", async () => {
    await begin();
    const { container } = show();
    expect(
      await screen.findByRole("tab", { name: "Top Gold" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("switch")).toBeNull();
    await choose("Siam");
    expect(within(await part("Siam")).getAllByRole("switch")).toHaveLength(3);
    expect((await axe(container)).violations).toEqual([]);
    const scan = await toggle("Siam", "Scan every pallet");
    expect(scan).toHaveAttribute("aria-checked", "false");
    fireEvent.click(scan);
    // At once, before the answer.
    expect(scan).toHaveAttribute("aria-checked", "true");
    await waitFor(async () =>
      expect(await floorOf(w.siam)).toEqual({ scan: true }),
    );
    expect(
      await screen.findByRole("button", { name: /Siam.*has its own steps/ }),
    ).toBeVisible();
    // Its colour is changed on its own page.
    expect(
      within(await part("Siam")).getByRole("link", { name: /colour/ }),
    ).toHaveAttribute("href", "/master-data/customers/signs");
  });

  it("keeps every choice while one is being saved, also of the next customer", async () => {
    await begin();
    let letThrough = () => {};
    hold = new Promise((resolve) => {
      letThrough = resolve;
    });
    show();
    await choose("Siam");
    fireEvent.click(await toggle("Siam", "Scan every pallet"));
    const count = await toggle("Siam", "Count at the customer");
    // Nothing is switched off while it saves.
    expect(count).toBeEnabled();
    fireEvent.click(count);
    await choose("Kaona");
    fireEvent.click(await toggle("Kaona", "Print the old sheet too"));
    expect(screen.queryByRole("region", { name: "Siam" })).toBeNull();
    await act(async () => letThrough());
    await waitFor(async () =>
      expect(await floorOf(w.siam)).toEqual({ scan: true, arrive: true }),
    );
    expect(sent).toEqual([{ scan: true }, { sheet: true }, { arrive: true }]);
  });

  it("shows a must for everybody as on and locked", async () => {
    await begin({ scan: "must" });
    show();
    await choose("Siam");
    const scan = await toggle("Siam", "Scan every pallet");
    expect(scan).toHaveAttribute("aria-checked", "true");
    expect(scan).toBeDisabled();
    expect(screen.getAllByText("Already a must for everybody")).toHaveLength(1);
    expect(await toggle("Siam", "Count at the customer")).toBeEnabled();
  });

  it("is found under Others without a company", async () => {
    await begin();
    show();
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Others" }));
    fireEvent.click(screen.getByRole("tab", { name: "Others" }));
    await choose("Hana");
    fireEvent.click(await toggle("Hana", "Count at the customer"));
    await waitFor(async () =>
      expect(await floorOf(w.hana)).toEqual({ arrive: true }),
    );
  });

  it("can only be read without the right", async () => {
    await begin();
    who.rights = new Set(["customers.read"]);
    show();
    await choose("Siam");
    for (const one of within(await part("Siam")).getAllByRole("switch"))
      expect(one).toBeDisabled();
    expect(
      screen.getByText(
        "Only somebody who may change the places can change this",
      ),
    ).toBeVisible();
  });
});

describe("the line in the settings", () => {
  it("says how many customers have steps of their own", async () => {
    await begin();
    show(<PalletSettingsScreen />);
    const line = await screen.findByRole("link", { name: /^Customers/ });
    await waitFor(() => expect(line).toHaveTextContent("All the same"));
    await w.only(w.hana, { sheet: true });
    await act(refresh);
    await waitFor(() => expect(line).toHaveTextContent("1 exception"));
  });

  it("is not there for somebody who may not see customers", async () => {
    await begin();
    who.rights = new Set(["stock.changePlaces"]);
    show(<PalletSettingsScreen />);
    await screen.findByRole("link", { name: /^Steps/ });
    expect(screen.queryByRole("link", { name: /^Customers/ })).toBeNull();
  });
});
