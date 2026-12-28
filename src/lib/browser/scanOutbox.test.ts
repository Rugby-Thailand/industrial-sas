import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearActorDrafts } from "./actorDrafts";
import {
  addScan,
  changeScan,
  clearScansOf,
  countScansOf,
  forgetOldTrucks,
  isNewTruck,
  isOldScan,
  keptScans,
  listScans,
  newTruck,
  othersWait,
  removeScan,
  scansWait,
  sendAll,
  stillWaits,
  subscribeScans,
  truckOf,
  writeTruck,
  type KeptScan,
  type NewScan,
  type ScanOwner,
} from "./scanOutbox";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const DAO: ScanOwner = { organizationId: "org-a", userId: "user-dao" };
const DAY_MS = 24 * 60 * 60 * 1000;
const scan = (pallet: string, more: Partial<NewScan> = {}): NewScan => ({
  warehouseId: "warehouse-1",
  kind: "put",
  requestId: `request-${pallet}`,
  content: { palletIds: [pallet], shipmentId: "truck-1" },
  kept: true,
  tried: false,
  ...more,
});
const pallets = (owner: ScanOwner) =>
  listScans(owner).map(({ content }) => content.palletIds?.[0]);

beforeEach(() => window.localStorage.clear());
afterEach(() => void vi.restoreAllMocks());

it("lists the scans of one person in the order they were made", () => {
  for (const pallet of ["a", "b", "c"]) addScan(NOK, scan(pallet));
  addScan(NOK, scan("d", { warehouseId: "warehouse-2" }));
  addScan({ ...NOK, organizationId: "org-b" }, scan("e"));
  addScan(DAO, scan("f"));
  expect(pallets(NOK)).toEqual(["a", "b", "c", "d"]);
  expect(pallets(DAO)).toEqual(["f"]);
  expect(listScans(null)).toEqual([]);
  // A person is asked about all of them before they sign out.
  expect(countScansOf(NOK.userId)).toBe(5);
  expect(othersWait(NOK.userId)).toBe(true);
  // The same list as long as nothing changed, so nothing is drawn again.
  expect(listScans(NOK)).toBe(listScans(NOK));
  expect(keptScans(NOK)).toBe(keptScans(NOK));
});

it("changes and removes one, and says so", () => {
  const told = vi.fn();
  const stop = subscribeScans(told);
  const first = addScan(NOK, scan("a"))!;
  addScan(NOK, scan("b"));
  expect(changeScan(NOK, first, { stopped: "HELD" })).toMatchObject({
    requestId: "request-a",
    stopped: "HELD",
  });
  removeScan(NOK, first);
  // Thrown away, also when another tab did it: there is nothing to change.
  expect(changeScan(NOK, first, { tried: true })).toBeNull();
  expect(pallets(NOK)).toEqual(["b"]);
  expect(told).toHaveBeenCalledTimes(4);
  // Another tab changed something, or something that is not ours.
  const from = (key: string | null) =>
    window.dispatchEvent(new StorageEvent("storage", { key }));
  from("scan-outbox:org-a:user-nok:warehouse-1:1");
  from(null);
  from("theme");
  expect(told).toHaveBeenCalledTimes(6);
  stop();
  addScan(NOK, scan("c"));
  expect(told).toHaveBeenCalledTimes(6);
});

it("leaves a scan alone that was changed since somebody saw it", () => {
  const seen = addScan(NOK, scan("a", { spot: "A01" }))!;
  const now = changeScan(NOK, seen, { requestId: "request-new", spot: "A02" })!;
  expect(stillWaits(NOK, seen)).toBe(false);
  expect(changeScan(NOK, seen, { spot: "A01", tried: true })).toBeNull();
  removeScan(NOK, seen);
  expect(listScans(NOK)).toEqual([now]);
  expect(stillWaits(NOK, now)).toBe(true);
});

it("keeps nothing when the phone has no room", () => {
  const first = addScan(NOK, scan("a"))!;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  expect(addScan(NOK, scan("b"))).toBeNull();
  expect(changeScan(NOK, first, { tried: true })).toBeNull();
  // What was written before is as it was.
  expect(listScans(NOK)).toEqual([first]);
});

it("works on without a storage", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  expect(addScan(NOK, scan("a"))).toBeNull();
  expect(listScans(NOK)).toEqual([]);
  expect(countScansOf(NOK.userId)).toBe(0);
  expect(scansWait(NOK)).toBe(false);
});

it("passes over an entry that it cannot read", () => {
  addScan(NOK, scan("a"));
  const [key] = Object.keys({ ...window.localStorage });
  window.localStorage.setItem(`${key}x`, "{");
  window.localStorage.setItem(`${key}y`, '{"id":"y","kind":"full"}');
  expect(pallets(NOK)).toEqual(["a"]);
  // Nobody could send it, so nobody is asked about it either.
  expect(countScansOf(NOK.userId)).toBe(1);
  window.localStorage.removeItem(key!);
  expect(countScansOf(NOK.userId)).toBe(0);
  expect(othersWait(DAO.userId)).toBe(false);
  // Signing out leaves nothing behind.
  clearScansOf(NOK.userId);
  expect(window.localStorage).toHaveLength(0);
});

describe("which truck a new one became", () => {
  const name = newTruck();
  const known = (owner = NOK, warehouseId = "warehouse-1") =>
    truckOf(owner, warehouseId, name);
  afterEach(() => vi.useRealTimers());

  it("is known to one person in one warehouse, and is no scan", () => {
    const told = vi.fn();
    const stop = subscribeScans(told);
    expect(known()).toBeUndefined();
    expect(writeTruck(NOK, "warehouse-1", name, "truck-9")).toBe(true);
    expect(told).toHaveBeenCalledOnce();
    expect(known()).toBe("truck-9");
    expect(known(DAO)).toBeUndefined();
    expect(known(NOK, "warehouse-2")).toBeUndefined();
    expect(countScansOf(NOK.userId)).toBe(0);
    expect(scansWait(NOK)).toBe(false);
    expect(othersWait(DAO.userId)).toBe(false);
    // Another tab wrote one.
    const [key] = Object.keys({ ...window.localStorage });
    window.dispatchEvent(new StorageEvent("storage", { key: key! }));
    expect(told).toHaveBeenCalledTimes(2);
    stop();
  });

  it("is forgotten after two days, and when that person signs out", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    writeTruck(NOK, "warehouse-1", name, "truck-9");
    vi.advanceTimersByTime(2 * DAY_MS);
    forgetOldTrucks();
    expect(known()).toBe("truck-9");
    vi.advanceTimersByTime(1);
    expect(known()).toBeUndefined();
    writeTruck(DAO, "warehouse-1", newTruck(), "truck-8");
    expect(window.localStorage).toHaveLength(2);
    forgetOldTrucks();
    expect(window.localStorage).toHaveLength(1);
    writeTruck(NOK, "warehouse-1", name, "truck-9");
    await clearActorDrafts(NOK.userId);
    expect(known()).toBeUndefined();
    expect(window.localStorage).toHaveLength(1);
  });
});

describe("what a page is only sending", () => {
  it("is not told about, and waits for nobody in this tab", () => {
    const sending = addScan(NOK, scan("a", { kept: false }))!;
    expect(keptScans(NOK)).toEqual([]);
    expect(scansWait(NOK)).toBe(false);
    // Of another tab it could have been left behind.
    changeScan(NOK, sending, { tab: "another" });
    expect(scansWait(NOK)).toBe(true);
    changeScan(NOK, sending, { kept: true });
    expect(keptScans(NOK)).toHaveLength(1);
  });

  it("does not change the list of those that wait", () => {
    addScan(NOK, scan("a"));
    const before = keptScans(NOK);
    addScan(NOK, scan("b", { kept: false }));
    expect(keptScans(NOK)).toBe(before);
  });
});

it("knows a scan that is older than a day, until somebody says send", () => {
  const { id } = addScan(NOK, scan("a", { stopped: "HELD" }))!;
  const [one] = listScans(NOK) as [KeptScan];
  expect(isOldScan(one, one.at + DAY_MS)).toBe(false);
  expect(isOldScan(one, one.at + DAY_MS + 1)).toBe(true);
  sendAll(NOK);
  const [now] = listScans(NOK) as [KeptScan];
  expect(now).toMatchObject({ id, requestId: "request-a" });
  expect(now.stopped).toBeUndefined();
  expect(isOldScan(now, now.at + 2 * DAY_MS)).toBe(false);
});

it("marks a truck that is not open yet", () => {
  expect(isNewTruck(newTruck())).toBe(true);
  expect(newTruck()).not.toBe(newTruck());
  expect(isNewTruck("truck-1")).toBe(false);
  expect(isNewTruck(undefined)).toBe(false);
});

it("is thrown away with the drafts of somebody who signs out", async () => {
  addScan(NOK, scan("a"));
  addScan({ ...NOK, organizationId: "org-b" }, scan("b"));
  addScan(DAO, scan("c"));
  await clearActorDrafts(NOK.userId);
  expect(countScansOf(NOK.userId)).toBe(0);
  expect(pallets(DAO)).toEqual(["c"]);
});

describe("asking the browser to keep the storage", () => {
  const ask = async (storage: unknown) => {
    vi.resetModules();
    vi.stubGlobal("navigator", { storage });
    const { askToStay } = await import("./scanOutbox");
    askToStay();
    askToStay();
    await Promise.resolve();
    vi.unstubAllGlobals();
  };
  it("asks once, and goes on without it", async () => {
    const persist = vi.fn(() => Promise.resolve(false));
    await ask({ persist });
    expect(persist).toHaveBeenCalledOnce();
    await ask({ persist: () => Promise.reject(new Error("No")) });
    await ask({});
    await ask(undefined);
  });
});
