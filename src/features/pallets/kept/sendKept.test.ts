import { getFunctionName, type FunctionReference } from "convex/server";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/i18n/navigation", () => ({}));

import {
  addScan,
  changeScan,
  countScansOf,
  listScans,
  removeScan,
  truckOf,
  writeTruck,
  type KeptScan,
  type NewScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";
import { NO_ANSWER, SOME_STAYED } from "./memory";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const DAO: ScanOwner = { organizationId: "org-a", userId: "user-dao" };
type Args = Readonly<Record<string, unknown>>;

/** A server that does each request once, and says what reached it. */
let reached: string[];
let answer: (args: Args) => Promise<unknown>;
const client = {
  query: vi.fn(),
  mutation: vi.fn(async (_name: unknown, args: Args) => {
    reached.push(String(args.requestId));
    return answer(args);
  }),
};
const written = (documentId = "truck-1") => ({
  ok: true,
  value: { written: true, documentId },
});
const no = (code: string) => ({
  ok: true,
  value: { written: false, error: { code } },
});
const denied = (code: string) => ({
  ok: false,
  requestId: "request",
  denial: { code },
});

const keep = (pallet: string, more: Partial<NewScan> = {}, owner = NOK) =>
  addScan(owner, {
    warehouseId: "warehouse-1",
    kind: "put",
    requestId: `request-${pallet}`,
    content: { palletIds: [pallet], shipmentId: "truck-1" },
    kept: true,
    tried: false,
    ...more,
  })!;
const left = (owner = NOK) =>
  listScans(owner).map(({ requestId }) => requestId);

type Work = () => Promise<void>;
/** Web Locks, shared by the tabs of a browser: the next one waits, or steals. */
function locks() {
  const held = new Map<string, { id: string; lose: (why: Error) => void }>();
  const waiting: { name: string; go: () => void }[] = [];
  let clients = 0;
  const grant = (name: string, work: Work) =>
    new Promise<void>((resolve, reject) => {
      const mine = { id: `client-${++clients}`, lose: reject };
      held.set(name, mine);
      void work()
        .then(resolve, reject)
        .finally(() => {
          if (held.get(name) !== mine) return;
          held.delete(name);
          const next = waiting.findIndex((one) => one.name === name);
          if (next >= 0) waiting.splice(next, 1)[0]!.go();
        });
    });
  return {
    query: async () => ({
      held: [...held].map(([name, { id }]) => ({ name, clientId: id })),
    }),
    request(
      name: string,
      { signal, steal }: { signal?: AbortSignal; steal?: boolean },
      work: Work,
    ) {
      const holder = held.get(name);
      if (signal?.aborted) return Promise.reject(signal.reason as Error);
      if (steal || !holder) {
        const granted = grant(name, work);
        holder?.lose(new DOMException("Stolen", "AbortError"));
        return granted;
      }
      return new Promise<void>((resolve, reject) => {
        const turn = { name, go: () => resolve(grant(name, work)) };
        waiting.push(turn);
        signal?.addEventListener("abort", () => {
          const at = waiting.indexOf(turn);
          if (at < 0) return;
          waiting.splice(at, 1);
          reject(signal.reason as Error);
        });
      });
    },
  };
}
/** Another tab has its own copy of the code, and the same storage. */
async function openTab() {
  vi.resetModules();
  const { sendKept } = await import("./sendKept");
  return (owner = NOK, signal = new AbortController().signal) =>
    sendKept(client as never, owner, signal);
}

// The first time the code takes a while to load, which is no part of a test.
beforeAll(async () => void (await import("./sendKept")), 60_000);
beforeEach(() => {
  window.localStorage.clear();
  reached = [];
  answer = async () => written();
  client.mutation.mockClear();
  client.query.mockReset();
  vi.stubGlobal("navigator", { locks: locks() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("sends in order, one at a time, and forgets what arrived", async () => {
  const send = await openTab();
  for (const pallet of ["a", "b", "c"]) keep(pallet);
  let open = 0;
  answer = async () => {
    expect(++open).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    open--;
    return written();
  };
  await send();
  expect(reached).toEqual(["request-a", "request-b", "request-c"]);
  expect(left()).toEqual([]);
  // The page's own words for it are not sent: only what the server knows.
  expect(client.mutation.mock.calls[0]).toEqual([
    expect.anything(),
    {
      warehouseId: "warehouse-1",
      requestId: "request-a",
      palletIds: ["a"],
      shipmentId: "truck-1",
    },
  ]);
  expect(
    getFunctionName(
      client.mutation.mock.calls[0]![0] as FunctionReference<"mutation">,
    ),
  ).toBe("stock/loads:put");
});

describe("two tabs", () => {
  it("send each scan once, one tab after the other", async () => {
    const [here, there] = [await openTab(), await openTab()];
    for (const pallet of ["a", "b", "c"]) keep(pallet);
    answer = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return written();
    };
    await Promise.all([here(), there()]);
    expect(reached).toEqual(["request-a", "request-b", "request-c"]);
    expect(left()).toEqual([]);
  });

  it("send the same request without Web Locks, so it is done once", async () => {
    vi.stubGlobal("navigator", {});
    const [here, there] = [await openTab(), await openTab()];
    keep("a");
    await Promise.all([here(), there()]);
    expect(new Set(reached)).toEqual(new Set(["request-a"]));
    expect(left()).toEqual([]);
  });

  it("leave what the other one is sending, until it is left behind", async () => {
    const send = await openTab();
    const scan = keep("a", { kept: false });
    await send();
    expect(reached).toEqual([]);
    // That tab was closed: nobody will say whether it arrived.
    changeScan(NOK, scan, { at: Date.now() - 16_000 });
    await send();
    expect(reached).toEqual(["request-a"]);
    expect(left()).toEqual([]);
  });

  it("send what is hidden because the clock was put back", async () => {
    const send = await openTab();
    const scan = keep("a", { kept: false });
    // A little ahead is no clock that was put back: a page may be sending it.
    changeScan(NOK, scan, { at: Date.now() + 50_000 });
    await send();
    expect(reached).toEqual([]);
    changeScan(NOK, scan, { at: Date.now() + 61_000 });
    await send();
    expect(reached).toEqual(["request-a"]);
    expect(left()).toEqual([]);
  });

  it("each learn why one was refused, while its question stays open", async () => {
    const [here, there] = [await openTab(), await openTab()];
    keep("a");
    answer = async () => no("ON_HOLD");
    await here();
    const [{ stoppedAt }] = listScans(NOK) as [KeptScan];
    answer = async () => {
      expect(listScans(NOK)[0]).toMatchObject({ stopped: "ON_HOLD" });
      await new Promise((resolve) => setTimeout(resolve, 5));
      return no("ON_HOLD");
    };
    await there();
    await there();
    await here();
    expect(reached).toEqual(["request-a", "request-a"]);
    expect(listScans(NOK)[0]!.stoppedAt).toBeGreaterThan(stoppedAt!);
  });

  it("do not stop what was answered in the other one meanwhile", async () => {
    const [here, there] = [await openTab(), await openTab()];
    const scan = keep("a");
    answer = async () => no("ON_HOLD");
    await here();
    answer = async ({ requestId }) => {
      if (requestId !== "request-a") return written();
      changeScan(NOK, scan, { requestId: "request-b", stopped: undefined });
      return no("ON_HOLD");
    };
    await there();
    expect(listScans(NOK)[0]!.stopped).toBeUndefined();
    await there();
    expect(reached).toEqual(["request-a", "request-a", "request-b"]);
    expect(left()).toEqual([]);
  });

  it("do not bring back a scan that was thrown away in the other", async () => {
    const send = await openTab();
    keep("a");
    keep("b");
    answer = async ({ requestId }) => {
      if (requestId === "request-a") window.localStorage.clear();
      return written();
    };
    await send();
    expect(reached).toEqual(["request-a"]);
    expect(left()).toEqual([]);
  });
});

describe("an answer that does not come", () => {
  it("is asked for again, with the same request and the same content", async () => {
    vi.useFakeTimers();
    const send = await openTab();
    keep("a", { content: { palletIds: ["a"], shipmentId: "new:1" } });
    answer = async () => {
      if (reached.length < 3) throw new Error("Connection lost");
      return written("truck-9");
    };
    const sending = send();
    await vi.advanceTimersByTimeAsync(10_000);
    await sending;
    expect(reached).toEqual(["request-a", "request-a", "request-a"]);
    const [first, ...again] = client.mutation.mock.calls.map(
      ([, args]) => args,
    );
    // A truck that is not open yet is not named.
    expect(first).toEqual({
      warehouseId: "warehouse-1",
      requestId: "request-a",
      palletIds: ["a"],
    });
    expect(again).toEqual([first, first]);
    expect(left()).toEqual([]);
  });

  it("stops the sending after a while, and nothing behind it goes", async () => {
    vi.useFakeTimers();
    const send = await openTab();
    keep("a");
    keep("b");
    answer = async () => {
      throw new Error("Connection lost");
    };
    const sending = send();
    await vi.advanceTimersByTimeAsync(20_000);
    await sending;
    expect(new Set(reached)).toEqual(new Set(["request-a"]));
    expect(listScans(NOK)[0]).toMatchObject({ stopped: NO_ANSWER });
    expect(left()).toEqual(["request-a", "request-b"]);
  });

  it("does not hold the next try when the signal goes", async () => {
    const send = await openTab();
    keep("a");
    let arrive = (_answer: unknown) => {};
    answer = () => new Promise((resolve) => (arrive = resolve));
    const gone = new AbortController();
    const first = send(NOK, gone.signal);
    await vi.waitFor(() => expect(reached).toHaveLength(1));
    gone.abort();
    await first;
    expect(left()).toEqual(["request-a"]);
    // The client of Convex sends it by itself: it is not handed over twice.
    const second = send();
    arrive(written());
    await second;
    expect(reached).toEqual(["request-a"]);
    expect(left()).toEqual([]);
  });
});

describe("a no", () => {
  it("stops there, and the rest stays", async () => {
    const send = await openTab();
    for (const pallet of ["a", "b", "c"]) keep(pallet);
    answer = async ({ requestId }) =>
      requestId === "request-b" ? no("ON_HOLD") : written();
    await send();
    await send();
    expect(reached).toEqual(["request-a", "request-b"]);
    expect(listScans(NOK)[0]).toMatchObject({ stopped: "ON_HOLD" });
    expect(left()).toEqual(["request-b", "request-c"]);
  });

  it("does not hold the scans of another warehouse", async () => {
    const send = await openTab();
    keep("a");
    keep("b", { warehouseId: "warehouse-2" });
    answer = async ({ warehouseId }) =>
      warehouseId === "warehouse-1"
        ? denied("WAREHOUSE_OUT_OF_SCOPE")
        : written();
    await send();
    expect(left()).toEqual(["request-a"]);
    expect(listScans(NOK)[0]!.stopped).toBe("WAREHOUSE_OUT_OF_SCOPE");
  });

  it("is none when the session has ended: they stay for that person", async () => {
    const send = await openTab();
    keep("a");
    answer = async () => denied("ANONYMOUS");
    await send();
    expect(listScans(NOK)[0]!.stopped).toBeUndefined();
    expect(left()).toEqual(["request-a"]);
  });
});

it("never sends what another person scanned", async () => {
  const send = await openTab();
  keep("a");
  await send(DAO);
  expect(reached).toEqual([]);
  expect(left()).toEqual(["request-a"]);
});

it("writes the ID of a new truck into those behind it before they go", async () => {
  const send = await openTab();
  const content = (pallet: string) => ({
    palletIds: [pallet],
    shipmentId: "new:1",
  });
  keep("a", { content: content("a") });
  keep("b", { content: content("b") });
  const trucks: unknown[] = [];
  answer = async ({ shipmentId }) => {
    trucks.push(shipmentId);
    return written("truck-9");
  };
  await send();
  expect(trucks).toEqual([undefined, "truck-9"]);
  expect(left()).toEqual([]);
});

describe("a new truck", () => {
  const onNew = (pallet: string, more: Partial<NewScan> = {}) =>
    keep(pallet, {
      content: { palletIds: [pallet], shipmentId: "new:1" },
      ...more,
    });
  const trucks = () =>
    client.mutation.mock.calls.map(([, { shipmentId }]) => shipmentId);
  const saved = () =>
    Object.entries({ ...window.localStorage }).filter(([key]) =>
      key.startsWith("scan-truck:"),
    );

  it("is written down for every page as soon as the server has said it", async () => {
    const send = await openTab();
    onNew("a");
    answer = async () => written("truck-9");
    const known = vi.fn();
    const forget = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementationOnce(() => {
        known(truckOf(NOK, "warehouse-1", "new:1"));
      });
    await send();
    // Before the pallet that opened it is forgotten.
    expect(known).toHaveBeenCalledExactlyOnceWith("truck-9");
    forget.mockRestore();
    // No scan, and nothing but these.
    expect(saved()).toHaveLength(1);
    expect(JSON.parse(saved()[0]![1] as string)).toEqual({
      name: "new:1",
      truckId: "truck-9",
      at: expect.any(Number),
    });
    expect(countScansOf(NOK.userId)).toBe(0);
  });

  it("is known although some of its pallets stayed", async () => {
    const send = await openTab();
    onNew("a", {
      content: { palletIds: ["a", "b"], shipmentId: "new:1" },
    });
    answer = async () => ({
      ok: true,
      value: { written: true, documentId: "truck-9", skipped: 1 },
    });
    await send();
    expect(truckOf(NOK, "warehouse-1", "new:1")).toBe("truck-9");
    expect(listScans(NOK)[0]).toMatchObject({
      stopped: SOME_STAYED,
      content: { shipmentId: "truck-9" },
    });
  });

  it("is the one for a pallet that was scanned for it later", async () => {
    const send = await openTab();
    writeTruck(NOK, "warehouse-1", "new:1", "truck-9");
    onNew("a");
    await send();
    expect(trucks()).toEqual(["truck-9"]);
    // One that went already is sent as it was: the server knows it so.
    onNew("b", { tried: true });
    await send();
    expect(trucks()).toEqual(["truck-9", undefined]);
  });

  it("stays the only one when the phone cannot write it down", async () => {
    const send = await openTab();
    onNew("a");
    answer = async () => written("truck-9");
    const { setItem } = Storage.prototype;
    const full = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key, value) {
        if (key.startsWith("scan-truck:"))
          throw new DOMException("Full", "QuotaExceededError");
        setItem.call(this, key, value);
      });
    await send();
    expect(left()).toEqual(["request-a"]);
    full.mockRestore();
    // The same request again: the server names the same truck.
    await send();
    expect(reached).toEqual(["request-a", "request-a"]);
    expect(truckOf(NOK, "warehouse-1", "new:1")).toBe("truck-9");
    expect(left()).toEqual([]);
  });
});

describe("a scan that is changed while it is sent", () => {
  const place = (code: string) => ({
    ok: true,
    value: { kind: "place", id: `id-${code}`, code, buildingId: "building-1" },
  });
  const putAway = (pallet: string, spot: string) =>
    keep(pallet, {
      kind: "putAway",
      content: { palletIds: [pallet], how: "PLACE" },
      spot,
    });

  it("goes to the spot that was scanned last, not to the first one", async () => {
    const send = await openTab();
    const scan = putAway("a", "A01");
    keep("b");
    client.query.mockImplementation(async (_name, { code }: Args) => {
      if (code === "A01")
        changeScan(NOK, scan, { requestId: "request-new", spot: "A02" });
      return place(String(code));
    });
    await send();
    expect(reached).toEqual(["request-new", "request-b"]);
    expect(client.mutation.mock.calls[0]![1]).toMatchObject({
      locationId: "id-A02",
    });
    expect(left()).toEqual([]);
  });

  it("is not sent when it was thrown away, and the next one goes", async () => {
    const send = await openTab();
    const scan = putAway("a", "A01");
    keep("b");
    client.query.mockImplementation(async (_name, { code }: Args) => {
      removeScan(NOK, scan);
      return place(String(code));
    });
    await send();
    expect(reached).toEqual(["request-b"]);
    expect(left()).toEqual([]);
  });

  it("waits, and is not sent, when the phone cannot write it down", async () => {
    const send = await openTab();
    putAway("a", "A01");
    let full: { mockRestore: () => void } | undefined;
    client.query.mockImplementation(async (_name, { code }: Args) => {
      full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
      return place(String(code));
    });
    await send();
    full!.mockRestore();
    expect(reached).toEqual([]);
    expect(left()).toEqual(["request-a"]);
  });

  it.each([
    ["was done", async () => written("truck-9")],
    [
      "was done for a part",
      async () => ({
        ok: true,
        value: { written: true, documentId: "truck-9", left: 2 },
      }),
    ],
    ["was refused", async () => no("ON_HOLD")],
  ])("is left alone when the old request %s", async (_, old) => {
    const [here, there] = [await openTab(), await openTab()];
    const scan = keep("a", {
      content: { palletIds: ["a"], shipmentId: "new:1" },
    });
    answer = async () => no("OTHER_DAY");
    await here();
    // Asked again by another tab, and answered here at the same moment.
    answer = async ({ requestId }) => {
      if (requestId !== "request-a") return written("truck-9");
      changeScan(NOK, scan, {
        requestId: "request-new",
        stopped: undefined,
        content: { ...scan.content, anyway: ["OTHER_DAY"] },
      });
      return old();
    };
    await there();
    await there();
    expect(reached).toEqual(["request-a", "request-a", "request-new"]);
    expect(client.mutation.mock.calls.at(-1)![1]).toMatchObject({
      anyway: ["OTHER_DAY"],
    });
    expect(left()).toEqual([]);
  });
});

describe("a tab that sleeps while it is its turn", () => {
  const seen = (state: string) =>
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
  let wake: (answer: unknown) => void;
  /** It has sent the first one, and never hears the answer. */
  async function asleep() {
    const sleeper = await openTab();
    for (const pallet of ["a", "b", "c"]) keep(pallet);
    answer = () => new Promise((resolve) => (wake = resolve));
    const sleeping = sleeper();
    await vi.waitFor(() => expect(reached).toEqual(["request-a"]));
    answer = async () => written();
    vi.useFakeTimers();
    return sleeping;
  }
  // What it would wait for is not over before the other one takes its turn.
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  afterEach(() => {
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("loses it to one that somebody looks at", async () => {
    const other = await openTab();
    let slept = false;
    void asleep().then(() => (slept = true));
    await vi.waitFor(() => expect(vi.isFakeTimers()).toBe(true));
    seen("visible");
    const sending = other();
    await wait(29_000);
    expect(reached).toEqual(["request-a"]);
    await wait(2_000);
    await sending;
    expect(reached).toEqual([
      ...["request-a", "request-a"],
      ...["request-b", "request-c"],
    ]);
    expect(left()).toEqual([]);
    // It wakes up, hears its answer and sends nothing more.
    keep("d");
    wake(written());
    await wait(60_000);
    expect(slept).toBe(true);
    expect(reached).toHaveLength(4);
    expect(left()).toEqual(["request-d"]);
  });

  it("keeps it as long as nobody looks at another one", async () => {
    const other = await openTab();
    void asleep();
    await vi.waitFor(() => expect(vi.isFakeTimers()).toBe(true));
    seen("hidden");
    const end = new AbortController();
    const sending = other(NOK, end.signal);
    await wait(28_000);
    expect(reached).toEqual(["request-a"]);
    end.abort();
    await sending;
  });

  it("is waited for as long as it goes on", async () => {
    const other = await openTab();
    void asleep();
    await vi.waitFor(() => expect(vi.isFakeTimers()).toBe(true));
    seen("visible");
    const end = new AbortController();
    const sending = other(NOK, end.signal);
    await wait(20_000);
    // Slow, but not asleep: the next one is on its way.
    answer = () => new Promise(() => {});
    wake(written());
    await wait(20_000);
    expect(reached).toEqual(["request-a", "request-b"]);
    end.abort();
    await sending;
  });
});
