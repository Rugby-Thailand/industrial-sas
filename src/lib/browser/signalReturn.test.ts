import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HUNG_MS,
  LOOK_LIMIT_MS,
  LOOK_MS,
  returningSocket,
  SOON_MS,
  watchForSignal,
} from "./signalReturn";

const URL = "https://fixture.convex.cloud";
const network = { there: false, hangs: false };
const asked = vi.fn(
  (_url: string, { signal }: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      if (network.hangs)
        signal!.addEventListener("abort", () => reject(new Error("aborted")));
      else if (network.there) resolve(new Response());
      else reject(new TypeError("Failed to fetch"));
    }),
);
const heard = vi.fn();
const set = (what: object, name: string, value: unknown) =>
  Object.defineProperty(what, name, { configurable: true, value });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", asked);
  asked.mockClear();
  heard.mockClear();
  Object.assign(network, { there: false, hangs: false });
  window.addEventListener("online", heard);
});
afterEach(() => {
  window.removeEventListener("online", heard);
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(navigator, "onLine");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the look for the signal", () => {
  let stop = () => {};
  afterEach(() => stop());

  it("asks one small question at a time and says online when it is answered", async () => {
    stop = watchForSignal(URL);
    await wait(LOOK_MS - 1);
    expect(asked).not.toHaveBeenCalled();
    await wait(1);
    expect(asked).toHaveBeenCalledExactlyOnceWith(
      `${URL}/version`,
      expect.objectContaining({ credentials: "omit", mode: "no-cors" }),
    );
    await wait(4 * 60_000);
    expect(asked).toHaveBeenCalledTimes(1 + (4 * 60_000) / LOOK_MS);
    expect(heard).not.toHaveBeenCalled();
    network.there = true;
    await wait(LOOK_MS);
    expect(heard).toHaveBeenCalledOnce();
  });

  it("gives up one that hangs, and has never two of them", async () => {
    network.hangs = true;
    stop = watchForSignal(URL);
    await wait(LOOK_MS + LOOK_LIMIT_MS + LOOK_MS - 1);
    expect(asked).toHaveBeenCalledOnce();
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(0);
    expect(asked).toHaveBeenCalledTimes(2);
    // One is on its way.
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(0);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("says it again while nobody comes back, and then leaves it", async () => {
    network.there = true;
    stop = watchForSignal(URL);
    await wait(LOOK_MS + 2 * SOON_MS);
    expect(heard).toHaveBeenCalledTimes(3);
    await wait(10 * LOOK_MS);
    expect(heard).toHaveBeenCalledTimes(3);
    // It went once more, and that return counts for itself.
    network.there = false;
    await wait(LOOK_MS);
    network.there = true;
    await wait(10 * LOOK_MS);
    expect(heard).toHaveBeenCalledTimes(6);
  });

  it("does not look in the background or where the browser knows", async () => {
    network.there = true;
    set(document, "visibilityState", "hidden");
    stop = watchForSignal(URL);
    await wait(10 * LOOK_MS);
    set(document, "visibilityState", "visible");
    set(navigator, "onLine", false);
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(10 * LOOK_MS);
    expect(asked).not.toHaveBeenCalled();
    set(navigator, "onLine", true);
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(0);
    expect(heard).toHaveBeenCalledOnce();
  });

  it("says nothing any more once it has stopped", async () => {
    network.hangs = true;
    stop = watchForSignal(URL);
    await wait(LOOK_MS);
    stop();
    expect(asked.mock.calls[0]![1].signal!.aborted).toBe(true);
    network.hangs = false;
    network.there = true;
    await wait(10 * LOOK_MS);
    expect(asked).toHaveBeenCalledOnce();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("a socket that was being opened when the signal came back", () => {
  class Socket extends EventTarget {
    static CONNECTING = 0;
    readyState = 0;
    close = vi.fn();
    constructor(readonly url: string) {
      super();
    }
  }
  const open = () => {
    vi.stubGlobal("WebSocket", Socket);
    return new (returningSocket()!)("wss://x") as unknown as Socket;
  };
  const back = () => window.dispatchEvent(new Event("online"));

  it("is given up when it hangs", async () => {
    const socket = open();
    expect(socket.url).toBe("wss://x");
    await wait(HUNG_MS - 1);
    back();
    expect(socket.close).not.toHaveBeenCalled();
    await wait(1);
    back();
    expect(socket.close).toHaveBeenCalledOnce();
  });

  it("is left alone once it is open", async () => {
    const socket = open();
    socket.readyState = 1;
    socket.dispatchEvent(new Event("open"));
    await wait(HUNG_MS);
    back();
    expect(socket.close).not.toHaveBeenCalled();
  });
});
