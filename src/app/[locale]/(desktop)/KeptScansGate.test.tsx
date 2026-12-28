import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sender = vi.hoisted(() => ({
  loaded: 0,
  there: true,
  send: vi.fn(async (..._args: unknown[]) => {}),
}));
vi.mock("@/features/pallets/kept/sendKept", () => {
  sender.loaded++;
  return { sendKept: sender.send };
});
vi.mock("convex/react", () => ({ useConvex: () => "client" }));

import {
  ConnectionStallContext,
  type ConnectionStall,
} from "@/components/system/connectionStall";
import {
  ScanOwnerContext,
  useSenderMissing,
} from "@/components/system/keptScans";
import {
  addScan,
  listScans,
  newTruck,
  removeScan,
  truckOf,
  writeTruck,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";

import { KeptScansGate } from "./KeptScansGate";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const keep = (kept = true) =>
  act(async () => {
    addScan(NOK, {
      warehouseId: "warehouse-1",
      kind: "put",
      requestId: crypto.randomUUID(),
      content: {},
      kept,
      tried: false,
    });
  });
const page = (stall: ConnectionStall, owner: ScanOwner | null = NOK) => (
  <ConnectionStallContext value={stall}>
    <ScanOwnerContext value={owner}>
      <KeptScansGate />
    </ScanOwnerContext>
  </ConnectionStallContext>
);
const signalOf = (call = 0) => sender.send.mock.calls[call]![2] as AbortSignal;

beforeEach(() => {
  window.localStorage.clear();
  sender.send.mockClear();
});

it("loads the sender only when something waits and there is a signal", async () => {
  const { rerender } = render(page("dropped"));
  // A page that only sends is not waited for.
  await keep(false);
  await keep();
  expect(sender.loaded).toBe(0);
  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  expect(sender.loaded).toBe(1);
  expect(sender.send).toHaveBeenCalledWith("client", NOK, signalOf());
});

it("goes on with what is kept meanwhile, one sending at a time", async () => {
  let done = () => {};
  sender.send.mockImplementationOnce(
    () => new Promise<void>((resolve) => (done = resolve)),
  );
  await keep();
  render(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  await keep();
  await keep();
  expect(sender.send).toHaveBeenCalledOnce();
  await act(async () => done());
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(2));
});

it("ends when the signal goes, somebody else signs in or nothing is left", async () => {
  await keep();
  const { rerender } = render(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  rerender(page("dropped"));
  expect(signalOf().aborted).toBe(true);

  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(2));
  rerender(page(null, { ...NOK, userId: "user-dao" }));
  expect(signalOf(1).aborted).toBe(true);
  expect(sender.send).toHaveBeenCalledTimes(2);

  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(3));
  await act(async () =>
    listScans(NOK).forEach((scan) => removeScan(NOK, scan)),
  );
  expect(signalOf(sender.send.mock.calls.length - 1).aborted).toBe(true);
});

/** Loading the code up to four times takes a busy computer a while. */
const SLOW = { timeout: 30_000 };

describe("when the code that sends them cannot be loaded", SLOW, () => {
  const Missing = () => <output>{useSenderMissing() ? "missing" : ""}</output>;
  const show = () =>
    render(
      <>
        {page(null)}
        <Missing />
      </>,
    );
  const says = () => screen.getByRole("status").textContent;
  const app = vi.fn(async () => new Response());
  const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  /** `waitFor` counts on the interval that stands still here. */
  const until = async (is: () => boolean) => {
    for (let i = 0; i < 200 && !is(); i++) await settle();
    await settle();
    expect(is()).toBe(true);
  };
  const loaded = (times: number) => until(() => sender.loaded === times);
  /**
   * Five seconds later the code is asked for again. On a busy computer the try
   * before may not be over by then, and the page waits another five.
   */
  const again = async (times: number) => {
    for (let i = 0; i < 20 && sender.loaded < times; i++) {
      await act(async () => void vi.advanceTimersByTime(5_000));
      for (let j = 0; j < 25 && sender.loaded < times; j++) await settle();
    }
    await loaded(times);
  };

  beforeEach(async () => {
    // A new version is online, and the code of this one is gone. Once per test:
    // of two mocks in a row the first one can win.
    sender.there = false;
    vi.resetModules();
    vi.doMock("@/features/pallets/kept/sendKept", () => {
      sender.loaded++;
      if (!sender.there) throw new Error("Failed to load chunk");
      return { sendKept: sender.send };
    });
    vi.stubGlobal("fetch", app);
    app.mockClear().mockResolvedValue(new Response());
    sender.loaded = 0;
    await keep();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sender.there = true;
  });

  it("says so after three times, and not any more once it is there", async () => {
    show();
    await loaded(1);
    await again(2);
    expect(says()).toBe("");
    await again(3);
    await until(() => says() === "missing");
    sender.there = true;
    await again(4);
    await until(() => says() === "");
    expect(sender.send).toHaveBeenCalled();
  });

  it("says nothing when the signal went and nobody has noticed", async () => {
    app.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    await loaded(1);
    for (const times of [2, 3, 4]) await again(times);
    await until(() => app.mock.calls.length === 2);
    expect(says()).toBe("");
  });
});

it("forgets trucks of long ago when the app opens", () => {
  const [old, now] = [newTruck(), newTruck()];
  vi.useFakeTimers({ now: Date.now() - 49 * 3_600_000, toFake: ["Date"] });
  writeTruck(NOK, "warehouse-1", old, "truck-1");
  vi.useRealTimers();
  writeTruck(NOK, "warehouse-1", now, "truck-2");
  render(page(null));
  expect(truckOf(NOK, "warehouse-1", now)).toBe("truck-2");
  expect(window.localStorage).toHaveLength(1);
});
