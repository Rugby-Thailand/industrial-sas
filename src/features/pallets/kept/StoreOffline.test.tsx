/** Storing pallets without a signal, on the real functions of the server. */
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

vi.mock("@/features/finishedGoods/BarcodeCameraBox", () => ({
  BarcodeCameraBox: () => null,
}));

import { trackAppHistory } from "@/lib/browser/appHistory";
import { addScan, changeScan, listScans } from "@/lib/browser/scanOutbox";
import { historyRefs, moveRefs, palletRefs } from "@/lib/convex/stockApi";
import { isGuardTraversal } from "@/lib/navigationGuard";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import {
  forget,
  newPhone,
  NOK,
  shellNotices,
  showOnPhone,
  signalGoes,
  signalGoesQuietly,
  signalReturns,
} from "@tests/fixtures/floor-phone";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { nativeBack } from "@tests/fixtures/native-back";
import { insertPackJob, usualPallet } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import * as handling from "../../../../convex/stock/handling";
import * as packing from "../../../../convex/stock/packing";
import * as settings from "../../../../convex/stock/settings";
import { StoreScreen } from "..";
import { scannerKeys } from "@tests/fixtures/scanner";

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

const identity = { subject: "user_fixture_a", org_id: ORG_A };
let world: Awaited<ReturnType<typeof createStockWorld>>;
let pallets: PalletId[];
let stopHistory = () => {};
let requests = 0;
let sent: string[];
let now = 1000;

const elsewhere = (fn: unknown, args: object) =>
  call(world, fn as Parameters<typeof call>[1], {
    warehouseId: world.warehouseId,
    requestId: `elsewhere-${++requests}`,
    ...args,
  });
const rule = async (flow: object) =>
  expectWritten(await elsewhere(settings.save, { set: { flow } }));

beforeEach(async () => {
  window.localStorage.clear();
  newPhone();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.movePallets", "stock.handleGoods"]);
  sent = [];
  await usualPallet(world, world.products.film);
  const jobId = await insertPackJob(world, "FO-1", {
    productId: world.products.film,
    ordered: 10_000,
    perPallet: 400,
  });
  pallets = [];
  for (let i = 0; i < 4; i++)
    pallets.push(
      ...(
        expectAllowed(
          await elsewhere(packing.full, {
            buildingId: world.buildingId,
            jobId,
            pieces: 400,
          }),
        ) as { palletIds: PalletId[] }
      ).palletIds,
    );
  signIn(world, identity);
  for (const [ref, name] of [
    [palletRefs.putAway, "handling:putAway"],
    [palletRefs.confirm, "handling:confirm"],
    [historyRefs.undo, "history:undo"],
    [moveRefs.moveNow, "moves:moveNow"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      await signal();
      sent.push(String(args.requestId));
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  now = 1000;
  const real = performance.now.bind(performance);
  const start = real();
  vi.spyOn(performance, "now").mockImplementation(() => real() - start + now);
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/en/storage-map/store",
  );
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const show = () => showOnPhone(<StoreScreen />);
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
const scan = async (code: string, apart = 1000) => {
  await act(async () => {
    scannerKeys(code);
  });
  now += apart;
};
const type = (field: string, value: string) => {
  fireEvent.change(screen.getByLabelText(field), { target: { value } });
  fireEvent.keyDown(screen.getByLabelText(field), { key: "Enter" });
  now += 1000;
};
const palletLabel = (id: PalletId) => `ISAS:PALLET:1:${id}`;
const spotLabel = (code: "A01" | "A02" | "SH1") =>
  `ISAS:LOCATION:1:${world.places[code].id}`;
const kept = () => listScans(NOK);
const strip = () => screen.queryByTestId("connection-notice")?.textContent;
const query = (name: string) =>
  new URLSearchParams(window.location.search).get(name);
/** Where each pallet stands, one entry for each time it was put somewhere. */
const placed = async () => {
  const codes = new Map<string, string>();
  for (const { _id, code } of (await world.rows(
    "locations",
  )) as Doc<"locations">[])
    codes.set(_id, code);
  const rows = (await world.rows(
    "finishedGoodsPlacements",
  )) as Doc<"finishedGoodsPlacements">[];
  return Object.fromEntries(
    await Promise.all(
      pallets.map(async (id) => {
        const { code } = (await world.get(id))!;
        return [
          code,
          rows
            .filter((row) => (row as { palletId?: string }).palletId === id)
            .map((row) =>
              codes.get((row as { locationId: string }).locationId)!,
            ),
        ] as const;
      }),
    ),
  );
};
const start = () => screen.findByText("4 wait");

it("stores two pallets without a signal, each of them once", async () => {
  const { container } = show();
  await start();
  await press("Next: P-000001");
  await press("It stands here");
  await screen.findByText("Stored");
  // The page takes its mark of an unfinished write out of the history.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  const spot = (await placed())["P-000001"]![0]!;
  // Now it goes, and nothing of the other two is on the phone.
  await signalGoes();
  await scan(palletLabel(pallets[1]!));
  expect(
    await screen.findByText(/^No signal. Scan the label of the spot/),
  ).toBeVisible();
  await scan(spotLabel("A01"));
  expect(await screen.findByText("Waits")).toBeVisible();
  expect(strip()).toContain("No signal. 1 scan is kept.");
  await scan(palletLabel(pallets[2]!));
  expect(
    await screen.findByText(/^No signal. Scan the label of the spot/),
  ).toBeVisible();
  // Read twice at once is once, and once more later is the same again.
  await scan(spotLabel("A01"), 0);
  await scan(spotLabel("A01"));
  await scan(spotLabel("A01"));
  expect(strip()).toContain("No signal. 2 scans are kept.");
  expect(screen.getByText(/^Keep this page open/)).toBeVisible();
  expect((await axe(container)).violations).toEqual([]);

  await signalReturns();
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect(await placed()).toEqual({
    "P-000001": [spot],
    "P-000002": ["A01"],
    "P-000003": ["A01"],
    "P-000004": [],
  });
  expect(new Set(sent).size).toBe(sent.length);
  // Late as it was, it can be undone.
  expect(await screen.findByText("Stored")).toBeVisible();
  await press("Undo");
  await waitFor(async () =>
    expect((await world.get(pallets[2]!))!.status).not.toBe("STORED"),
  );
});

it("sends them after the page was closed and opened again", async () => {
  show();
  await start();
  await signalGoes();
  await scan(palletLabel(pallets[0]!));
  await scan(spotLabel("A01"));
  await scan(palletLabel(pallets[1]!));
  await scan(spotLabel("A02"));
  await waitFor(() => expect(kept()).toHaveLength(2));
  await reload();
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect(await placed()).toMatchObject({
    "P-000001": ["A01"],
    "P-000002": ["A02"],
  });
});

/** A server that takes its time to look up what starts like this. */
const slowly = (until: Promise<void>, what: string, onAsked = () => {}) =>
  ({
    ...world,
    t: {
      withIdentity: (who: never) => {
        const as = world.t.withIdentity(who);
        return {
          query: async (
            ref: FunctionReference<"query">,
            args: { readonly code?: string },
          ) => {
            if (args.code?.startsWith(what)) {
              onAsked();
              await until;
            }
            return as.query(ref, args);
          },
        };
      },
    },
  }) as never;
/** The page of the first pallet, with the spot that it shows. */
const open = async () => {
  show();
  await start();
  await press("Next: P-000001");
  await screen.findByRole("button", { name: "It stands here" });
  await waitFor(() => expect(query("spot")).not.toBeNull());
  return (await world.get(query("spot") as Id<"locations">))!.code as
    "A01" | "A02";
};
const not = (spot: string) => (spot === "A01" ? "A02" : "A01");

describe("a pallet that is on the screen", () => {
  it("is stored in its spot with the button", async () => {
    const spot = await open();
    await signalGoes();
    await press("It stands here");
    expect(await screen.findByText("Waits")).toBeVisible();
    expect(screen.getByText(spot, { selector: "p" })).toBeVisible();
    // The next one that waits is known by its number.
    expect(screen.queryByRole("button", { name: "Next: P-000001" })).toBeNull();
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect((await placed())["P-000001"]).toEqual([spot]);
    expect(await screen.findByText("Stored")).toBeVisible();
  });

  it("frees the page when the signal goes while it is sent", async () => {
    const spot = await open();
    signalGoesQuietly();
    await press("It stands here");
    expect(screen.queryByText("Waits")).toBeNull();
    await shellNotices();
    expect(await screen.findByText("Waits")).toBeVisible();
    await scan(palletLabel(pallets[1]!));
    expect(await screen.findByText(/^No signal. Scan the label/)).toBeVisible();
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect((await placed())["P-000001"]).toEqual([spot]);
    expect(sent).toHaveLength(1);
  });

  it("takes a scan while the page still clears up after the last one", async () => {
    await open();
    signalGoesQuietly();
    await press("It stands here");
    const next = palletLabel(pallets[1]!);
    // The scanner is as fast as the page: it reads while the mark of the
    // write goes out of the history, which would take the new address along.
    const back = window.history.back.bind(window.history);
    const scanned = vi.fn();
    vi.spyOn(window.history, "back").mockImplementation(() => {
      back();
      if (scanned.mock.calls.length) return;
      scanned(isGuardTraversal());
      queueMicrotask(() => scannerKeys(next));
    });
    await shellNotices();
    expect(await screen.findByText(/^No signal. Scan the label/)).toBeVisible();
    expect(scanned).toHaveBeenCalledExactlyOnceWith(true);
    expect(query("pallet")).toBe(pallets[1]);
  });

  it("asks about another label, as with a signal", async () => {
    const spot = await open();
    const other = spot === "A01" ? "A02" : "A01";
    await signalGoes();
    await scan(spotLabel(other));
    expect(await screen.findByText("Another label")).toBeVisible();
    await press(/^It stands in/);
    await waitFor(() => expect(kept()).toHaveLength(1));
    // The next one can be scanned right away.
    await waitFor(() => expect(query("label")).toBeNull());
    await scan(palletLabel(pallets[1]!));
    await waitFor(() => expect(query("pallet")).toBe(pallets[1]));
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect((await placed())["P-000001"]).toEqual([other]);
    await nativeBack();
    expect(await screen.findByText("3 wait")).toBeVisible();
  });

  it("is stored where its last scan says, also while that is sent", async () => {
    // Looking up the first spot takes its time.
    let look = () => {};
    const slow = new Promise<void>((resolve) => (look = resolve));
    const looked = vi.fn();
    signIn(slowly(slow, "a01", looked), identity);
    show();
    await start();
    await signalGoes();
    // Only the numbers are known, so they are looked up before it goes.
    type("Pallet number", "2");
    await waitFor(() => expect(query("code")).toBe("P-000002"));
    type("Floor label or spot", "a01");
    await screen.findByText("Waits");
    await signalReturns();
    await waitFor(() => expect(looked).toHaveBeenCalled());
    type("Floor label or spot", "a02");
    await waitFor(() => expect(kept()[0]).toMatchObject({ spot: "A02" }));
    expect(sent).toEqual([]);
    await act(async () => look());
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect((await placed())["P-000002"]).toEqual(["A02"]);
    expect(sent).toHaveLength(1);
  });

  it("says once that there is no such spot", async () => {
    show();
    await start();
    await signalGoes();
    await scan(palletLabel(pallets[0]!));
    type("Floor label or spot", "x99");
    await waitFor(() => expect(kept()).toHaveLength(1));
    const says = async () => {
      await waitFor(() =>
        expect(
          screen.getByText("There is no such spot. Read its label again."),
        ).toBeVisible(),
      );
      expect(screen.queryByText(/^Nobody knows this number/)).toBeNull();
    };
    await signalReturns();
    // On its own page, and on the first one.
    await says();
    await nativeBack();
    await screen.findByText("4 wait");
    await says();
    expect(screen.getByRole("button", { name: "Throw away" })).toBeVisible();
  });

  it("corrects the spot of one that still waits", async () => {
    const spot = await open();
    const other = spot === "A01" ? "A02" : "A01";
    await signalGoes();
    await press("It stands here");
    await screen.findByText("Waits");
    await scan(spotLabel(other));
    expect(kept()).toHaveLength(1);
    await signalReturns();
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect((await placed())["P-000001"]).toEqual([other]);
  });
});

describe("while the camera is open", () => {
  const camera = async (name: string) => {
    await press(name);
    await screen.findByRole("button", { name: "Close camera" });
    await waitFor(() => expect(window.location.search).toContain("overlay"));
  };
  const isClosed = async () => {
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Close camera" })).toBeNull(),
    );
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );
  };

  for (const [way, close] of [
    ["the phone's Back", nativeBack],
    ["its button", () => press("Close camera")],
  ] as const)
    it(`a new spot stays when it is closed with ${way}`, async () => {
      const spot = await open();
      const before = query("spot");
      await camera("Scan");
      // Somebody else fills it, so another spot is shown.
      expectWritten(
        await elsewhere(handling.putAway, {
          buildingId: world.buildingId,
          palletIds: [pallets[2]!, pallets[3]!],
          locationId: world.places[spot].id,
          how: "PLACE",
        }),
      );
      await act(refresh);
      await waitFor(() => expect(query("spot")).not.toBe(before));
      const after = query("spot");
      expect(after).not.toBeNull();
      await close();
      await isClosed();
      expect(query("spot")).toBe(after);
      expect(query("pallet")).toBe(pallets[0]);
      // Back leads where it did.
      await nativeBack();
      expect(await screen.findByText("2 wait")).toBeVisible();
      expect(query("pallet")).toBeNull();
    });

  it("a pallet that was looked up opens, and Back returns to the list", async () => {
    let look = () => {};
    const slow = new Promise<void>((resolve) => (look = resolve));
    signIn(slowly(slow, "ISAS:PALLET:"), identity);
    show();
    await start();
    await scan(palletLabel(pallets[0]!));
    await camera("Scan with the camera");
    await act(async () => look());
    await waitFor(() => expect(query("pallet")).toBe(pallets[0]));
    await isClosed();
    await screen.findByRole("button", { name: "It stands here" });
    await nativeBack();
    expect(await screen.findByText("4 wait")).toBeVisible();
    await isClosed();
    expect(window.location.search).toBe("");
  });
});

describe("another spot for a pallet that waits, with the signal back", () => {
  /** The first pallet that is sent takes its time. */
  let arrives: () => void;
  let reached: number;
  beforeEach(() => {
    reached = 0;
    const until = new Promise<void>((resolve) => (arrives = resolve));
    registerTestMutation(
      palletRefs.putAway,
      async (args: Record<string, unknown>) => {
        if (++reached === 1) await until;
        const answer: unknown = await world.t
          .withIdentity(identity)
          .mutation(
            makeFunctionReference<"mutation">("stock/handling:putAway"),
            args,
          );
        await refresh();
        return answer;
      },
    );
  });
  const sends = () => waitFor(() => expect(reached).toBe(1));
  const allSent = async () => {
    await act(async () => arrives());
    await waitFor(() => expect(kept()).toHaveLength(0));
  };
  /** What another tab of this phone keeps for a pallet. */
  const keeps = (at: 0 | 2, spot: "A01" | "A02" | "SH1") =>
    act(async () => {
      addScan(NOK, {
        warehouseId: world.warehouseId,
        kind: "putAway",
        requestId: `another-tab-${at}`,
        pallet: `P-00000${at + 1}`,
        spot,
        content: {
          buildingId: world.buildingId,
          palletIds: [pallets[at]!],
          locationId: world.places[spot].id,
          how: "PLACE",
        },
        kept: true,
        tried: false,
      });
    });
  const nextWorks = async () => {
    await scan(palletLabel(pallets[1]!));
    await waitFor(() => expect(query("pallet")).toBe(pallets[1]));
    for (const step of ["label", "count", "taken"])
      expect(query(step)).toBeNull();
  };

  it("is taken as long as the pallet is not on its way", async () => {
    const spot = await open();
    await signalGoes();
    // Another pallet goes first.
    await keeps(2, "SH1");
    await press("It stands here");
    await screen.findAllByText("Waits");
    await signalReturns();
    await sends();
    const mine = () => kept().find(({ pallet }) => pallet === "P-000001");
    expect(mine()).toMatchObject({ tried: false, spot });

    await scan(spotLabel(not(spot)));
    await waitFor(() => expect(mine()).toMatchObject({ spot: not(spot) }));
    expect(screen.getAllByText(not(spot), { selector: "p" })[0]).toBeVisible();
    await allSent();
    expect(await placed()).toMatchObject({
      "P-000001": [not(spot)],
      "P-000003": ["SH1"],
    });
    await nextWorks();
  });

  it("has to be scanned again when the pallet is on its way", async () => {
    const spot = await open();
    await signalGoes();
    await press("It stands here");
    await screen.findByText("Waits");
    await signalReturns();
    await sends();
    // The spot that it goes to is no news.
    await scan(spotLabel(spot));
    await scan(spotLabel(not(spot)));
    expect(
      await screen.findByText(
        `P-000001 is on its way to ${spot}. Once it is sent, scan the new spot again.`,
      ),
    ).toBeVisible();
    expect(kept()).toMatchObject([{ spot }]);

    await allSent();
    expect(
      await screen.findByText(
        `P-000001 is in ${spot} now. Scan the new spot again.`,
      ),
    ).toBeVisible();
    await scan(spotLabel(not(spot)));
    await waitFor(async () =>
      expect((await placed())["P-000001"]!.at(-1)).toBe(not(spot)),
    );
    await waitFor(() => expect(screen.queryByText(/Scan the new/)).toBeNull());
    expect(await screen.findByText(not(spot), { selector: "p" })).toBeVisible();
    await nextWorks();
  });

  /** The new spot is scanned, and the answer to that takes its time. */
  const isMoving = async (answer?: () => unknown) => {
    let moves = () => {};
    let asked = 0;
    const until = new Promise<void>((resolve) => (moves = resolve));
    registerTestMutation(
      moveRefs.moveNow,
      async (args: Record<string, unknown>) => {
        const first = ++asked === 1;
        if (first) await until;
        if (first && answer) return answer();
        const done: unknown = await world.t
          .withIdentity(identity)
          .mutation(
            makeFunctionReference<"mutation">("stock/moves:moveNow"),
            args,
          );
        await refresh();
        return done;
      },
    );
    const spot = await open();
    await signalGoes();
    await press("It stands here");
    await screen.findByText("Waits");
    await signalReturns();
    await sends();
    await scan(spotLabel(not(spot)));
    await allSent();
    await screen.findByText(/Scan the new spot again/);
    await scan(spotLabel(not(spot)));
    await waitFor(() => expect(asked).toBe(1));
    await waitFor(() => expect(screen.queryByText(/Scan the new/)).toBeNull());
    return { spot, moves: () => act(async () => moves()) };
  };
  const isAt = (spot: string) =>
    waitFor(async () =>
      expect((await placed())["P-000001"]!.at(-1)).toBe(spot),
    );

  it("frees the scanner when the signal goes while the new spot is sent", async () => {
    const { spot, moves } = await isMoving();
    await signalGoes();
    expect(
      await screen.findByText(
        `P-000001 moves to ${not(spot)} when the signal is back. Keep this page open.`,
      ),
    ).toBeVisible();
    // Another spot cannot be kept for it, and that is said.
    await scan(spotLabel("SH1"));
    expect(await screen.findByText("This needs a signal")).toBeVisible();
    await nextWorks();
    await signalReturns();
    await moves();
    await isAt(not(spot));
    expect(query("pallet")).toBe(pallets[1]);
  });

  it("asks nothing of a pallet that was moved while the next one was open", async () => {
    const { spot, moves } = await isMoving();
    // Read twice: it goes there already.
    await scan(spotLabel(not(spot)));
    expect(screen.queryByText(/That did not work/)).toBeNull();
    await scan(spotLabel("SH1"));
    expect(
      await screen.findByText("That did not work. Scan it again."),
    ).toBeVisible();
    await nextWorks();
    await moves();
    await isAt(not(spot));
    await scan(palletLabel(pallets[0]!));
    await waitFor(() => expect(query("pallet")).toBe(pallets[0]));
    expect(await screen.findByText(not(spot), { selector: "p" })).toBeVisible();
    // A label that is read now is not meant for it.
    await scan(spotLabel("SH1"));
    await nextWorks();
    expect(screen.queryByText(/Scan the new|did not move/)).toBeNull();
    await isAt(not(spot));
  });

  it("tells on the next pallet that the one before was not moved", async () => {
    const { spot, moves } = await isMoving(() => {
      throw new Error("Server Error");
    });
    await nextWorks();
    await moves();
    expect(
      await screen.findByText(`P-000001 did not move to ${not(spot)}`),
    ).toBeVisible();
    await press("Answer");
    await waitFor(() => expect(query("pallet")).toBe(pallets[0]));
    // Its own page says it, and takes the spot again.
    await waitFor(() => expect(screen.queryByText(/did not move/)).toBeNull());
    await scan(spotLabel(not(spot)));
    await isAt(not(spot));
    await nextWorks();
    expect(screen.queryByText(/did not move|Scan the new/)).toBeNull();
  });

  it("frees the scanner also for somebody who does not scan it again", async () => {
    const spot = await open();
    await signalGoes();
    await press("It stands here");
    await screen.findByText("Waits");
    await signalReturns();
    await sends();
    await scan(spotLabel(not(spot)));
    await screen.findByText(/is on its way to/);
    await nextWorks();
    // What was said about the first one is not said about this one.
    expect(screen.queryByText(/on its way|Scan the new spot/)).toBeNull();
    await allSent();
    expect((await placed())["P-000001"]).toEqual([spot]);
  });

  it("counts from where the pallet is once its label is looked up", async () => {
    // The label of the new spot is looked up until the pallet has arrived.
    let look = () => {};
    const slow = new Promise<void>((resolve) => (look = resolve));
    signIn(slowly(slow, "ISAS:LOCATION:"), identity);
    const spot = await open();
    await signalGoes();
    await press("It stands here");
    await screen.findByText("Waits");
    await signalReturns();
    await sends();
    await scan(spotLabel(not(spot)));
    await allSent();
    await screen.findByText("Stored");
    await act(async () => look());
    await waitFor(async () =>
      expect((await placed())["P-000001"]!.at(-1)).toBe(not(spot)),
    );
    await nextWorks();
  });

  it("is told apart from the first spot when the signal goes in between", async () => {
    const spot = await open();
    signalGoesQuietly();
    // Its label is looked up, and the button is faster than the answer.
    await scan(spotLabel(not(spot)));
    await press("It stands here");
    await shellNotices();
    expect(
      await screen.findByText(new RegExp(`is on its way to ${spot}`)),
    ).toBeVisible();
    expect(kept()).toMatchObject([{ spot, tried: true }]);
    await nextWorks();
  });

  it("is not asked about any more once another tab kept the pallet", async () => {
    const spot = await open();
    await signalGoes();
    await scan(spotLabel(not(spot)));
    await screen.findByText("Another label");
    expect(query("label")).toBe("1");
    await keeps(0, spot);
    expect(await screen.findByText("Waits")).toBeVisible();
    await waitFor(() => expect(query("label")).toBeNull());
    await nextWorks();
    await nativeBack();
    expect(query("pallet")).toBeNull();
  });
});

it("looks typed numbers up when the signal is back", async () => {
  show();
  await start();
  await signalGoes();
  // Typed by hand: the pallet, and then the name of the spot.
  type("Pallet number", "2");
  await waitFor(() => expect(query("code")).toBe("P-000002"));
  type("Floor label or spot", "a02");
  expect(await screen.findByText("Waits")).toBeVisible();
  await signalReturns();
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect((await placed())["P-000002"]).toEqual(["A02"]);
  expect(await screen.findByText("Stored")).toBeVisible();
  expect(query("pallet")).toBe(pallets[1]);
});

it("asks about a spot that is taken, and stores it in another one", async () => {
  show();
  await start();
  await signalGoes();
  await scan(palletLabel(pallets[0]!));
  await scan(spotLabel("A02"));
  await scan(palletLabel(pallets[1]!));
  await scan(spotLabel("A01"));
  await waitFor(() => expect(kept()).toHaveLength(2));
  // Somebody else fills the first of these spots meanwhile.
  expectWritten(
    await elsewhere(handling.putAway, {
      buildingId: world.buildingId,
      locationId: world.places.A02.id,
      palletIds: [pallets[2]!, pallets[3]!],
      how: "PLACE",
    }),
  );
  await signalReturns();
  expect((await screen.findAllByText("Needs an answer"))[0]).toBeVisible();
  expect(screen.getAllByText("A02 has no free position.")[0]).toBeVisible();
  // What is behind it stays kept.
  expect(kept()).toHaveLength(2);
  expect((await placed())["P-000002"]).toEqual([]);
  await press("Answer");
  await waitFor(() => expect(query("pallet")).toBe(pallets[0]));
  // Its own page offers the next spot, and one tap stores it there.
  await waitFor(() => {
    expect(query("spot")).not.toBeNull();
    expect(query("spot")).not.toBe(world.places.A02.id);
  });
  const { code } = (await world.get(query("spot") as Id<"locations">))!;
  await press("It stands here");
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect(await placed()).toMatchObject({
    "P-000001": [code],
    "P-000002": ["A01"],
  });
});

it("asks for the count that is a must, on the page of the pallet", async () => {
  await rule({ count: "must" });
  show();
  await start();
  await signalGoes();
  await scan(palletLabel(pallets[0]!));
  await scan(spotLabel("A01"));
  await signalReturns();
  expect(await screen.findByText("How many are on P-000001?")).toBeVisible();
  await press("Save 400");
  await press("It stands here");
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect((await placed())["P-000001"]).toHaveLength(1);
});

it("asks for a count again after a reload, also when the spot was corrected", async () => {
  show();
  await start();
  await press("Next: P-000001");
  await press("Change the number of pieces");
  await press("Save 400");
  await screen.findByRole("button", { name: "It stands here" });
  await signalGoes();
  await press("It stands here");
  await waitFor(() => expect(kept()).toMatchObject([{ number: true }]));

  // The page is closed and opened again, still without a signal.
  cleanup();
  forget();
  show();
  await scan(palletLabel(pallets[0]!));
  const spot = kept()[0]!.spot === "A01" ? "A02" : "A01";
  await scan(spotLabel(spot));
  // Its name, or only its label where this phone does not know the name.
  await waitFor(() =>
    expect([spot, spotLabel(spot)]).toContain(kept()[0]!.spot),
  );
  expect(kept()).toMatchObject([{ number: true }]);
  await signalReturns();
  expect(
    (
      await screen.findAllByText(
        "The number of pieces was not kept. Do it again.",
      )
    )[0],
  ).toBeVisible();
  expect((await placed())["P-000001"]).toEqual([]);
});

it("does not lose a count with the spot that was refused", async () => {
  show();
  await start();
  await press("Next: P-000001");
  await press("Change the number of pieces");
  await press("Save 400");
  await screen.findByRole("button", { name: "It stands here" });
  await signalGoes();
  await press("It stands here");
  await waitFor(() => expect(kept()).toMatchObject([{ number: true }]));
  const [mine] = kept();
  await act(
    async () =>
      void changeScan(NOK, mine!, { stopped: "PLACE_FULL", tried: true }),
  );
  cleanup();
  forget();
  show();
  await scan(palletLabel(pallets[0]!));
  await scan(spotLabel(mine!.spot === "A01" ? "A02" : "A01"));
  await waitFor(() => expect(kept()[0]!.stopped).toBeUndefined());
  expect(kept()).toMatchObject([{ number: true }]);
});

it("takes it as done when somebody stored it in the same spot", async () => {
  show();
  await start();
  await signalGoes();
  await scan(palletLabel(pallets[0]!));
  await scan(spotLabel("A01"));
  expectWritten(
    await elsewhere(handling.putAway, {
      buildingId: world.buildingId,
      locationId: world.places.A01.id,
      palletIds: [pallets[0]!],
      how: "PLACE",
    }),
  );
  await signalReturns();
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect((await placed())["P-000001"]).toEqual(["A01"]);
});

it("waits for the signal where the height on the pole is a must", async () => {
  await rule({ height: "must" });
  show();
  await start();
  await press("Next: P-000001");
  await screen.findByText("How high is it on the pole?");
  await signalGoes();
  expect(await screen.findByText("This needs a signal")).toBeVisible();
  expect(screen.getByRole("button", { name: /^Low/ })).toBeDisabled();
  await scan(spotLabel("A01"));
  expect(kept()).toEqual([]);
  await signalReturns();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /^Low/ })).toBeEnabled(),
  );
});

it("leaves the pole when the signal goes, and Back still leaves the pallet", async () => {
  await rule({ height: "skip" });
  show();
  await start();
  await press("Next: P-000001");
  await press(/^Height on the pole: /);
  await screen.findByText("How high is it on the pole?");
  expect(query("pole")).not.toBeNull();
  await signalGoes();
  await screen.findByRole("button", { name: "It stands here" });
  await waitFor(() => expect(query("pole")).toBeNull());
  await nativeBack();
  await waitFor(() => expect(query("pallet")).toBeNull());
});
