import { afterEach, expect, it, vi } from "vitest";
import { createNativeLocationBarcodeReader } from "./nativeLocationBarcodeReader";

const frame = {} as OffscreenCanvas;

function stubDetector(
  detect: (image: OffscreenCanvas) => Promise<{ rawValue: string }[]>,
) {
  vi.stubGlobal(
    "BarcodeDetector",
    class {
      detect = detect;
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("disables the stalled detector for the session and discards its late result", async () => {
  vi.useFakeTimers();
  let finish!: (values: { rawValue: string }[]) => void;
  const detect = vi.fn(
    () =>
      new Promise<{ rawValue: string }[]>((resolve) => {
        finish = resolve;
      }),
  );
  stubDetector(detect);
  const read = createNativeLocationBarcodeReader()!;
  const pending = read(frame);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toEqual([]);
  finish([{ rawValue: "F1-L20-1" }]);
  expect(await read(frame)).toEqual([]);
  expect(detect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("stops waiting for a read when its camera session ends", async () => {
  vi.useFakeTimers();
  const detect = vi.fn(() => new Promise<{ rawValue: string }[]>(() => {}));
  stubDetector(detect);
  const session = new AbortController();
  const read = createNativeLocationBarcodeReader(session.signal)!;
  const pending = read(frame);
  session.abort();
  expect(await pending).toEqual([]);
  expect(await read(frame)).toEqual([]);
  expect(detect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("allows a later frame to be decoded after the browser rejects a read", async () => {
  const detect = vi
    .fn()
    .mockRejectedValueOnce(new Error("Detector temporarily unavailable"))
    .mockResolvedValueOnce([{ rawValue: "F1-L20-1" }]);
  stubDetector(detect);
  const read = createNativeLocationBarcodeReader()!;
  expect(await read(frame)).toEqual([]);
  expect(await read(frame)).toEqual(["F1-L20-1"]);
});
