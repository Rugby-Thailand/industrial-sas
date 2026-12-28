/** The evening question on the real functions of the server. */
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
import { dayCheckRefs } from "@/lib/convex/stockApi";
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
import type { Id } from "../../../convex/_generated/dataModel";
import * as dayChecks from "../../../convex/stock/dayChecks";
import * as packing from "../../../convex/stock/packing";
import { DayRows } from "./DayRows";
import { EveningScreen } from "./EveningScreen";
import { TruckSettingsScreen } from "./settings/TrucksPage";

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

/** Bangkok is UTC+7. */
const today = "2026-12-28";
const at = (time: string) =>
  vi.setSystemTime(new Date(`${today}T${time}:00+07:00`));

let world: Awaited<ReturnType<typeof createStockWorld>>;
let pallets: PalletId[];
let requests = 0;

/** Somebody else does something, on another phone. */
const elsewhere = async (fn: unknown, args: object) => {
  const answer = await call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `other-${++requests}`,
    ...args,
  });
  await act(refresh);
  return answer;
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("16:59");
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "stock.changePlaces"]);
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  const jobId = await insertPackJob(world, "FO-1", {
    productId: world.products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn: today,
  });
  const { customerId } = (await world.get(jobId))!;
  await world.t.run((ctx) => ctx.db.patch(customerId, { name: "Siam" }));
  pallets = [];
  for (let i = 0; i < 2; i++) {
    const packed = await call(world, packing.full, {
      warehouseId: world.warehouseId,
      requestId: `pack-${++requests}`,
      ...{ buildingId: world.buildingId, jobId, pieces: 400 },
    });
    pallets.push(
      ...(expectAllowed(packed) as { palletIds: PalletId[] }).palletIds,
    );
  }
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [dayCheckRefs.answer, "answer"],
    [dayCheckRefs.reopen, "reopen"],
    [dayCheckRefs.saveSettings, "saveSettings"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(
          makeFunctionReference<"mutation">(`stock/dayChecks:${name}`),
          args,
        );
      await refresh();
      return answer;
    });
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/storage-map/evening",
  );
});
afterEach(() => {
  expect(refused).toEqual([]);
  vi.useRealTimers();
});

const show = (page: ReactNode) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    workspace: false,
  });
const press = async (name: string | RegExp) => {
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
/** A page that was open looks at the clock again. */
const lookAgain = () =>
  act(() => void window.dispatchEvent(new Event("focus")));
const gone = async () =>
  Promise.all(
    pallets.map(async (id) => (await world.get(id))!.retirementKind ?? "here"),
  );

describe("the row on a page", () => {
  it("comes at the hour without a reload", async () => {
    show(<DayRows warehouseId={who.warehouseId} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.queryByText("Did these leave today?")).toBeNull();
    at("17:00");
    lookAgain();
    expect(await screen.findByText("Did these leave today?")).toBeVisible();
    expect(screen.getByText("2 pallets")).toBeVisible();
  });
});

describe("the page without a building to ask about", () => {
  const says = (words: string) =>
    waitFor(() => expect(screen.getByText(words)).toBeVisible());

  it("says from when it asks, and then asks", async () => {
    show(<EveningScreen />);
    await says("Asked from 17:00.");
    at("17:00");
    lookAgain();
    expect(await screen.findByRole("button", { name: /Siam/ })).toBeVisible();
  });

  it("says that the question is off", async () => {
    await elsewhere(dayChecks.saveSettings, {
      ...{ buildingId: world.buildingId, set: { evening: false } },
    });
    show(<EveningScreen />);
    await says("This question is switched off in Settings.");
  });
});

describe("the question", () => {
  beforeEach(() => at("17:05"));

  it("takes two taps, and can be undone", async () => {
    const { container } = show(<EveningScreen />);
    const siam = await screen.findByRole("button", { name: /Siam/ });
    expect(siam).toHaveAttribute("aria-pressed", "false");
    expect((await axe(container)).violations).toEqual([]);
    await press(/Siam/);
    await press("2 pallets left");
    expect(await screen.findByRole("status")).toHaveTextContent(
      /2 pallets left.*17:05/,
    );
    expect(await gone()).toEqual(["SHIPPED", "SHIPPED"]);

    await press("Undo");
    expect(await screen.findByRole("button", { name: /Siam/ })).toBeVisible();
    expect(await gone()).toEqual(["here", "here"]);
  });

  it("shows who was faster, without a reload", async () => {
    show(<EveningScreen />);
    await screen.findByRole("button", { name: /Siam/ });
    expectWritten(
      await elsewhere(dayChecks.answer, {
        ...{ buildingId: world.buildingId, day: today },
        truckIds: [],
        palletIds: [],
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      /Nothing left.*17:05/,
    );
    expect(screen.queryByRole("button", { name: /Siam/ })).toBeNull();
  });

  it("has one button for nothing", async () => {
    show(<EveningScreen />);
    await press("Nothing left");
    expect(await screen.findByRole("status")).toHaveTextContent("Nothing left");
    expect(await gone()).toEqual(["here", "here"]);
  });
});

describe("the settings of trucks", () => {
  it("switches the question off and moves its hour", async () => {
    const { container } = show(<TruckSettingsScreen />);
    await press("One hour later");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("18:00"),
    );
    expect((await axe(container)).violations).toEqual([]);
    const asks = screen.getByRole("switch", { name: "Ask what left today" });
    await waitFor(() => expect(asks).toBeEnabled());
    fireEvent.click(asks);
    await waitFor(async () =>
      expect((await world.rows("stockSettings"))[0]).toMatchObject({
        trucks: { hour: 18, evening: false },
      }),
    );
  });
});
