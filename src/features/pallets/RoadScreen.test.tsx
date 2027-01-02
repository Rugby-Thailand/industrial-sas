/**
 * Trucks on the road and what arrived, on the real functions of the server:
 * the list, one sending, the way there, and what the loading pages say of it.
 */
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
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({
  /** The chosen warehouse, and who listens when another one is. */
  warehouseId: "",
  warehouses: [] as { id: string }[],
  listeners: new Set<() => void>(),
  /** The warehouses the page was drawn for. */
  drawn: new Set<string>(),
  rights: new Set<string>(),
}));
const choose = (id: string) => {
  who.warehouseId = id;
  for (const listener of who.listeners) listener();
};
const useChosen = () =>
  useSyncExternalStore(
    (listener) => {
      who.listeners.add(listener);
      return () => who.listeners.delete(listener);
    },
    () => who.warehouseId,
  );
const useDrawn = () => {
  const warehouseId = useChosen();
  who.drawn.add(warehouseId);
  return warehouseId;
};
vi.mock("@/hooks/useCan", () => ({
  useCan: (feature: string, action: string) =>
    who.rights.has(`${feature}.${action}`),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(useDrawn()),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    readiness: { kind: "READY_TO_QUERY" },
    warehouses: who.warehouses,
    selectedWarehouseId: useChosen(),
    selectWarehouse: choose,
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
import { arrivalRefs, loadRefs, roadRefs } from "@/lib/convex/stockApi";
import { palletRoadPath } from "@/lib/storageMapPaths";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { lineChat, lineConnection } from "@tests/fixtures/sales-world";
import { expectWritten } from "@tests/fixtures/stock-world";
import type { LoadId } from "@tests/fixtures/truck-world";
import { CODE } from "../../../convex/model/authorization/featureRegistry";
import type { Carrier } from "../../../convex/model/stock/carriers";
import { FloorScreen, JobsPage, JobsScreen, LoadScreen, RoadScreen } from ".";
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
const HERE = "/en/storage-map/arrive";
const LOAD = "/en/storage-map/load";

type World = Awaited<ReturnType<typeof arrivalWorld>>;
let w: World;
let stopHistory = () => {};

async function begin(
  arrive: Parameters<typeof arrivalWorld>[0] = "must",
  address = LOAD,
) {
  const { read, sendReply } = CODE.customerLine;
  w = await arrivalWorld(arrive, {
    ...{ modules: MODULES, grants: [read, sendReply] },
  });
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
    [roadRefs.change, "road:change"],
    [roadRefs.delivered, "road:delivered"],
    [roadRefs.notDelivered, "road:notDelivered"],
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
/** What Siam gets of that truck, on its own page. */
const siamOnly = async () => {
  const truck = await mixed();
  const { _id } = await w.sendingOf(truck);
  window.history.replaceState({}, "", `${HERE}?sending=${_id}`);
  return truck;
};
const CHAI = {
  ...{ id: "chai", name: "Chai Express", hours: 24, usual: true as const },
  page: "https://track.example.com/parcel/{number}",
};
const { usual: _usual, ...NOT_USUAL } = CHAI;
void _usual;
const OWN = { id: "own", name: "Our own driver" };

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
const show = (page: ReactNode = <RoadScreen />, locale: "en" | "th" = "en") =>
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
const heading = (name: string | RegExp) =>
  screen.findByRole("heading", { name });
const pieces = (name: string | RegExp = /^Pieces that arrived/) =>
  screen.findByRole("textbox", { name });
const codeOf = async (index: number) => (await w.world.get(w.s[index]!))!.code;
const textOf = (row: HTMLElement) => row.textContent;
const said = async (truck: LoadId) =>
  (await w.sendingsOf(truck)).map(({ arrival }) => arrival !== undefined);

describe("what one customer gets", () => {
  it("is delivered with one tap, which is not that all arrived", async () => {
    await begin("skip");
    const truck = await siamOnly();
    const { container } = show();
    await heading("Siam");
    expect((await axe(container)).violations).toEqual([]);
    expect(screen.queryByText(/^Delivered \d/)).toBeNull();
    await press("Delivered");
    expect(await screen.findByText(/^Delivered \d\d:\d\d$/)).toBeVisible();
    expect(await said(truck)).toEqual([false, false]);
    expect(await w.sendingOf(truck)).toHaveProperty("deliveredAt");
    await press("Undo: delivered");
    await waitFor(() => expect(screen.queryByText(/^Delivered \d/)).toBeNull());
    expect(await w.sendingOf(truck)).not.toHaveProperty("deliveredAt");
    await press("Delivered");
    await screen.findByText(/^Delivered \d/);
    expect(screen.queryByRole("button", { name: "Delivered" })).toBeNull();
    await press("All arrived");
    await screen.findByRole("button", { name: "Done" });
    expect(screen.getByText("All arrived")).toBeVisible();
    expect(await said(truck)).toEqual([false, true]);
    // What the customer said is taken back before "Delivered" can be.
    expect(
      screen.queryByRole("button", { name: "Undo: delivered" }),
    ).toBeNull();
    await press("Undo: what arrived");
    await screen.findByRole("button", { name: "Undo: delivered" });
    expect(await said(truck)).toEqual([false, false]);
  });

  it("can all be there before anybody looked, and ends where it began", async () => {
    await begin("skip");
    const truck = await siamOnly();
    show();
    await press("All arrived");
    await press("Done");
    expect(await said(truck)).toEqual([false, true]);
    await waitFor(() => expect(url()).toBe(LOAD));
  });

  it("asks for a number only where pieces are missing", async () => {
    await begin();
    const truck = await siamOnly();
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
    expect(await screen.findByText("Arrived, 790 pieces")).toBeVisible();
    // On the line that says it, and on the pallet.
    expect(screen.getAllByText("10 missing")).toHaveLength(2);
    expect(await w.job()).toMatchObject({ left: 790, missing: 10 });
  });

  it("takes a pallet back that the customer does not want", async () => {
    await begin();
    const truck = await siamOnly();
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
    expect(await screen.findByText("1 pallet back")).toBeVisible();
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
    const truck = await siamOnly();
    const page = url();
    show();
    const code = await codeOf(0);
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

  it("follows what somebody else said meanwhile", async () => {
    await begin();
    const truck = await siamOnly();
    show();
    await heading("Siam");
    expectWritten(await w.delivered(await w.sendingOf(truck)));
    await act(refresh);
    await screen.findByText(/^Delivered \d/);
    await w.arrived(await w.sendingOf(truck));
    await act(refresh);
    expect(await screen.findByRole("button", { name: "Done" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "All arrived" })).toBeNull();
  });

  it("can only be looked at without the right", async () => {
    await begin();
    who.rights = new Set();
    expectWritten(await w.trucks({ carriers: [CHAI] }));
    await siamOnly();
    show();
    await heading("Siam");
    expect(screen.getByText("You may only look at this")).toBeVisible();
    // Nobody here can add it.
    expect(screen.getByText("Chai Express")).toBeVisible();
    expect(screen.queryByText(/^Add their number/)).toBeNull();
    for (const name of [
      /arrived/,
      /elivered/,
      /Chai Express/,
      new RegExp(await codeOf(0)),
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("asks who drives it only where somebody can say so", async () => {
    await begin();
    const truck = await siamOnly();
    show();
    expect(await screen.findByText("Who drives it?")).toBeVisible();
    const sending = await w.sendingOf(truck);
    await w.arrived(sending);
    await refresh();
    expect(await screen.findByText("Not known yet")).toBeVisible();
    expect(screen.queryByText("Who drives it?")).toBeNull();
    cleanup();
    expectWritten(await w.unsaying(sending));
    who.rights = new Set();
    show(undefined, "th");
    expect(await screen.findByText("ยังไม่รู้")).toBeVisible();
    expect(screen.queryByText("ใครไปส่ง")).toBeNull();
  });

  it("opens in its own warehouse, and Back is where the link was", async () => {
    await begin();
    const truck = await w.sent([w.s[0]!]);
    const { _id: sendingId } = await w.sendingOf(truck);
    const { warehouseId } = w;
    const other = w.world.warehouses.bravoA;
    who.warehouses = [{ id: other }, { id: warehouseId }];
    who.warehouseId = other;
    who.drawn.clear();
    goTo(`/en${palletRoadPath({ sendingId, warehouseId })}`);
    show();
    await heading("Siam");
    expect(who.warehouseId).toBe(warehouseId);
    // In the other one it would say that the truck is not here any more.
    expect([...who.drawn]).toEqual([warehouseId]);
    await nativeBack();
    expect(url()).toBe(LOAD);
  });

  it.each(["truck", "sending"])(
    "says that it is not here for a wrong %s in the address",
    async (key) => {
      await begin("must", `${HERE}?${key}=nothing`);
      show();
      expect(
        await screen.findByText("This truck is not here any more"),
      ).toBeVisible();
    },
  );

  it("speaks Thai", async () => {
    await begin();
    await siamOnly();
    window.history.replaceState({}, "", url().replace("/en/", "/th/"));
    show(undefined, "th");
    expect(
      await screen.findByRole("button", { name: "ส่งถึงแล้ว" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "ถึงครบ" })).toBeVisible();
  });
});

describe("the question in LINE", () => {
  const rowOf = async (title: string) =>
    (await screen.findByText(title)).closest("li")!;
  /** A question to Siam, as the queue leaves it. */
  const question = async (truck: LoadId, state: "SENT" | "FAILED") => {
    const { _id, warehouseId, sentByUserId } = await w.sendingOf(truck);
    const customerId = (await w.customerOf(w.siam))!;
    const connectionId = await lineConnection(w.world);
    const chatId = await lineChat(w.world, 1, { connectionId, customerId });
    await w.world.t.run((ctx) =>
      ctx.db.insert("customerLineMessages", {
        ...{ orgId: w.world.orgA, connectionId, chatId, customerId },
        ...{ from: "APP", kind: "QUESTION", at: Date.now(), state },
        ...{ uncertain: state === "FAILED", finishedAt: Date.now() },
        ...{ dispatchId: _id, warehouseId, queuedByUserId: sentByUserId },
      }),
    );
  };
  const ask = async (carriers: readonly Carrier[] = [OWN]) =>
    expectWritten(await w.trucks({ ask: true, carriers }));

  it("says nothing of it where customers are not asked", async () => {
    await begin("skip");
    await siamOnly();
    show();
    await heading("Siam");
    expect(screen.queryByText(/LINE/)).toBeNull();
  });

  it("has somebody call a customer without a chat", async () => {
    await begin("skip");
    await ask();
    await siamOnly();
    const { container } = show();
    expect(await rowOf("Not asked in LINE")).toHaveTextContent("Ask by phone");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("says when it goes out, by the time or once it is delivered", async () => {
    await begin("skip");
    await ask([{ ...CHAI, hours: 24 * 7 }]);
    const truck = await siamOnly();
    const connectionId = await lineConnection(w.world);
    await lineChat(w.world, 1, {
      connectionId,
      customerId: (await w.customerOf(w.siam))!,
    });
    show();
    expect(await rowOf("Asks in LINE")).toHaveTextContent(/\d\d:\d\d$/);
    expectWritten(
      await w.follow(await w.sendingOf(truck), { expectedAt: null }),
    );
    await act(refresh);
    await waitFor(async () =>
      expect(await rowOf("Asks in LINE")).toHaveTextContent(
        "Once it is delivered",
      ),
    );
  });

  it("says when it was asked, and that the customer said what arrived", async () => {
    await begin("skip");
    await ask();
    const truck = await siamOnly();
    await question(truck, "SENT");
    show();
    expect(await rowOf("Asked in LINE")).toHaveTextContent(/Today \d\d:\d\d$/);
    const { _id } = await w.sendingOf(truck);
    await w.world.t.run((ctx) =>
      ctx.db.patch(_id, { arrival: { at: Date.now(), byCustomer: true } }),
    );
    await act(refresh);
    expect(await rowOf("All arrived")).toHaveTextContent("Siam (LINE)");
    expect(screen.queryByText("Asked in LINE")).toBeNull();
  });

  it("does not say it was asked when nobody knows", async () => {
    await begin("skip");
    await ask();
    await question(await siamOnly(), "FAILED");
    show();
    expect(await rowOf("Maybe not asked in LINE")).toHaveTextContent(
      "Ask by phone",
    );
  });
});

describe("who drives it", () => {
  const change = async (label: RegExp, value: string) =>
    fireEvent.change(await screen.findByLabelText(label), {
      target: { value },
    });
  const choose = async (company: string) => {
    fireEvent.click(
      await screen.findByRole("combobox", { name: /Delivery company/ }),
    );
    fireEvent.click(await screen.findByRole("option", { name: company }));
  };

  it("is filled in by the office, with the way to the company's page", async () => {
    await begin("skip");
    expectWritten(await w.trucks({ carriers: [CHAI, OWN] }));
    const truck = await siamOnly();
    const { container } = show();
    const row = await screen.findByRole("button", { name: /^Chai Express/ });
    expect(row).toHaveTextContent("Add their number to see where it is");
    expect(row).toHaveTextContent(/Tomorrow \d\d:\d\d/);
    expect(screen.queryByRole("link")).toBeNull();
    await press(/^Chai Express/);
    await heading("Who drives it?");
    expect((await axe(container)).violations).toEqual([]);
    await change(/Their number/, "CE 12/7");
    await press("Save");
    const link = await screen.findByRole("link", { name: "See where it is" });
    expect(link).toHaveAttribute(
      "href",
      "https://track.example.com/parcel/CE%2012%2F7",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(await w.sendingOf(truck)).toMatchObject({
      carrier: { id: "chai" },
      trackingNumber: "CE 12/7",
    });
  });

  it("gives the time a company usually takes, and keeps one that is typed", async () => {
    await begin("skip");
    expectWritten(await w.trucks({ carriers: [NOT_USUAL, OWN] }));
    const truck = await siamOnly();
    show();
    await press(/^Who drives it\?/);
    await choose("Chai Express");
    const { sentAt } = await w.sendingOf(truck);
    const arrives = new Intl.DateTimeFormat("en-CA", {
      ...{ timeZone: "Asia/Bangkok", dateStyle: "short" },
    }).format(sentAt + 24 * 60 * 60 * 1000);
    expect(screen.getByLabelText(/Should arrive on/)).toHaveValue(arrives);
    await change(/Should arrive on/, "");
    await press("Save");
    expect(await screen.findByText("Enter the day too")).toBeVisible();
    await change(/Should arrive on/, "2026-01-01");
    expect(
      await screen.findByText("Choose a time after the truck left"),
    ).toBeVisible();
    await change(/Should arrive on/, arrives);
    await change(/^Time/, "08:30");
    await press("Save");
    await screen.findByRole("button", {
      name: /^Chai Express.*Tomorrow 08:30/,
    });
    expect((await w.sendingOf(truck)).expectedAt).toBe(
      Date.parse(`${arrives}T08:30:00+07:00`),
    );
  });

  it("says at the day or at the time what is wrong there", async () => {
    await begin("skip");
    const truck = await siamOnly();
    show();
    await press(/^Who drives it\?/);
    const day = await screen.findByLabelText(/Should arrive on/);
    const time = screen.getByLabelText(/^Time/);
    const saying = async (at: HTMLElement, words: string) => {
      await waitFor(() => expect(at).toHaveAccessibleDescription(words));
      expect(at).toBeInvalid();
      expect(at === day ? time : day).toBeValid();
    };
    // 2570 is what a calendar on the wall says for 2027.
    await change(/Should arrive on/, "2570-01-05");
    await press("Save");
    await saying(day, "More than a year away. Check the year");
    await change(/Should arrive on/, "20270-01-05");
    await saying(day, "More than a year away. Check the year");
    await change(/Should arrive on/, "2026-01-01");
    await saying(day, "Choose a time after the truck left");
    const { sentAt } = await w.sendingOf(truck);
    await change(
      /Should arrive on/,
      new Date(sentAt + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    );
    await change(/^Time/, "");
    await saying(time, "Enter the time too");
    expect(await w.sendingOf(truck)).not.toHaveProperty("expectedAt");
  });

  it("asks before something that was typed is lost, and goes back to the sending", async () => {
    await begin("skip");
    await siamOnly();
    const page = url();
    show();
    await press(/^Who drives it\?/);
    await change(/Their number/, "1");
    await nativeBack();
    await screen.findByRole("dialog");
    await press("Discard changes");
    await heading("Siam");
    expect(url()).toBe(page);
  });
});

describe("the list", () => {
  /** Says when a sending should have been there, also before it left. */
  const expected = (id: string, expectedAt: number) =>
    w.world.t.run((ctx) => ctx.db.patch(id as never, { expectedAt } as never));

  it("has who is late first, then the others, then who has to confirm", async () => {
    await begin("must", HERE);
    show();
    expect(await screen.findByText("Nothing is on the road")).toBeVisible();
    const truck = await w.sent([w.s[0]!, w.h[0]!]);
    const second = await w.sent([w.s[1]!, w.h[1]!]);
    const [siam, hana] = [
      await w.sendingOf(truck),
      await w.sendingOf(truck, w.hana),
    ];
    await expected(hana._id, Date.now() - 26 * 60 * 60 * 1000);
    await expected(siam._id, Date.now() + 50 * 60 * 60 * 1000);
    expectWritten(await w.delivered(await w.sendingOf(second)));
    await act(refresh);
    await waitFor(async () =>
      expect(
        (await screen.findAllByRole("heading", { level: 2 })).map(textOf),
      ).toEqual([
        "Late1",
        "Later1",
        "No time yet1",
        "Delivered, not confirmed1",
      ]),
    );
    expect(screen.getAllByRole("listitem").map(textOf)).toEqual([
      expect.stringMatching(/^Hana1 palletYesterday \d\d:\d\d$/),
      expect.stringMatching(/^Siam1 pallet\w{3}, \w{3} \d+ \d\d:\d\d$/),
      expect.stringMatching(/^Hana1 palletLeft \d\d:\d\d$/),
      expect.stringMatching(/^Siam1 palletDelivered \d\d:\d\d$/),
    ]);
  });

  it("says in Thai that a later day is after today, not the next day", async () => {
    await begin("must", HERE.replace("/en/", "/th/"));
    const { _id } = await w.sendingOf(await w.sent([w.s[0]!]));
    await expected(_id, Date.now() + 8 * 24 * 60 * 60 * 1000);
    show(undefined, "th");
    expect(await heading(/^หลังวันนี้/)).toBeVisible();
  });

  it("opens a sending, and Back is the list again", async () => {
    await begin("must", HERE);
    const sending = await w.sendingOf(await w.sent([w.s[0]!]));
    await w.sent([w.h[0]!]);
    show();
    await press(/^Siam/);
    await heading("Siam");
    expect(url()).toBe(`${HERE}?sending=${sending._id}`);
    await nativeBack();
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(url()).toBe(HERE);
  });

  it("has the customers of one truck, also who confirmed it", async () => {
    await begin();
    const truck = await mixed();
    await w.arrived(await w.sendingOf(truck));
    show();
    await heading(/^Truck S-/);
    expect(screen.getAllByRole("listitem").map(textOf)).toEqual([
      "SiamArrived, 800 pieces",
      expect.stringMatching(/^Hana1 pallet/),
    ]);
    await press(/^Hana/);
    await heading("Hana");
    await nativeBack();
    await heading(/^Truck S-/);
    expect(url()).toBe(`${HERE}?truck=${truck}`);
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
    const many = "More is on the road than this list can show";
    expect(await screen.findByText(many)).toBeVisible();
    expect(screen.queryByText("Nothing is on the road")).toBeNull();
    cleanup();
    show(<JobsScreen />);
    expect(
      await screen.findByRole("link", { name: new RegExp(many) }),
    ).toHaveAttribute("href", "/storage-map/arrive");
  });
});

describe("the way there", () => {
  it("is one line below the trucks that left, and says how many are late", async () => {
    await begin();
    const first = await w.sendingOf(await w.sent([w.s[0]!]));
    show(<LoadScreen />);
    const line = await screen.findByRole("link", { name: /On the road/ });
    // With one there is nothing to choose.
    expect(line).toHaveAttribute(
      "href",
      `/storage-map/arrive?sending=${first._id}`,
    );
    expect(line).toHaveTextContent("1 delivery");
    expect(line).not.toHaveTextContent("late");
    const second = await w.sendingOf(await w.sent([w.s[1]!]));
    await w.world.t.run((ctx) =>
      ctx.db.patch(first._id, { expectedAt: Date.now() - 1 }),
    );
    await act(refresh);
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: /On the road/ }),
      ).toHaveTextContent("2 deliveries · 1 late"),
    );
    expect(screen.getByRole("link", { name: /On the road/ })).toHaveAttribute(
      "href",
      "/storage-map/arrive",
    );
    for (const sending of [first, second]) await w.arrived(sending);
    await act(refresh);
    await waitFor(() => expect(screen.queryByText("On the road")).toBeNull());
    expect(screen.getByText("Left today")).toBeVisible();
  });

  it("says when more are late than it reads, and the page does too", async () => {
    await begin();
    const truck = await w.sent([w.s[0]!]);
    const { _id, _creationTime, ...row } = await w.sendingOf(truck);
    void _creationTime;
    const late = (minutes: number) => ({
      expectedAt: Date.now() - minutes * 60 * 1000,
    });
    // As many as it reads, and the one from this evening behind them is not.
    await w.world.t.run(async (ctx) => {
      await ctx.db.patch(_id, late(1));
      for (let i = 2; i <= 50; i++)
        await ctx.db.insert("stockDispatches", { ...row, ...late(i) });
      await ctx.db.insert("stockDispatches", { ...row, ...late(-600) });
    });
    show(<JobsScreen />);
    const line = () => screen.findByRole("link", { name: /On the road/ });
    expect(await line()).toHaveTextContent("50 deliveries and more · 50 late");
    await w.world.t.run((ctx) =>
      ctx.db.insert("stockDispatches", { ...row, ...late(90) }),
    );
    await act(refresh);
    await waitFor(async () =>
      expect(await line()).toHaveTextContent(/and more · 50\+ late/),
    );
    cleanup();
    goTo(HERE);
    show();
    expect(await heading(/^Late/)).toHaveTextContent("Late50+");
  });

  it("stands on the page of the jobs too", async () => {
    await begin();
    await w.sent([w.s[0]!]);
    show(<JobsScreen />);
    expect(
      await screen.findByRole("link", { name: /On the road/ }),
    ).toBeVisible();
  });

  it("does not stand before the next truck once one has left", async () => {
    await begin("skip");
    const truck = await w.sent([w.s[0]!]);
    goTo(`${LOAD}?truck=${truck}`);
    show(<LoadScreen />);
    const next = await screen.findByRole("button", { name: "Next truck" });
    const there = screen.getByRole("link", { name: "At the customer" });
    expect(there).toHaveAttribute("href", `/storage-map/arrive?truck=${truck}`);
    // The large button is the one that loading goes on with.
    expect(next).toHaveClass("h-14");
    expect(there).not.toHaveClass("h-14");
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
    expect(screen.queryByText("On the road")).toBeNull();
    goTo(`${LOAD}?truck=${truck}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("button", { name: "Next truck" });
    expect(screen.queryByRole("link", { name: /customer|arrived/ })).toBeNull();
  });

  it("its page says so for a truck, and asks nothing", async () => {
    await begin("off");
    await siamOnly();
    show();
    expect(
      await screen.findByText("Nobody has to say what arrived here"),
    ).toBeVisible();
    for (const name of ["All arrived", "Delivered", /^Who drives it/])
      expect(screen.queryByRole("button", { name })).toBeNull();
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
