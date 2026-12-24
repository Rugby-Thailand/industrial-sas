import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearSignedLinksCache, useSignedLinks } from "./useSignedLinks";

const signed = (ids: readonly string[], round = 1) => ({
  ok: true as const,
  value: ids.map((documentId) => ({
    documentId,
    url: `https://files.test/${documentId}?${round}`,
  })),
});
const later = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
beforeEach(() => {
  clearSignedLinksCache();
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

it("signs each file once, new ones as they show, and renews before the link ends", async () => {
  let round = 1;
  const sign = vi.fn(async (ids: readonly string[]) => signed(ids, round));
  const { result, rerender } = renderHook(
    ({ ids }: { ids: readonly string[] }) => useSignedLinks(ids, sign),
    { initialProps: { ids: ["a"] } },
  );
  await later(0);
  expect(result.current.links.get("a")).toBe("https://files.test/a?1");
  rerender({ ids: ["a", "b"] });
  await later(0);
  expect(sign.mock.calls).toEqual([[["a"]], [["b"]]]);

  await later(30 * 60_000);
  expect(sign).toHaveBeenCalledTimes(2);
  round = 2;
  await later(22 * 60_000);
  expect(result.current.links.get("a")).toBe("https://files.test/a?2");
});

it("asks again a minute after a refusal or a lost answer", async () => {
  const sign = vi
    .fn(async (ids: readonly string[]) => signed(ids))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ok: false } as never);
  const { result } = renderHook(() => useSignedLinks(["a"], sign));
  await later(0);
  expect(result.current.links.size).toBe(0);
  await later(61_000);
  expect(result.current.links.size).toBe(0);
  await later(61_000);
  expect(result.current.links.get("a")).toBeDefined();
  expect(sign).toHaveBeenCalledTimes(3);
});

/** A signer whose answers arrive when, and in the order, the test says. */
function heldSigner() {
  const calls: {
    ids: readonly string[];
    answer: (value: ReturnType<typeof signed>) => Promise<void>;
  }[] = [];
  const sign = vi.fn(
    (ids: readonly string[]) =>
      new Promise<ReturnType<typeof signed>>((resolve) => {
        calls.push({
          ids,
          answer: (value) =>
            act(async () => {
              resolve(value);
              await Promise.resolve();
            }),
        });
      }),
  );
  return { sign, calls };
}

it("keeps the newest link when an older answer arrives last", async () => {
  const { sign, calls } = heldSigner();
  const { result } = renderHook(() => useSignedLinks(["a"], sign));
  await later(51 * 60_000);
  expect(sign).toHaveBeenCalledTimes(2);
  await calls[1]!.answer(signed(["a"], 2));
  await calls[0]!.answer(signed(["a"], 1));
  expect(result.current.links.get("a")).toBe("https://files.test/a?2");
});

it("forgets files that are no longer shown, and drops their late answers", async () => {
  const { sign, calls } = heldSigner();
  const { result, rerender } = renderHook(
    ({ ids }: { ids: readonly string[] }) => useSignedLinks(ids, sign),
    { initialProps: { ids: ["a", "b"] } },
  );
  await calls[0]!.answer(signed(["a", "b"]));
  expect(result.current.links.size).toBe(2);
  rerender({ ids: ["b", "c"] });
  expect([...result.current.links.keys()]).toEqual(["b"]);
  rerender({ ids: ["b"] });
  await calls[1]!.answer(signed(["c"]));
  expect([...result.current.links.keys()]).toEqual(["b"]);
  // Shown again, it is signed again.
  rerender({ ids: ["a", "b"] });
  expect(calls[2]!.ids).toEqual(["a"]);
});

it("does nothing with an answer that arrives after the page is gone", async () => {
  const { sign, calls } = heldSigner();
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { unmount } = renderHook(() => useSignedLinks(["a"], sign));
  unmount();
  await calls[0]!.answer(signed(["a"]));
  await later(2 * 60_000);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

it("asks for a new link when one does not open, but never in a loop", async () => {
  let round = 0;
  const sign = vi.fn(async (ids: readonly string[]) => signed(ids, ++round));
  const { result } = renderHook(() => useSignedLinks(["a"], sign));
  await later(5 * 60_000);
  act(() => result.current.invalidate("a"));
  await later(0);
  expect(result.current.links.get("a")).toBe("https://files.test/a?2");
  // Only just signed: the next check asks, and the old link stays until then.
  act(() => result.current.invalidate("a"));
  await later(0);
  expect(sign).toHaveBeenCalledTimes(2);
  for (let minute = 0; minute < 10; minute += 1) {
    await later(60_000);
    act(() => result.current.invalidate("a"));
  }
  expect(sign).toHaveBeenCalledTimes(4);
  expect(result.current.links.get("a")).toBe("https://files.test/a?4");
});

it("reuses still-valid links across remounts when given a cacheKey and evicts on invalidate", async () => {
  let round = 0;
  const sign = vi.fn(async (ids: readonly string[]) => signed(ids, ++round));
  const first = renderHook(() => useSignedLinks(["a"], sign, "org-1:cust-1"));
  await later(0);
  expect(first.result.current.links.get("a")).toBe("https://files.test/a?1");
  expect(sign).toHaveBeenCalledTimes(1);
  first.unmount();

  const second = renderHook(() => useSignedLinks(["a"], sign, "org-1:cust-1"));
  await later(0);
  expect(second.result.current.links.get("a")).toBe("https://files.test/a?1");
  expect(sign).toHaveBeenCalledTimes(1);

  await later(2 * 60_000);
  act(() => second.result.current.invalidate("a"));
  await later(0);
  expect(second.result.current.links.get("a")).toBe("https://files.test/a?2");
  expect(sign).toHaveBeenCalledTimes(2);
});

it("schedules no renewal timers when empty and stops retrying permanently failing IDs", async () => {
  const sign = vi.fn(async () => ({ ok: false as const }));
  const empty = renderHook(() => useSignedLinks([], sign));
  expect(vi.getTimerCount()).toBe(0);
  empty.unmount();

  renderHook(() => useSignedLinks(["broken"], sign));
  await later(0);
  expect(sign).toHaveBeenCalledTimes(1);
  for (let minute = 0; minute < 10; minute += 1) await later(61_000);
  // 1 initial call + 4 retries = 5 attempts total (MAX_FAILED = 5), then quiet.
  expect(sign).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(0);
});

it("never renders an expired cached link on remount and re-signs cleanly", async () => {
  let round = 0;
  const sign = vi.fn(async (ids: readonly string[]) => signed(ids, ++round));
  const first = renderHook(() =>
    useSignedLinks(["a"], sign, "org-1:u1:cust-1"),
  );
  await later(0);
  expect(first.result.current.links.get("a")).toBe("https://files.test/a?1");
  first.unmount();

  // Advance past the 50m renewal window while unmounted.
  vi.setSystemTime(Date.now() + 60 * 60_000);
  const held = heldSigner();
  const second = renderHook(() =>
    useSignedLinks(["a"], held.sign, "org-1:u1:cust-1"),
  );
  // Before the new sign finishes, the expired URL must not be exposed.
  expect(second.result.current.links.get("a")).toBeUndefined();
  await held.calls[0]!.answer(signed(["a"], 2));
  expect(second.result.current.links.get("a")).toBe("https://files.test/a?2");
});

it("drops in-flight answers when cacheKey changes mid-flight without poisoning the new scope", async () => {
  const { sign, calls } = heldSigner();
  const { result, rerender } = renderHook(
    ({ key }: { key: string }) => useSignedLinks(["a"], sign, key),
    { initialProps: { key: "org-1:u1:cust-1" } },
  );
  expect(calls).toHaveLength(1);
  rerender({ key: "org-1:u1:cust-2" });
  expect(calls).toHaveLength(2);
  // Old scope resolves late: must not populate or poison the new scope.
  await calls[0]!.answer(signed(["a"], 1));
  expect(result.current.links.get("a")).toBeUndefined();
  await calls[1]!.answer(signed(["a"], 2));
  expect(result.current.links.get("a")).toBe("https://files.test/a?2");
});
