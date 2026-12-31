/** Loading a truck without a signal, on the real functions of the server. */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refresh, refused, signal, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({ warehouseId: "", rights: new Set<string>() }));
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
    organization: { id: "org-a", timezone: "Asia/Bangkok" },
    readiness: { kind: "READY_TO_QUERY" },
    selectedWarehouseId: who.warehouseId,
    navigationPermissions: ["masterData.customer.read"],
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

/** What the camera reads. */
const eye = vi.hoisted(() => ({ read: (_code: string) => {} }));
vi.mock("@/features/finishedGoods/BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({ onCode }: { onCode: (code: string) => void }) => {
    eye.read = onCode;
    return null;
  },
}));

import { trackAppHistory } from "@/lib/browser/appHistory";
import { changeScan, listScans } from "@/lib/browser/scanOutbox";
import { loadRefs } from "@/lib/convex/stockApi";
import { isGuardTraversal } from "@/lib/navigationGuard";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import {
  DAO,
  forget,
  newPhone,
  NOK,
  shellNotices,
  showOnPhone,
  signalGoes,
  signalGoesQuietly,
  signalReturns,
  someoneSignsIn,
} from "@tests/fixtures/floor-phone";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { nativeBack } from "@tests/fixtures/native-back";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import { scannerKeys } from "@tests/fixtures/scanner";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import * as handling from "../../../../convex/stock/handling";
import * as loads from "../../../../convex/stock/loads";
import * as packing from "../../../../convex/stock/packing";
import * as plans from "../../../../convex/stock/plans";
import * as settings from "../../../../convex/stock/settings";
import { LoadScreen } from "..";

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
type PalletId = Id<"finishedGoodsPallets">;
const DAY_MS = 24 * 60 * 60 * 1000;

let world: Awaited<ReturnType<typeof createStockWorld>>;
let siam: PalletId[];
let hana: PalletId;
let stopHistory = () => {};
let requests = 0;
/** What the next answers do on their way back. */
let lose: number;
/** Each request that reached the server, by its ID. */
let sent: string[];

const elsewhere = (fn: unknown, args: object) =>
  call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `elsewhere-${++requests}`,
    ...args,
  });
async function pack(number: string, name: string, count: number) {
  const jobId = await insertPackJob(world, number, {
    productId: world.products.film,
    ordered: 4000,
    perPallet: 400,
  });
  const { customerId } = (await world.get(jobId))!;
  await world.t.run((ctx) => ctx.db.patch(customerId, { name }));
  const ids: PalletId[] = [];
  for (let i = 0; i < count; i++) {
    const { palletIds } = expectAllowed(
      await elsewhere(packing.full, {
        buildingId: world.buildingId,
        jobId,
        pieces: 400,
      }),
    ) as { palletIds: PalletId[] };
    ids.push(...palletIds);
  }
  return ids;
}

beforeEach(async () => {
  window.localStorage.clear();
  newPhone();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "stock.planWork"]);
  lose = 0;
  sent = [];
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  await usualPallet(world, world.products.film);
  siam = await pack("FO-1", "Siam", 3);
  [hana] = (await pack("FO-2", "Hana", 1)) as [PalletId];
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const [ref, name] of [
    [loadRefs.put, "loads:put"],
    [loadRefs.takeOff, "loads:takeOff"],
    [loadRefs.leave, "loads:leave"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      await signal();
      sent.push(String(args.requestId));
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      if (lose > 0) {
        lose--;
        throw new Error("Connection lost");
      }
      return answer;
    });
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/storage-map/load",
  );
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const show = () => showOnPhone(<LoadScreen />);
/** The page is closed, and opened again with a signal. */
const reload = async () => {
  cleanup();
  forget();
  await signalReturns();
  return show();
};
const press = async (name: string | RegExp) => {
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
const codeOf = async (id: PalletId) => (await world.get(id))!.code;
const label = (id: PalletId) => `ISAS:PALLET:1:${id}`;
/** Somebody scans, and looks for a second before the next one. */
function gun(code: string, apart = 1000) {
  scannerKeys(code);
  now += apart;
}
let now = 0;
beforeEach(() => {
  now = 1000;
  const real = performance.now.bind(performance);
  const start = real();
  vi.spyOn(performance, "now").mockImplementation(() => real() - start + now);
});
afterEach(() => void vi.restoreAllMocks());

const kept = () => listScans(NOK);
/** A tap that went through before the signal goes. */
const hanaIsOn = async () => {
  await press(/^Hana/);
  await waitFor(async () => expect(await onTrucks()).toHaveLength(1));
  await waitFor(() => expect(kept()).toHaveLength(0));
  await screen.findByRole("button", { name: "Truck leaves with 1" });
};
/** The question at the foot of the page, which waits a moment for a finger. */
const answer = async (name: string) => {
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name }).at(-1)).toBeEnabled(),
  );
  fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!);
};
const strip = () => screen.queryByTestId("connection-notice")?.textContent;
const trucks = async () =>
  (await world.rows("stockShipments")) as Doc<"stockShipments">[];
const onTrucks = async () =>
  (
    (await world.rows("stockShipmentPallets")) as Doc<"stockShipmentPallets">[]
  ).map(({ palletId, shipmentId }) => ({ palletId, shipmentId }));
const arrived = async (...ids: PalletId[]) => {
  await waitFor(() => expect(kept()).toHaveLength(0));
  const [truck, ...more] = await trucks();
  expect(more).toEqual([]);
  const rows = await onTrucks();
  expect(rows).toHaveLength(ids.length);
  expect(rows).toEqual(
    expect.arrayContaining(
      ids.map((palletId) => ({ palletId, shipmentId: truck!._id })),
    ),
  );
  return truck!;
};
const ready = () => screen.findByRole("button", { name: /^Siam/ });

describe("without a signal", () => {
  it("keeps the pallets of a new truck, and sends each of them once", async () => {
    const { container } = show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(hana));
    expect(
      await screen.findByText(`Kept: ${await codeOf(hana)}`),
    ).toBeVisible();
    expect(strip()).toContain("No signal. 2 scans are kept.");
    expect(screen.getAllByText("Waits")).toHaveLength(2);
    expect(screen.getByText(/^Keep this page open/)).toBeVisible();
    // Both show as on the truck, which has to wait for them.
    expect(
      screen.getByRole("button", { name: "Truck leaves with 2" }),
    ).toBeDisabled();
    expect(
      screen.getByText("The truck can leave once everything is sent"),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
    expect(await trucks()).toEqual([]);

    await signalReturns();
    const truck = await arrived(siam[0]!, hana);
    expect(new Set(sent).size).toBe(2);
    await waitFor(() =>
      expect(window.location.search).toContain(`truck=${truck._id}`),
    );
    expect(strip()).toBeUndefined();
    // Once, and beside the button that was waiting for it.
    const leaves = screen.getByRole("button", { name: /^Truck leaves with 2/ });
    expect(leaves.parentElement).toContainElement(
      await screen.findByText("All sent"),
    );
    await press(/^Truck leaves with 2/);
  });

  it("ends with one truck when the page is reloaded in between", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    await reload();
    await arrived(siam[0]!, siam[1]!);
  });

  it("keeps the truck when the first arrives and the second is reloaded", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(siam[1]!));
    // The first one opens the truck, and no more is sent.
    registerTestMutation(loadRefs.put, async (args: { requestId: string }) => {
      if (sent.length) return new Promise(() => {});
      sent.push(args.requestId);
      return world.t
        .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
        .mutation(makeFunctionReference<"mutation">("stock/loads:put"), args);
    });
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(1));
    const [truck] = await trucks();
    expect(kept()[0]!.content.shipmentId).toBe(truck!._id);
    registerTestMutation(loadRefs.put, async (args: object) => {
      const answer: unknown = await world.t
        .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
        .mutation(makeFunctionReference<"mutation">("stock/loads:put"), args);
      await refresh();
      return answer;
    });
    await reload();
    await arrived(siam[0]!, siam[1]!);
  });

  it("puts more on a truck that is being filled", async () => {
    show();
    await hanaIsOn();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await signalReturns();
    await arrived(hana, siam[0]!);
  });

  it("does not keep the same pallet twice", async () => {
    show();
    await ready();
    await signalGoes();
    // At once it is the same scan; later it is one that is known.
    gun(label(siam[0]!), 0);
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    gun(label(siam[0]!));
    expect(await screen.findByText(/is kept already$/)).toBeVisible();
    gun(await codeOf(siam[0]!));
    expect(kept()).toHaveLength(1);
    await signalReturns();
    await arrived(siam[0]!);
  });

  it("takes a pallet off that only this phone knows, and nothing else", async () => {
    show();
    await hanaIsOn();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(await codeOf(siam[0]!)) }),
    );
    await press("Take it off");
    await waitFor(() => expect(kept()).toHaveLength(0));
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(await codeOf(hana)) }),
    );
    await press("Take it off");
    expect(await screen.findByText("This needs a signal")).toBeVisible();
    await signalReturns();
    await arrived(hana);
  });

  it("says that nothing is kept when the phone has no room", async () => {
    show();
    await ready();
    await signalGoes();
    const full = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    gun(label(siam[0]!));
    expect(
      await screen.findByText(/^This phone has no room, so it is not kept/),
    ).toBeVisible();
    expect(kept()).toHaveLength(0);
    expect(strip()).not.toContain("kept");
    full.mockRestore();
  });

  it("knows the label of a spot, and one of something else", async () => {
    show();
    await ready();
    await signalGoes();
    gun(`ISAS:LOCATION:1:${world.places.A01.id}`);
    expect(
      await screen.findByText("This is the label of a spot"),
    ).toBeVisible();
    gun("ISAS:JOB:1:abc");
    expect(
      await screen.findByText("This label is not from this warehouse"),
    ).toBeVisible();
    expect(kept()).toHaveLength(0);
  });
});

describe("a signal that comes and goes", () => {
  it("frees the page when it goes while a pallet is sent", async () => {
    show();
    await ready();
    signalGoesQuietly();
    gun(label(siam[0]!));
    await act(async () => {});
    // Nobody has noticed yet: nothing is said, as today.
    expect(screen.queryByText("Waits")).toBeNull();
    await shellNotices();
    await waitFor(() => expect(kept()).toHaveLength(1));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    await signalReturns();
    await arrived(siam[0]!, siam[1]!);
    expect(new Set(sent).size).toBe(sent.length);
  });

  it("sends once although the answer of the server was lost", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    lose = 1;
    await signalReturns();
    await arrived(siam[0]!, siam[1]!);
    // The first went twice, with the same request.
    expect(sent).toHaveLength(3);
    expect(sent[1]).toBe(sent[0]);
  });

  it("goes on where it was when the signal goes while it sends", async () => {
    show();
    await ready();
    await signalGoes();
    for (const id of [...siam, hana]) gun(label(id));
    await waitFor(() => expect(kept()).toHaveLength(4));
    const { put } = loadRefs;
    let first = true;
    const send = async (args: Record<string, unknown>) => {
      await signal();
      const answer: unknown = await world.t
        .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
        .mutation(makeFunctionReference<"mutation">("stock/loads:put"), args);
      if (first) {
        first = false;
        signalGoesQuietly();
      }
      return answer;
    };
    registerTestMutation(put, send);
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(3));
    await shellNotices();
    expect(strip()).toContain("3 scans are kept");
    await signalReturns();
    await arrived(...siam, hana);
  });
});

describe("a scan that the server does not take", () => {
  it("asks the question that exists for it, and then goes on", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(hana));
    await waitFor(() => expect(kept()).toHaveLength(2));
    // Meanwhile somebody puts it on hold.
    expectWritten(
      await elsewhere(handling.hold, {
        buildingId: world.buildingId,
        palletIds: [siam[0]!],
        reason: "DAMAGED",
        on: true,
      }),
    );
    await signalReturns();
    expect(await screen.findByText("On hold")).toBeVisible();
    expect(strip()).toContain("A kept scan needs an answer.");
    expect(kept()).toHaveLength(2);
    expect(await trucks()).toEqual([]);
    // Nothing of what the server said is on the phone.
    expect(JSON.stringify({ ...window.localStorage })).not.toMatch(
      /DAMAGED|Siam|Hana|\b400\b/,
    );
    await press("Put it back");
    await arrived(hana);
  });

  it("asks again after Back and after a reload, and can be thrown away", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    // It went on another truck.
    const other = expectWritten(
      await elsewhere(loads.put, {
        buildingId: world.buildingId,
        palletIds: [siam[0]!],
      }),
    );
    await signalReturns();
    const title = `${await codeOf(siam[0]!)} did not go on`;
    expect(await screen.findByRole("heading", { name: title })).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Back" }).at(-1),
      ).toBeEnabled(),
    );
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: title })).toBeNull(),
    );
    expect(kept()).toHaveLength(1);
    await press("Answer");
    await screen.findByRole("heading", { name: title });

    cleanup();
    window.history.replaceState({}, "", "/en/storage-map/load");
    await reload();
    expect(await screen.findByRole("heading", { name: title })).toBeVisible();
    await answer("Throw away");
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect(await onTrucks()).toEqual([
      { palletId: siam[0], shipmentId: other },
    ]);
  });

  it("asks about a typed number that nobody knows", async () => {
    show();
    await ready();
    await signalGoes();
    gun("P-009999");
    gun(await codeOf(hana));
    await waitFor(() => expect(kept()).toHaveLength(2));
    await signalReturns();
    expect(
      await screen.findByRole("heading", { name: "P-009999 did not go on" }),
    ).toBeVisible();
    expect(
      screen.getByText("Nobody knows this number. Read it again."),
    ).toBeVisible();
    await answer("Throw away");
    await arrived(hana);
  });

  it("says in plain words that somebody has no rights here any more", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    registerTestMutation(loadRefs.put, async () => ({
      ok: false,
      denial: { code: "AUTHORIZATION_DENIED", reason: "NO_PERMISSION" },
    }));
    await signalReturns();
    await waitFor(() =>
      expect(screen.getByText("You may not do this any more.")).toBeVisible(),
    );
    expect(kept()).toHaveLength(1);
  });

  it("puts everything on a new truck when theirs has left", async () => {
    show();
    await hanaIsOn();
    const [truck] = await trucks();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    expectWritten(await elsewhere(loads.leave, { shipmentId: truck!._id }));
    await signalReturns();
    await act(refresh);
    await press("On a new truck");
    await waitFor(() => expect(kept()).toHaveLength(0));
    const rows = await onTrucks();
    const second = (await trucks()).find(({ _id }) => _id !== truck!._id)!;
    expect(
      rows.filter(({ shipmentId }) => shipmentId === second._id),
    ).toHaveLength(2);
    // The page goes on with that truck, and so does the next scan.
    await waitFor(() =>
      expect(window.location.search).toContain(`truck=${second._id}`),
    );
    await screen.findByRole("button", { name: "Truck leaves with 2" });
    gun(label(siam[2]!));
    await waitFor(async () => expect(await onTrucks()).toHaveLength(4));
    expect(await trucks()).toHaveLength(2);
  });

  it("scans on for the same new truck before it is open", async () => {
    show();
    await hanaIsOn();
    const [truck] = await trucks();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    expectWritten(await elsewhere(loads.leave, { shipmentId: truck!._id }));
    await signalReturns();
    await act(refresh);
    await screen.findByRole("button", { name: "On a new truck" });
    await signalGoes();
    await press("On a new truck");
    await waitFor(() => expect(window.location.search).not.toContain("truck="));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect(await trucks()).toHaveLength(2);
  });
});

describe("a truck that the first pallet opens", () => {
  /** Another tab of this phone sends, and this page has not noticed a signal. */
  const otherTabSends = async (most = Infinity) => {
    const { sendKept } = await import("./sendKept");
    const end = new AbortController();
    const as = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: ORG_A,
    });
    let count = 0;
    await act(() =>
      sendKept(
        {
          query: (ref: FunctionReference<"query">, args: object) =>
            as.query(ref, args),
          mutation: async (_ref: unknown, args: object) => {
            if (++count > most) {
              end.abort();
              return new Promise(() => {});
            }
            return as.mutation(
              makeFunctionReference<"mutation">("stock/loads:put"),
              args,
            );
          },
        } as never,
        NOK,
        end.signal,
      ),
    );
  };

  it("is known when another tab sends the first pallet", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await otherTabSends();
    expect(kept()).toHaveLength(0);
    const [truck] = await trucks();
    await waitFor(() =>
      expect(window.location.search).toContain(`truck=${truck!._id}`),
    );
    // Without a signal, and with one again.
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await signalReturns();
    await arrived(siam[0]!, siam[1]!);
    gun(label(hana));
    await waitFor(async () => expect(await onTrucks()).toHaveLength(3));
    await arrived(siam[0]!, siam[1]!, hana);
  });

  it("is known after a reload, with the first pallet sent before it", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(siam[1]!));
    await waitFor(() => expect(kept()).toHaveLength(2));
    cleanup();
    await otherTabSends(1);
    expect(kept()).toHaveLength(1);
    await reload();
    const [truck] = await trucks();
    await waitFor(() =>
      expect(window.location.search).toContain(`truck=${truck!._id}`),
    );
    await ready();
    gun(label(hana));
    await waitFor(async () => expect(await onTrucks()).toHaveLength(3));
    await arrived(siam[0]!, siam[1]!, hana);
  });

  it("takes what is scanned next when only a part of a customer went on", async () => {
    show();
    await ready();
    await signalGoes();
    await press(/^Siam/);
    await waitFor(() => expect(kept()).toHaveLength(1));
    // One of the three went on another truck meanwhile.
    const other = expectWritten(
      await elsewhere(loads.put, {
        buildingId: world.buildingId,
        palletIds: [siam[0]!],
      }),
    );
    await signalReturns();
    await waitFor(() =>
      expect(screen.getByText("1 pallet could not go on.")).toBeVisible(),
    );
    const mine = (await trucks()).find(({ _id }) => _id !== other)!;
    await waitFor(() =>
      expect(window.location.search).toContain(`truck=${mine._id}`),
    );
    await answer("Throw away");
    await waitFor(() => expect(kept()).toHaveLength(0));
    await screen.findByRole("button", { name: "Truck leaves with 2" });
    gun(label(hana));
    await waitFor(async () => expect(await onTrucks()).toHaveLength(4));
    expect(await trucks()).toHaveLength(2);
    expect(
      (await onTrucks()).filter(({ shipmentId }) => shipmentId === mine._id),
    ).toHaveLength(3);
  });
});

describe("a truck that is opened while something lies over its page", () => {
  const inAddress = () =>
    new URLSearchParams(window.location.search).get("truck");
  const camera = async () => {
    await press("Scan pallets");
    await screen.findByRole("button", { name: "Close camera" });
    await waitFor(() => expect(window.location.search).toContain("overlay"));
  };
  const see = async (id: PalletId) => {
    await act(async () => eye.read(label(id)));
    now += 1000;
  };
  const opens = async () => {
    await waitFor(async () => expect(await trucks()).toHaveLength(1));
    const [truck] = await trucks();
    await waitFor(() => expect(inAddress()).toBe(truck!._id));
    return truck!._id;
  };
  /** The next pallet goes on the same truck, and Back leaves the page. */
  const stays = async (truckId: string) => {
    await waitFor(() => expect(window.location.search).not.toContain("=1"));
    expect(inAddress()).toBe(truckId);
    await waitFor(() => expect(isGuardTraversal()).toBe(false));
    gun(label(siam[1]!));
    await waitFor(async () => expect(await onTrucks()).toHaveLength(2));
    await arrived(siam[0]!, siam[1]!);
    expect(window.history.state).toMatchObject({ appNavigationIndex: 1 });
    await nativeBack();
    expect(window.location.pathname).toBe("/en/storage-map");
  };
  beforeEach(() => {
    // The page is opened from the one before it.
    window.history.replaceState(window.history.state, "", "/en/storage-map");
    window.history.pushState({ __NA: true }, "", "/en/storage-map/load");
  });

  for (const [way, close] of [
    ["the phone's Back", nativeBack],
    ["its button", () => press("Close camera")],
    [
      "a key",
      async () =>
        void fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
    ],
  ] as const) {
    it(`stays open when the camera is closed with ${way}`, async () => {
      show();
      await ready();
      await camera();
      await see(siam[0]!);
      const truckId = await opens();
      await close();
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Close camera" }),
        ).toBeNull(),
      );
      await stays(truckId);
    });
  }

  it("stays open when its kept pallets went out behind the camera", async () => {
    show();
    await ready();
    await signalGoes();
    await camera();
    await see(siam[0]!);
    await waitFor(() => expect(kept()).toHaveLength(1));
    await signalReturns();
    const truckId = await opens();
    await nativeBack();
    await stays(truckId);
  });

  const opensBehindQuestion = async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await press(new RegExp(await codeOf(siam[0]!)));
    await screen.findByRole("button", { name: "Take it off" });
    await waitFor(() => expect(window.location.search).toContain("asked=1"));
    await signalReturns();
    const truckId = await opens();
    expect(window.location.search).toContain("asked=1");
    return truckId;
  };

  it("stays open when they went out behind a question", async () => {
    const truckId = await opensBehindQuestion();
    await nativeBack();
    await stays(truckId);
  });

  it("is there again when Back returns from the other trucks", async () => {
    const truckId = await opensBehindQuestion();
    await press("Other trucks");
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(await screen.findByText("Being loaded")).toBeVisible();
    await nativeBack();
    await stays(truckId);
  });
});

describe("a question that something else comes in front of", () => {
  const hold = async (id: PalletId) =>
    expectWritten(
      await elsewhere(handling.hold, {
        buildingId: world.buildingId,
        palletIds: [id],
        reason: "DAMAGED",
        on: true,
      }),
    );

  it("lets a pallet on hold come off the truck, and is asked again", async () => {
    show();
    await hanaIsOn();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    // It went on another truck meanwhile, so it is asked about.
    expectWritten(
      await elsewhere(loads.put, {
        buildingId: world.buildingId,
        palletIds: [siam[0]!],
      }),
    );
    await signalReturns();
    const title = `${await codeOf(siam[0]!)} did not go on`;
    await screen.findByRole("heading", { name: title });

    await hold(hana);
    await act(refresh);
    expect(await screen.findByText("On hold")).toBeVisible();
    await waitFor(() => expect(window.location.search).not.toContain("asked"));
    await press("Put it back");
    const rows = async () =>
      (await world.rows(
        "stockShipmentPallets",
      )) as Doc<"stockShipmentPallets">[];
    await waitFor(async () =>
      expect(
        (await rows()).find(({ palletId }) => palletId === hana),
      ).toMatchObject({ active: false }),
    );
    // Once the stop is over it needs its answer as before.
    expect(await screen.findByRole("heading", { name: title })).toBeVisible();
    await answer("Throw away");
    await waitFor(() => expect(kept()).toHaveLength(0));
  });

  it("is gone from the address when the truck has left", async () => {
    show();
    await hanaIsOn();
    await press(new RegExp(await codeOf(hana)));
    await screen.findByRole("button", { name: "Take it off" });
    await waitFor(() => expect(window.location.search).toContain("asked=1"));
    const [truck] = await trucks();
    expectWritten(await elsewhere(loads.leave, { shipmentId: truck!._id }));
    await act(refresh);
    await press("Next truck");
    await waitFor(() =>
      expect(window.location.search).not.toMatch(/asked|truck/),
    );
    await ready();
    gun(label(siam[0]!));
    await waitFor(async () => expect(await trucks()).toHaveLength(2));
  });
});

it("says that a pallet is being sent, and not that it needs a signal", async () => {
  show();
  await ready();
  await signalGoes();
  gun(label(siam[0]!));
  await waitFor(() => expect(kept()).toHaveLength(1));
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  registerTestMutation(loadRefs.put, async (args: object) => {
    await held;
    const answer: unknown = await world.t
      .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
      .mutation(makeFunctionReference<"mutation">("stock/loads:put"), args);
    await refresh();
    return answer;
  });
  await signalReturns();
  await waitFor(() => expect(kept()[0]!.tried).toBe(true));
  fireEvent.click(
    screen.getByRole("button", { name: new RegExp(await codeOf(siam[0]!)) }),
  );
  await press("Take it off");
  expect(
    await screen.findByText("It is being sent. Take it off in a moment."),
  ).toBeVisible();
  expect(screen.queryByText("This needs a signal")).toBeNull();
  await act(async () => go());
  await arrived(siam[0]!);
});

describe("a truck that the office planned", () => {
  /** The jobs of these pallets, the first stop first. */
  async function planned(...stops: readonly PalletId[]) {
    expectWritten(
      await elsewhere(settings.save, {
        set: { flow: { plan: "skip", order: "skip" } },
      }),
    );
    const lines = (await world.rows(
      "stockPalletLines",
    )) as Doc<"stockPalletLines">[];
    const chosen = await Promise.all(
      stops.map(async (id) => {
        const { jobId } = lines.find(({ palletId }) => palletId === id)!;
        const { customerId } = (await world.get(jobId))!;
        return { customerId, jobs: [{ jobId }] };
      }),
    );
    return expectWritten(
      await elsewhere(plans.save, {
        buildingId: world.buildingId,
        set: { stops: chosen },
      }),
    );
  }
  const openTruck = async (truckId: string) => {
    window.history.replaceState(
      { appNavigationIndex: 0, __NA: true },
      "",
      `/en/storage-map/load?truck=${truckId}`,
    );
    show();
    await screen.findByRole("heading", { level: 1, name: "Load truck 1" });
  };

  it("stops a kept pallet of another truck in red, and drops it", async () => {
    await openTruck(await planned(hana));
    await signalGoes();
    gun(label(siam[0]!));
    gun(label(hana));
    await waitFor(() => expect(kept()).toHaveLength(2));
    await signalReturns();
    expect(await screen.findByText("Not this truck")).toBeVisible();
    expect(kept()).toHaveLength(2);
    await answer("Put it back");
    await arrived(hana);
  });

  it("loads a kept one that was too early once somebody says so", async () => {
    await openTruck(await planned(siam[0]!, hana));
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await signalReturns();
    expect(await screen.findByText("Too early")).toBeVisible();
    expect(await onTrucks()).toEqual([]);
    await answer("Load it anyway");
    await arrived(siam[0]!);
  });

  it("asks about a kept one that is planned for another truck", async () => {
    await planned(siam[0]!);
    show();
    await screen.findByRole("button", { name: /^Hana/ });
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    await signalReturns();
    expect(
      await screen.findByRole("heading", { name: "Planned for truck 1" }),
    ).toBeVisible();
    expect(await onTrucks()).toEqual([]);
    await answer("Take it along");
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect(await onTrucks()).toHaveLength(1);
  });
});

describe("whose scans, and how old", () => {
  it("shows another person only that somebody's scans wait", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    // The session ended by itself, and somebody else signs in.
    cleanup();
    await someoneSignsIn(DAO);
    await reload();
    await ready();
    expect(
      await screen.findByText("Somebody else’s scans wait on this phone"),
    ).toBeVisible();
    expect(strip()).toBeUndefined();
    expect(screen.queryByText("Waits")).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(sent).toEqual([]);
    expect(kept()).toHaveLength(1);

    await someoneSignsIn(NOK);
    await arrived(siam[0]!);
  });

  it("does not send a scan older than a day by itself", async () => {
    show();
    await ready();
    await signalGoes();
    gun(label(siam[0]!));
    await waitFor(() => expect(kept()).toHaveLength(1));
    act(() => {
      changeScan(NOK, kept()[0]!, { at: Date.now() - DAY_MS - 1000 });
    });
    await reload();
    expect(await screen.findByText("Older than a day")).toBeVisible();
    expect(strip()).toContain("A kept scan is older than a day.");
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(sent).toEqual([]);
    await press("Send now");
    await arrived(siam[0]!);
  });

  it("asks for a part again after a reload, as the number is not kept", async () => {
    show();
    await hanaIsOn();
    await signalGoes();
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(await codeOf(hana)) }),
    );
    await press("Only some of it goes");
    const pieces = await screen.findByLabelText("Pieces for this truck");
    fireEvent.change(pieces, { target: { value: "123" } });
    await press(/^Load 123/);
    await waitFor(() => expect(kept()).toHaveLength(1));
    expect(JSON.stringify({ ...window.localStorage })).not.toMatch(/\b123\b/);
    await reload();
    // It is said once, where the question is.
    await waitFor(() =>
      expect(
        screen.getByText("The number of pieces was not kept. Do it again."),
      ).toBeVisible(),
    );
  });
});
