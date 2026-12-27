/** The steps of the floor on the real functions of the server. */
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
  usePathname: () => "/storage-map/settings/steps",
  useRouter: () => ({ push() {}, replace() {}, back() {} }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { jobScan } from "@tests/fixtures/dashboard-world";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  call,
  createStockWorld,
  expectWritten,
} from "@tests/fixtures/stock-world";
import { FLOW_RULES } from "../../../../convex/model/stock/flow";
import * as settings from "../../../../convex/stock/settings";
import { PalletSettingsScreen } from "./PalletSettings";
import { StepsScreen } from "./StepsPage";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../../convex/_generated/*.{js,ts}",
      "../../../../convex/stock/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../../", "../"), load]),
);
const ALL = FLOW_RULES.map(({ id }) => id);

let world: Awaited<ReturnType<typeof createStockWorld>>;
let requests = 0;
const save = async (set: object) => {
  expectWritten(
    await call(world, settings.save, {
      warehouseId: world.warehouseId,
      requestId: `other-${++requests}`,
      set,
    }),
  );
  await act(refresh);
};
const flow = async () => (await world.rows("stockSettings"))[0]?.flow;

beforeEach(async () => {
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.changePlaces"]);
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  registerTestMutation(
    stockSettingsRefs.save,
    async (args: Record<string, unknown>) => {
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(
          makeFunctionReference<"mutation">("stock/settings:save"),
          args,
        );
      await refresh();
      return answer;
    },
  );
});

const show = (page: ReactNode) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    workspace: false,
  });
const radio = (name: string) => screen.findByRole("radio", { name });

describe("the Steps page", () => {
  it("shows only the steps that are built, and saves a tap at once", async () => {
    const { container } = show(<StepsScreen />);
    expect(await radio("Scan onto the truck: Can skip")).toBeChecked();
    // The ready-made sets, and one each for storing, labels, counting and scan.
    expect(screen.getAllByRole("radiogroup")).toHaveLength(5);
    expect(screen.queryByText("Plan the truck")).toBeNull();
    expect(
      screen.getByText("A wrong pallet can leave unnoticed"),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);

    fireEvent.click(await radio("Scan onto the truck: Must"));
    await waitFor(async () => expect(await flow()).toEqual({ scan: "must" }));
    expect(await radio("Scan onto the truck: Must")).toBeChecked();
    expect(screen.queryByText("A wrong pallet can leave unnoticed")).toBeNull();
  });

  it("shows what somebody else chose", async () => {
    show(<StepsScreen />);
    await radio("Scan onto the truck: Can skip");
    await save({ flow: { scan: "off" } });
    expect(await radio("Scan onto the truck: Off")).toBeChecked();
  });

  it("switches paper sheets off and on again", async () => {
    show(<StepsScreen />);
    const sheets = () =>
      screen.findByRole("switch", { name: "Scan paper job tickets" });
    expect(await sheets()).toBeChecked();
    fireEvent.click(await sheets());
    await waitFor(async () =>
      expect((await world.rows("stockSettings"))[0]?.sheets).toBe(false),
    );
    expect(await sheets()).not.toBeChecked();
    fireEvent.click(await sheets());
    await waitFor(async () =>
      expect((await world.rows("stockSettings"))[0]?.sheets).toBe(true),
    );
    expect(await sheets()).toBeChecked();
  });

  it("says how many sheets are in stock, with a way to them", async () => {
    await world.t.run(async (ctx) => {
      for (const number of ["FO-1", "FO-2"])
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          ...jobScan(world, number, 1),
        } as never);
    });
    show(<StepsScreen />);
    const sheets = () =>
      screen.findByRole("switch", { name: "Scan paper job tickets" });
    fireEvent.click(await sheets());
    expect(
      await screen.findByText(
        "2 job tickets are still in stock. Ship them out before you switch this off.",
      ),
    ).toBeVisible();
    expect(await sheets()).toBeChecked();
    expect(
      screen.getByRole("link", { name: "See the tickets in stock" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/finished-goods/scan/records?"),
    );
  });

  it("only shows the steps to who may not change them", async () => {
    who.rights = new Set();
    show(<StepsScreen />);
    expect(await radio("Scan onto the truck: Must")).toBeDisabled();
    expect(
      screen.getByText("Only somebody who may change spots can change this."),
    ).toBeVisible();
  });

  it("offers the sets and folds what is rare, once more is built", async () => {
    show(<StepsScreen built={ALL} />);
    const simple = await radio("Simple");
    expect(simple).toBeChecked();
    expect(screen.queryByText("Plan the truck")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More steps" }));
    expect(screen.getByText("Plan the truck")).toBeVisible();
    // It sits under planning, which is off.
    expect(screen.queryByText("Loading order")).toBeNull();

    fireEvent.click(await radio("Store in a spot: Off"));
    await waitFor(async () => expect(await flow()).toEqual({ store: "off" }));
    expect(screen.queryByText("Scan floor label")).toBeNull();
    expect(screen.getByRole("radio", { name: "Simple" })).not.toBeChecked();
    expect(screen.getByText("Your own way")).toBeVisible();

    fireEvent.click(screen.getByRole("radio", { name: "Careful" }));
    await waitFor(async () =>
      expect(await flow()).toMatchObject({ store: "must", scan: "must" }),
    );
    expect(screen.getByText("Scan floor label")).toBeVisible();
  });
});

describe("the first page of the settings", () => {
  it("says the way of working now and the six rules that stay", async () => {
    show(<PalletSettingsScreen />);
    const line = await screen.findByRole("link", { name: /Steps/ });
    expect(line).toHaveAttribute("href", "/storage-map/settings/steps");
    expect(line).toHaveTextContent("Simple");
    fireEvent.click(screen.getByRole("button", { name: /Always on/ }));
    expect(screen.getByText("One product on one sticker")).toBeVisible();
    await save({ flow: { scan: "must" } });
    await waitFor(() => expect(line).toHaveTextContent("Your own way"));
  });
});
