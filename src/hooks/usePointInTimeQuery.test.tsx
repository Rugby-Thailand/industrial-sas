import { act, renderHook } from "@testing-library/react";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const convexQuery =
  vi.fn<
    (
      query: FunctionReference<"query">,
      args: Record<string, unknown>,
    ) => Promise<unknown>
  >();
// A new client per test: results are shared per client.
let convexClient = { query: convexQuery };

vi.mock("convex/react", () => ({
  useConvex: () => convexClient,
}));

import { usePointInTimeQuery } from "./usePointInTimeQuery";

type SampleArgs = { readonly warehouseId: string; readonly filter?: string };
type SampleResult = { readonly warehouseId: string; readonly count: number };

const sampleQuery = makeFunctionReference<"query", SampleArgs, SampleResult>(
  "inventory/test:sample",
);
const otherQuery = makeFunctionReference<"query", SampleArgs, SampleResult>(
  "inventory/test:other",
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });
}

beforeEach(() => {
  convexQuery.mockReset();
  convexClient = { query: convexQuery };
  setVisibility("visible");
});

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("usePointInTimeQuery", () => {
  it("skips fetching when args is 'skip' and clears prior data immediately on transition to skip", async () => {
    const first = deferred<SampleResult>();
    convexQuery.mockReturnValueOnce(first.promise);

    const { result, rerender } = renderHook(
      ({ args }: { args: SampleArgs | "skip" }) =>
        usePointInTimeQuery(sampleQuery, args),
      { initialProps: { args: "skip" as SampleArgs | "skip" } },
    );

    expect(convexQuery).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeUndefined();

    act(() => {
      result.current.refresh();
    });
    expect(convexQuery).not.toHaveBeenCalled();

    rerender({ args: { warehouseId: "wh-1" } });
    expect(result.current.loading).toBe(true);
    expect(convexQuery).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ warehouseId: "wh-1", count: 4 });
      await first.promise;
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 4 });
    expect(result.current.loading).toBe(false);

    rerender({ args: "skip" });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeUndefined();
  });

  it("fetches once for equivalent serialized args even across object identity or key-order changes", async () => {
    convexQuery.mockResolvedValue({ warehouseId: "wh-1", count: 10 });

    const { result, rerender } = renderHook(
      ({ args }: { args: SampleArgs }) =>
        usePointInTimeQuery(sampleQuery, args),
      { initialProps: { args: { warehouseId: "wh-1", filter: "late" } } },
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 10 });
    expect(convexQuery).toHaveBeenCalledTimes(1);

    rerender({ args: { filter: "late", warehouseId: "wh-1" } });
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 10 });
  });

  it("clears previous data immediately when args or query changes and ignores stale in-flight promises", async () => {
    const wh1 = deferred<SampleResult>();
    const wh2 = deferred<SampleResult>();
    const other = deferred<SampleResult>();
    convexQuery
      .mockReturnValueOnce(wh1.promise)
      .mockReturnValueOnce(wh2.promise)
      .mockReturnValueOnce(other.promise);

    const { result, rerender } = renderHook(
      ({
        query,
        args,
      }: {
        query: FunctionReference<"query", "public", SampleArgs, SampleResult>;
        args: SampleArgs;
      }) => usePointInTimeQuery(query, args),
      {
        initialProps: {
          query: sampleQuery,
          args: { warehouseId: "wh-1" },
        },
      },
    );

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();

    // Switch warehouse while wh-1 is still in flight.
    rerender({ query: sampleQuery, args: { warehouseId: "wh-2" } });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();

    // Stale wh-1 resolves late — must be ignored.
    await act(async () => {
      wh1.resolve({ warehouseId: "wh-1", count: 99 });
      await wh1.promise;
    });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);

    // Current wh-2 resolves.
    await act(async () => {
      wh2.resolve({ warehouseId: "wh-2", count: 7 });
      await wh2.promise;
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-2", count: 7 });
    expect(result.current.loading).toBe(false);

    // Switching query ref immediately clears data.
    rerender({ query: otherQuery, args: { warehouseId: "wh-2" } });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);

    await act(async () => {
      other.resolve({ warehouseId: "wh-2", count: 3 });
      await other.promise;
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-2", count: 3 });
  });

  it("ignores in-flight promises that resolve or reject after unmount", async () => {
    const pending = deferred<SampleResult>();
    convexQuery.mockReturnValueOnce(pending.promise);

    const { unmount } = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );
    unmount();

    await act(async () => {
      pending.resolve({ warehouseId: "wh-1", count: 1 });
      await pending.promise;
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);
  });

  it("preserves last data during a manual refresh for the same args and supersedes older refreshes", async () => {
    const initial = deferred<SampleResult>();
    const refreshOne = deferred<SampleResult>();
    const refreshTwo = deferred<SampleResult>();
    convexQuery
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(refreshOne.promise)
      .mockReturnValueOnce(refreshTwo.promise);

    const { result } = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );

    await act(async () => {
      initial.resolve({ warehouseId: "wh-1", count: 1 });
      await initial.promise;
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 1 });

    // Start first manual refresh — data stays visible without flashing blank.
    act(() => {
      result.current.refresh();
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 1 });
    expect(result.current.loading).toBe(false);

    // Start second manual refresh before first finishes.
    act(() => {
      result.current.refresh();
    });

    await act(async () => {
      refreshOne.resolve({ warehouseId: "wh-1", count: 2 });
      await refreshOne.promise;
    });
    // First refresh was superseded by second.
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 1 });

    await act(async () => {
      refreshTwo.resolve({ warehouseId: "wh-1", count: 3 });
      await refreshTwo.promise;
    });
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 3 });
  });

  it("exposes query errors cleanly and resets error on manual retry", async () => {
    const failure = new Error("Network down");
    const retry = deferred<SampleResult>();
    convexQuery
      .mockRejectedValueOnce(failure)
      .mockReturnValueOnce(retry.promise);

    const { result } = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);

    act(() => {
      result.current.refresh();
    });
    expect(result.current.error).toBeUndefined();
    expect(result.current.loading).toBe(true);

    await act(async () => {
      retry.resolve({ warehouseId: "wh-1", count: 5 });
      await retry.promise;
    });
    expect(result.current.error).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual({ warehouseId: "wh-1", count: 5 });
  });

  it("polls on refreshIntervalMs only while visible and refreshes on visibility/focus only when stale", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));

    let counter = 0;
    convexQuery.mockImplementation(async () => ({
      warehouseId: "wh-1",
      count: ++counter,
    }));

    const { result } = renderHook(() =>
      usePointInTimeQuery(
        sampleQuery,
        { warehouseId: "wh-1" },
        { refreshIntervalMs: 60_000 },
      ),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(result.current.data?.count).toBe(1);

    // Visible tick at 60s polls once and preserves data during refresh.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(result.current.data?.count).toBe(2);

    // Focusing after only 10s (not stale) must not refetch.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);

    // Hide the tab for 3 minutes: interval ticks must not query while hidden.
    setVisibility("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);

    // Return to visible: now stale (>60s), so visibilitychange triggers one refresh.
    // A subsequent focus event while that refresh is still in flight is deduplicated.
    const returnRefresh = deferred<SampleResult>();
    convexQuery.mockReturnValueOnce(returnRefresh.promise);

    setVisibility("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    expect(convexQuery).toHaveBeenCalledTimes(3);
    // Data from previous snapshot stays intact during background refresh.
    expect(result.current.data?.count).toBe(2);

    await act(async () => {
      returnRefresh.resolve({ warehouseId: "wh-1", count: 3 });
      await returnRefresh.promise;
    });
    expect(result.current.data?.count).toBe(3);
  });

  it("supports one-shot staleAfterMs without periodic polling", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));

    let counter = 0;
    convexQuery.mockImplementation(async () => ({
      warehouseId: "wh-1",
      count: ++counter,
    }));

    const { result } = renderHook(() =>
      usePointInTimeQuery(
        sampleQuery,
        { warehouseId: "wh-1" },
        { staleAfterMs: 30_000 },
      ),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);

    // Advancing 5 minutes without focus/visibility events triggers zero polls.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);

    // Focusing after >30s triggers a refresh.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(result.current.data?.count).toBe(2);
  });

  it("shares one in-flight request between mounts of the same query and args", async () => {
    const pending = deferred<SampleResult>();
    convexQuery.mockReturnValueOnce(pending.promise);

    const first = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );
    const second = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );
    expect(convexQuery).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ warehouseId: "wh-1", count: 1 });
      await pending.promise;
    });
    expect(first.result.current.data).toEqual({
      warehouseId: "wh-1",
      count: 1,
    });
    expect(second.result.current.data).toEqual({
      warehouseId: "wh-1",
      count: 1,
    });

    // Without shareResultMs a settled answer is not reused.
    convexQuery.mockResolvedValueOnce({ warehouseId: "wh-1", count: 2 });
    const third = renderHook(() =>
      usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(third.result.current.data?.count).toBe(2);
  });

  it("reuses a shared result within shareResultMs, per client, and never for a manual refresh", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
    let counter = 0;
    convexQuery.mockImplementation(async () => ({
      warehouseId: "wh-1",
      count: ++counter,
    }));
    const options = { shareResultMs: 60_000 };
    const mount = () =>
      renderHook(() =>
        usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }, options),
      );

    const first = mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(first.result.current.data?.count).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    const second = mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(second.result.current.data?.count).toBe(1);

    // Another client (a new identity) asks the server itself.
    convexClient = { query: convexQuery };
    const otherClient = mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(otherClient.result.current.data?.count).toBe(2);
    otherClient.unmount();

    await act(async () => {
      second.result.current.refresh();
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(3);
    expect(second.result.current.data?.count).toBe(3);

    // A mount once the shared answer is older than shareResultMs asks again.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    const late = mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(4);
    expect(late.result.current.data?.count).toBe(4);
  });

  it("polls once per interval for every mount that shares a result", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
    let counter = 0;
    convexQuery.mockImplementation(async () => ({
      warehouseId: "wh-1",
      count: ++counter,
    }));
    const options = {
      refreshIntervalMs: 300_000,
      staleAfterMs: 60_000,
      shareResultMs: 60_000,
    };
    const mounts = [0, 1, 2, 3, 4].map(() =>
      renderHook(() =>
        usePointInTimeQuery(sampleQuery, { warehouseId: "wh-1" }, options),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);

    // Focus within a minute of the answer: nothing to refresh.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(1);

    // Focus after a minute: one refresh for all five mounts.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    for (const mount of mounts)
      expect(mount.result.current.data?.count).toBe(2);

    // The five-minute poll asks once for all five mounts.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(230_000);
    });
    expect(convexQuery).toHaveBeenCalledTimes(3);
    for (const mount of mounts)
      expect(mount.result.current.data?.count).toBe(3);
  });
});
