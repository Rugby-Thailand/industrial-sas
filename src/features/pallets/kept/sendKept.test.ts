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
  listScans,
  type KeptScan,
  type NewScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";
import { NO_ANSWER } from "./memory";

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

/** Web Locks, shared by the tabs of a browser: the next one waits. */
function locks() {
  const last = new Map<string, Promise<void>>();
  return {
    request: async (
      name: string,
      { signal }: { signal: AbortSignal },
      work: () => Promise<void>,
    ) => {
      const mine = (last.get(name) ?? Promise.resolve()).then(() =>
        signal.aborted ? undefined : work(),
      );
      last.set(
        name,
        mine.catch(() => {}),
      );
      return mine;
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
    changeScan(NOK, scan.id, { at: Date.now() - 16_000 });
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
    const { id } = keep("a");
    answer = async () => no("ON_HOLD");
    await here();
    answer = async ({ requestId }) => {
      if (requestId !== "request-a") return written();
      changeScan(NOK, id, { requestId: "request-b", stopped: undefined });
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
