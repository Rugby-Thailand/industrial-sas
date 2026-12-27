/**
 * What arrived at the customers, on the real functions of the server: the
 * page of a truck, the way to it, and what the loading pages say of it.
 */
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
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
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
import { arrivalRefs, loadRefs } from "@/lib/convex/stockApi";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { expectWritten } from "@tests/fixtures/stock-world";
import type { LoadId } from "@tests/fixtures/truck-world";
import { ArriveScreen, FloorScreen, JobsPage, JobsScreen, LoadScreen } from ".";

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
const HERE = "/en/storage-map/arrive";
const LOAD = "/en/storage-map/load";

type World = Awaited<ReturnType<typeof arrivalWorld>>;
let w: World;
let stopHistory = () => {};

async function begin(
  arrive: Parameters<typeof arrivalWorld>[0] = "must",
  address = LOAD,
) {
  w = await arrivalWorld(arrive, { modules: MODULES });
  who.warehouseId = w.warehouseId;
  // One building, as most sites have.
  await w.world.t.run((ctx) =>
    ctx.db.patch(w.world.otherBuildingId, { status: "ARCHIVED" }),
  );
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(w.world, identity);
  for (const [ref, name] of [
    [loadRefs.put, "loads:put"],
    [loadRefs.leave, "loads:leave"],
    [loadRefs.takeBack, "loads:takeBack"],
    [arrivalRefs.confirm, "arrivals:confirm"],
    [arrivalRefs.takeBack, "arrivals:takeBack"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      const answer: unknown = await w.world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", LOAD);
  stopHistory = trackAppHistory();
  if (address !== LOAD) window.history.pushState({}, "", address);
}
const goTo = (address: string) => window.history.pushState({}, "", address);
/** The truck with 400 and 400 for Siam and 400 for Hana. */
const mixed = async () => {
  const truck = await w.sent([w.s[0]!, w.s[1]!, w.h[0]!]);
  goTo(`${HERE}?truck=${truck}`);
  return truck;
};

beforeEach(() => {
  window.localStorage.clear();
  who.rights = new Set(["stock.handleGoods", "stock.planWork"]);
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const url = () => window.location.pathname + window.location.search;
const show = (page: ReactNode = <ArriveScreen />, locale: "en" | "th" = "en") =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale,
    workspace: false,
  });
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
const heading = (name: string | RegExp) =>
  screen.findByRole("heading", { name });
const pieces = (name: string | RegExp = /^Pieces that arrived/) =>
  screen.findByRole("textbox", { name });
const codeOf = async (index: number) => (await w.world.get(w.s[index]!))!.code;
const said = async (truck: LoadId) =>
  (await w.sendingsOf(truck)).map(({ arrival }) => arrival !== undefined);

describe("a truck at its customers", () => {
  it("is confirmed with one tap for each of them", async () => {
    await begin();
    const truck = await mixed();
    const { container } = show();
    await heading("Siam");
    expect((await axe(container)).violations).toEqual([]);
    // The other one is a line below, and can be the first as well.
    expect(screen.getByText("Hana")).toBeVisible();
    await press("All arrived");
    await heading("Hana");
    expect(await screen.findByText(/^Arrived, 800 pieces/)).toBeVisible();
    await press("All arrived");
    await press("Done");
    expect(await said(truck)).toEqual([true, true]);
    // Back where the way to this page began.
    await waitFor(() => expect(url()).toBe(LOAD));
    expect(await w.waiting()).toEqual([]);
  });

  it("takes the customer that somebody taps first", async () => {
    await begin();
    const truck = await mixed();
    show();
    await heading("Siam");
    await press(/^Hana/);
    await heading("Hana");
    await press("All arrived");
    await heading("Siam");
    const [siam, hana] = [
      await w.sendingOf(truck),
      await w.sendingOf(truck, w.hana),
    ];
    expect(siam).not.toHaveProperty("arrival");
    expect(hana).toHaveProperty("arrival");
  });

  it("asks for a number only where pieces are missing", async () => {
    await begin();
    const truck = await mixed();
    show();
    const code = await codeOf(0);
    await press(new RegExp(code));
    expect(await heading(code)).toBeVisible();
    expect(screen.getByText("Left the factory with 400 pcs")).toBeVisible();
    fireEvent.change(await pieces(), {
      target: { value: "390" },
    });
    expect(await screen.findByText("10 missing")).toBeVisible();
    await press("Save 390");
    // It is red on its picture, and nothing was sent yet.
    expect(
      await screen.findByRole("button", { name: /390 pcs, 10 missing/ }),
    ).toBeVisible();
    expect(await said(truck)).toEqual([false, false]);
    await press("The rest is right");
    await heading("Hana");
    expect(await screen.findByText("10 missing")).toBeVisible();
    expect(await w.job()).toMatchObject({ left: 790, missing: 10 });
  });

  it("takes a pallet back that the customer does not want", async () => {
    await begin();
    const truck = await mixed();
    const { container } = show();
    const code = await codeOf(0);
    await press(new RegExp(code));
    await press("The customer sends it back");
    await heading(`${code} goes back`);
    expect(screen.getByText("Siam does not take it")).toBeVisible();
    expect(screen.getByRole("button", { name: "Take it back" })).toBeDisabled();
    expect((await axe(container)).violations).toEqual([]);
    fireEvent.click(screen.getByLabelText("Damaged"));
    await press("Take it back");
    expect(
      await screen.findByRole("button", { name: /0 pcs, 400 back/ }),
    ).toBeVisible();
    await press("The rest is right");
    await heading("Hana");
    const pallet = (await w.world.get(w.s[0]!))!;
    expect(pallet).toMatchObject({ code, quantity: 400 });
    expect(pallet.holdReason).toBeDefined();
    expect(pallet).not.toHaveProperty("retiredAt");
    expect((await w.sendingOf(truck)).pallets[0]).toMatchObject({
      short: { back: { reason: "DAMAGED" } },
    });
  });

  it("goes back one step at a time, and asks before notes are lost", async () => {
    await begin();
    const truck = await mixed();
    show();
    const code = await codeOf(0);
    const page = `${HERE}?truck=${truck}`;
    await press(new RegExp(code));
    await press("The customer sends it back");
    await heading(`${code} goes back`);
    await nativeBack();
    await heading(code);
    expect(url()).toBe(`${page}&pallet=1`);
    fireEvent.change(await pieces(), {
      target: { value: "300" },
    });
    await press("Save 300");
    await screen.findByRole("button", { name: /300 pcs, 100 missing/ });
    // Opened again and left: what was said stays.
    await press(new RegExp(code));
    expect(await pieces()).toHaveValue("300");
    await nativeBack();
    await screen.findByRole("button", { name: /300 pcs, 100 missing/ });
    expect(url()).toBe(page);
    await nativeBack();
    await screen.findByRole("dialog");
    expect(await said(truck)).toEqual([false, false]);
    await press("Discard changes");
    await waitFor(() => expect(url()).toBe(LOAD));
  });

  it("asks of which job something is missing on a shared pallet", async () => {
    await begin();
    const { pallet } = await w.share();
    const truck = await w.sent([pallet]);
    goTo(`${HERE}?truck=${truck}`);
    show();
    const { code } = (await w.world.get(pallet))!;
    await press(new RegExp(code));
    await heading(code);
    fireEvent.change(await pieces(/FO-12/), {
      target: { value: "90" },
    });
    await press("Save 390");
    await press("The rest is right");
    await press("Done");
    expect(await w.job(w.small)).toMatchObject({ left: 300 });
    expect(await w.job(w.large)).toMatchObject({ left: 90, missing: 10 });
  });

  it("is open again after an Undo", async () => {
    await begin();
    const truck = await mixed();
    show();
    await heading("Siam");
    await press("All arrived");
    await heading("Hana");
    await press("Undo: Siam");
    await heading("Siam");
    await waitFor(async () =>
      expect(await said(truck)).toEqual([false, false]),
    );
    expect(screen.queryByRole("button", { name: "Undo: Siam" })).toBeNull();
  });

  it("follows what somebody else confirmed meanwhile", async () => {
    await begin();
    const truck = await mixed();
    show();
    await heading("Siam");
    await w.arrived(await w.sendingOf(truck));
    await act(refresh);
    await heading("Hana");
    expect(screen.getByText(/^Arrived, 800 pieces/)).toBeVisible();
  });

  it("can only be looked at without the right", async () => {
    await begin();
    who.rights = new Set();
    await mixed();
    show();
    await heading("Siam");
    expect(screen.getByText("You may not confirm this")).toBeVisible();
    expect(screen.queryByRole("button", { name: "All arrived" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: new RegExp(await codeOf(0)) }),
    ).toBeNull();
  });

  it("says that it is not here for a wrong address", async () => {
    await begin("must", `${HERE}?truck=nothing`);
    show();
    expect(
      await screen.findByText("This truck is not here any more"),
    ).toBeVisible();
  });

  it("speaks Thai", async () => {
    await begin();
    await mixed();
    window.history.replaceState({}, "", url().replace("/en/", "/th/"));
    show(undefined, "th");
    expect(await screen.findByRole("button", { name: "ถึงครบ" })).toBeVisible();
  });
});

describe("the way there", () => {
  it("is one line below the trucks that left, only while something waits", async () => {
    await begin();
    const first = await w.sent([w.s[0]!, w.h[0]!]);
    show(<LoadScreen />);
    const line = await screen.findByRole("link", { name: /What arrived\?/ });
    // With one truck there is nothing to choose.
    expect(line).toHaveAttribute("href", `/storage-map/arrive?truck=${first}`);
    expect(line).toHaveTextContent("1 truck");
    const second = await w.sent([w.s[1]!]);
    await act(refresh);
    expect(
      await screen.findByRole("link", { name: /What arrived\?.*2 trucks/ }),
    ).toHaveAttribute("href", "/storage-map/arrive");
    for (const truck of [first, second])
      for (const sending of await w.sendingsOf(truck)) await w.arrived(sending);
    await act(refresh);
    await waitFor(() => expect(screen.queryByText("What arrived?")).toBeNull());
    expect(screen.getByText("Left today")).toBeVisible();
  });

  it("stands on the page of the jobs too", async () => {
    await begin();
    await w.sent([w.s[0]!]);
    show(<JobsScreen />);
    expect(
      await screen.findByRole("link", { name: /What arrived\?/ }),
    ).toBeVisible();
  });

  it("never says that nothing waits while there is more than it reads", async () => {
    await begin("must", HERE);
    const truck = await w.sent([w.s[0]!]);
    const { _id, _creationTime, ...row } = (await w.sendingOf(truck))!;
    void [_id, _creationTime];
    await w.world.t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) await ctx.db.insert("stockDispatches", row);
    });
    // Nobody is asked about those any more, but others can be behind them.
    await w.rule({ arrive: "off" });
    show();
    const many = "There are more trucks than this list can show";
    expect(await screen.findByText(many)).toBeVisible();
    expect(screen.queryByText("Nothing to confirm")).toBeNull();
    cleanup();
    show(<JobsScreen />);
    expect(
      await screen.findByRole("link", { name: new RegExp(many) }),
    ).toHaveAttribute("href", "/storage-map/arrive");
  });

  it("lists the trucks that wait, the oldest first", async () => {
    await begin("must", HERE);
    show();
    expect(await screen.findByText("Nothing to confirm")).toBeVisible();
    const first = await w.sent([w.s[0]!, w.s[1]!]);
    await w.sent([w.h[0]!]);
    await act(refresh);
    const list = await screen.findByRole("list");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("2 pallets");
    fireEvent.click(within(rows[0]!).getByRole("button"));
    await heading("Siam");
    expect(url()).toBe(`${HERE}?truck=${first}`);
    await nativeBack();
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(url()).toBe(HERE);
  });

  it("is the main button once the truck has left", async () => {
    await begin();
    const truck = await w.sent([w.s[0]!]);
    goTo(`${LOAD}?truck=${truck}`);
    show(<LoadScreen />);
    expect(
      await screen.findByRole("link", { name: "At the customer" }),
    ).toHaveAttribute("href", `/storage-map/arrive?truck=${truck}`);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: w.s[0]!, arrived: 390 },
    ]);
    await act(refresh);
    expect(await screen.findByText(/^Arrived, 390 pieces/)).toBeVisible();
    expect(screen.getByText(/10 missing/)).toBeVisible();
    // It cannot come back as if it had not left, and the way out is there.
    await press("It has not left");
    expect(
      await screen.findByText(/Somebody confirmed what arrived/),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "What arrived" })).toHaveAttribute(
      "href",
      `/storage-map/arrive?truck=${truck}`,
    );
  });
});

describe("the office and the floor", () => {
  /** 10 of one pallet are missing, and another one came back. */
  const short = async () => {
    await begin();
    const truck = await w.sent([w.s[0]!, w.s[1]!]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: w.s[0]!, arrived: 390 },
      { palletId: w.s[1]!, arrived: 0, back: "DAMAGED" },
    ]);
  };

  it("see at the job why it is open again", async () => {
    await short();
    goTo("/en/storage-map/jobs");
    show(<JobsScreen />);
    const row = await screen.findByText(/10 did not arrive/);
    expect(row).toBeVisible();
    expect(row.closest("li, a, button")).toHaveTextContent("FO-1");
  });

  it("see at each pallet of the job what became of it", async () => {
    await short();
    goTo(`/en/storage-map/jobs?job=${w.siam}`);
    show(<JobsPage />);
    expect(await screen.findByText("Left, 10 did not arrive")).toBeVisible();
    expect(screen.getByText("Came back, on hold")).toBeVisible();
  });

  it("see it when somebody scans the pallet", async () => {
    await short();
    goTo(`/en/storage-map/floor?seen=${await codeOf(0)}`);
    show(<FloorScreen />);
    expect(await screen.findByText(/^Arrived, 390 pieces/)).toBeVisible();
    expect(screen.getByText(/10 missing/)).toBeVisible();
  });
});

describe("while the step is off", () => {
  it("nothing on the loading pages speaks of it", async () => {
    await begin("off");
    const truck = await w.sent([w.s[0]!]);
    show(<LoadScreen />);
    await screen.findByText("Left today");
    expect(screen.queryByText("What arrived?")).toBeNull();
    goTo(`${LOAD}?truck=${truck}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("button", { name: "Next truck" });
    expect(screen.queryByRole("link", { name: /customer|arrived/ })).toBeNull();
  });

  it("its page says so for a truck, and asks nothing", async () => {
    await begin("off");
    await mixed();
    show();
    expect(
      await screen.findByText("Nobody has to say what arrived here"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "All arrived" })).toBeNull();
  });
});

describe("a customer whose pallets are all scanned", () => {
  it("holds the truck until its own pallets are read, and no others", async () => {
    await begin("off");
    await w.rule({ scan: "off" });
    expectWritten(await w.only(w.hana, { scan: true }));
    show(<LoadScreen />);
    await press(/^Siam/);
    await press("Truck leaves with 3");
    await waitFor(async () =>
      expect(await w.world.rows("stockDispatches")).toHaveLength(1),
    );
    await screen.findByRole("heading", { level: 1, name: "Truck left" });
    await act(refresh);
    await press("Next truck");
    await press(/^Hana/);
    expect(
      await screen.findByRole("button", { name: "2 to scan" }),
    ).toBeDisabled();
    // The camera and the field are there now, though nobody else needs them.
    expect(screen.getByRole("button", { name: "Scan pallets" })).toBeVisible();
    const field = screen.getByLabelText("Number of another pallet");
    for (const id of w.h) {
      const { code } = (await w.world.get(id))!;
      fireEvent.change(field, { target: { value: code } });
      fireEvent.submit(field.closest("form") ?? field);
      fireEvent.keyDown(field, { key: "Enter" });
    }
    await press("Truck leaves with 2");
    await screen.findByRole("heading", { level: 1, name: "Truck left" });
  });
});
