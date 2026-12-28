/** The steps of the floor on the real functions of the server. */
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
import {
  FLOW_RULES,
  flowRules,
  type FlowRule,
} from "../../../../convex/model/stock/flow";
import { DEFAULT_STOCK_SETTINGS } from "../../../../convex/model/stock/settings";
import * as settings from "../../../../convex/stock/settings";
import { PalletSettingsScreen, useStepsNow } from "./PalletSettings";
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
/** Its own list, so that a step that gets built changes nothing here. */
const SOME: readonly FlowRule[] = ["next", "store", "label", "count", "scan"];
/** Saves wait here, and what they sent is kept. */
let hold: Promise<void>;
let sent: Record<string, unknown>[];
const holdSaves = () => {
  let release = () => {};
  hold = new Promise((resolve) => {
    release = resolve;
  });
  return () => act(async () => release());
};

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
  hold = Promise.resolve();
  sent = [];
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.changePlaces"]);
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  registerTestMutation(
    stockSettingsRefs.save,
    async (args: Record<string, unknown>) => {
      sent.push(args);
      await hold;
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
    const { container } = show(<StepsScreen built={SOME} />);
    expect(await radio("Scan onto the truck: Can skip")).toBeChecked();
    // The ready-made sets, and one each for the sign, storing, labels,
    // counting and scan.
    expect(screen.getAllByRole("radiogroup")).toHaveLength(6);
    expect(screen.queryByText("Plan the truck")).toBeNull();
    expect(
      screen.getByText("Whoever does not scan can load a wrong pallet"),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);

    fireEvent.click(await radio("Scan onto the truck: Must"));
    await waitFor(async () => expect(await flow()).toEqual({ scan: "must" }));
    expect(await radio("Scan onto the truck: Must")).toBeChecked();
    expect(screen.queryByText(/load a wrong pallet/)).toBeNull();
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

describe("counting at the customer", () => {
  it("says what it costs, unless it is a must", async () => {
    show(<StepsScreen built={["arrive"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "More steps" }));
    expect(await radio("Count at the customer: Off")).toBeChecked();
    const none = "The app does not know what arrived";
    const less = "Missing pieces show only when somebody says so";
    expect(screen.getByText(none)).toBeVisible();
    fireEvent.click(await radio("Count at the customer: Can skip"));
    expect(await screen.findByText(less)).toBeVisible();
    fireEvent.click(await radio("Count at the customer: Must"));
    await waitFor(async () => expect(await flow()).toEqual({ arrive: "must" }));
    expect(screen.queryByText(none)).toBeNull();
    expect(screen.queryByText(less)).toBeNull();
  });
});

/** Whether leaving now would be asked about: something is still saving. */
const held = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

describe("choosing while a save runs", () => {
  it("keeps the place, shows the choice, and sends the rest in one go", async () => {
    show(<StepsScreen />);
    const first = await radio("Scan onto the truck: Must");
    const release = holdSaves();
    first.focus();
    fireEvent.click(first);
    for (const one of screen.getAllByRole("radio")) expect(one).toBeEnabled();
    expect(first).toHaveFocus();

    fireEvent.click(await radio("Check the count: Must"));
    fireEvent.click(await radio("Scan floor label: Must"));
    fireEvent.click(await radio("Scan floor label: Off"));
    expect(await radio("Check the count: Must")).toBeChecked();
    expect(await radio("Scan floor label: Off")).toBeChecked();
    expect(sent).toHaveLength(1);
    expect(held()).toBe(true);

    await release();
    await waitFor(async () =>
      expect(await flow()).toEqual({
        scan: "must",
        count: "must",
        label: "off",
      }),
    );
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      set: { flow: { count: "must", label: "off" } },
    });
    await waitFor(() => expect(held()).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends nothing again that the server has by then", async () => {
    show(<StepsScreen />);
    await radio("Scan onto the truck: Must");
    const release = holdSaves();
    for (const state of ["Must", "Off", "Must"])
      fireEvent.click(await radio(`Scan onto the truck: ${state}`));
    await release();
    await waitFor(() => expect(held()).toBe(false));
    expect(sent).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops what was not sent when refused, and says why", async () => {
    show(<StepsScreen />);
    await radio("Scan onto the truck: Must");
    const release = holdSaves();
    fireEvent.click(await radio("Scan onto the truck: Must"));
    fireEvent.click(await radio("Check the count: Must"));
    await save({ flow: { next: "must" } });
    await release();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Somebody changed the settings just now",
    );
    expect(sent).toHaveLength(1);
    expect(await radio("Scan onto the truck: Can skip")).toBeChecked();
    expect(await radio("Check the count: Can skip")).toBeChecked();
    expect(await radio("Sign for the next machine: Must")).toBeChecked();
  });

  it("shows a step under a switched-off one as it will be", async () => {
    await save({ flow: { store: "off", label: "must" } });
    show(<StepsScreen />);
    const store = await radio("Store in a spot: Can skip");
    holdSaves();
    fireEvent.click(store);
    expect(await radio("Scan floor label: Must")).toBeChecked();
  });
});

describe("what the page says about a choice", () => {
  it("draws only built steps, and says which can be skipped", async () => {
    // Written by a newer version: planning is not built here.
    await world.t.run((ctx) =>
      ctx.db.insert("stockSettings", {
        ...DEFAULT_STOCK_SETTINGS,
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        flow: { plan: "must", store: "must" },
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      } as never),
    );
    show(<StepsScreen built={SOME} />);
    const strip = await screen.findByRole("list", { name: "Steps in use" });
    expect(
      within(strip)
        .getAllByRole("listitem")
        .map((step) => step.textContent),
    ).toEqual(["Pack", "Sign, Can skip", "Store", "Load"]);
  });

  it("says only what is true for the state that is chosen", async () => {
    show(<StepsScreen built={SOME} />);
    const says = (text: string) => screen.queryByText(text);
    const choose = async (name: string) => {
      fireEvent.click(await radio(name));
      await waitFor(() => expect(held()).toBe(false));
    };
    await radio("Scan onto the truck: Off");
    expect(
      says("Whoever does not scan can choose a wrong spot unnoticed"),
    ).not.toBeNull();
    expect(says("Nobody has to check the count")).not.toBeNull();

    await choose("Scan onto the truck: Off");
    expect(
      says("Nobody scans, so a wrong pallet can leave unnoticed"),
    ).not.toBeNull();
    await choose("Scan floor label: Off");
    expect(says("A wrong spot shows only when somebody looks")).not.toBeNull();
    await choose("Check the count: Off");
    expect(
      says("The count is not checked when a pallet is stored"),
    ).not.toBeNull();
    // Nothing is stored, so nothing is counted while storing.
    await choose("Store in a spot: Off");
    expect(says("The count is not checked when a pallet is stored")).toBeNull();
    expect(says("Nobody has to check the count")).toBeNull();
  });

  it("names the set on the first page once two steps are built", async () => {
    function Now({ built }: { built: readonly FlowRule[] }) {
      return <p>{useStepsNow(built)(flowRules(null))}</p>;
    }
    show(
      <>
        <Now built={["scan"]} />
        <Now built={["scan", "label"]} />
      </>,
    );
    expect(screen.getByText("Can skip")).toBeVisible();
    expect(screen.getByText("Simple")).toBeVisible();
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
