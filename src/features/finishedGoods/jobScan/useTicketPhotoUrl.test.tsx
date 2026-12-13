import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  PHOTO_REFRESH_MARGIN_MS,
  ticketPhotoUrls,
  useTicketPhotoUrl,
} from "./useTicketPhotoUrl";

const workspace = vi.hoisted(() => ({ orgId: "org-a" }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ organization: { id: workspace.orgId } }),
}));

type SignArgs = { warehouseId: string; assetIds: string[] };
const sign = vi.fn();
let version = 0;
function signed({ assetIds }: SignArgs, ttl = 900_000) {
  version += 1;
  return {
    ok: true,
    requestId: "sign",
    value: assetIds.map((assetId) => ({
      assetId,
      url: `https://r2.example/${assetId}?v=${version}`,
      expiresAt: Date.now() + ttl,
    })),
  };
}

beforeEach(() => {
  ticketPhotoUrls.reset();
  workspace.orgId = "org-a";
  version = 0;
  sign.mockReset().mockImplementation(async (args: SignArgs) => signed(args));
  registerTestMutation(fgRefs.signTicketPhotoUrls, sign);
});
afterEach(() => vi.useRealTimers());

type Props = Parameters<typeof useTicketPhotoUrl>[0];
const photo = (initialProps: Props) =>
  renderHook((props: Props) => useTicketPhotoUrl(props), { initialProps });

it("returns a stored Convex URL as is, without signing", async () => {
  const { result } = photo({
    warehouseId: "wh-a",
    imageUrl: "https://convex.example/a.jpg",
  });
  expect(result.current).toMatchObject({
    src: "https://convex.example/a.jpg",
    pending: false,
  });
  act(() => result.current.onError());
  await act(async () => {});
  expect(sign).not.toHaveBeenCalled();
});

it("signs R2 photos of rows that render together in one batched call", async () => {
  const { result } = renderHook(() => [
    useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: "a1" }),
    useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: "a2" }),
    useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: "a1" }),
  ]);
  expect(result.current[0]).toMatchObject({ src: undefined, pending: true });
  await waitFor(() =>
    expect(result.current[1]!.src).toBe("https://r2.example/a2?v=1"),
  );
  expect(result.current[0]!.src).toBe("https://r2.example/a1?v=1");
  expect(result.current[2]!.src).toBe("https://r2.example/a1?v=1");
  expect(sign).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "wh-a",
    assetIds: ["a1", "a2"],
  });

  // A remount reads the cache instead of signing again.
  const again = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  expect(again.result.current.src).toBe("https://r2.example/a1?v=1");
  await act(async () => {});
  expect(sign).toHaveBeenCalledOnce();
});

it("splits more than 50 photos into calls of at most 50", async () => {
  renderHook(() =>
    Array.from({ length: 51 }, (_, i) =>
      useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: `a${i}` }),
    ),
  );
  await waitFor(() => expect(sign).toHaveBeenCalledTimes(2));
  expect(sign.mock.calls.map(([args]) => args.assetIds.length)).toEqual([
    50, 1,
  ]);
});

it("re-signs once after an image error, then stops", async () => {
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=1"),
  );
  act(() => result.current.onError());
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=2"),
  );
  act(() => result.current.onError());
  await act(async () => {});
  expect(sign).toHaveBeenCalledTimes(2);
});

it("falls back to signing when a local preview fails", async () => {
  const { result } = photo({
    warehouseId: "wh-a",
    imageUrl: "blob:preview",
    photoAssetId: "a1",
  });
  expect(result.current.src).toBe("blob:preview");
  act(() => result.current.onError());
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=1"),
  );
  expect(sign).toHaveBeenCalledOnce();
});

it("refreshes a link shortly before it expires", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=1"),
  );
  await act(() =>
    vi.advanceTimersByTimeAsync(900_000 - PHOTO_REFRESH_MARGIN_MS - 1_000),
  );
  expect(sign).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=2"),
  );
  expect(sign).toHaveBeenCalledTimes(2);
});

it("refreshes even when the timer fires while the wall clock lags", async () => {
  vi.useFakeTimers();
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
  // Timers run on a monotonic clock; Date.now() can trail it by a few ms.
  vi.setSystemTime(Date.now() - 5);
  await act(() =>
    vi.advanceTimersByTimeAsync(900_000 - PHOTO_REFRESH_MARGIN_MS),
  );
  expect(sign).toHaveBeenCalledTimes(2);
  expect(result.current.src).toBe("https://r2.example/a1?v=2");
});

it("shows no photo when the server will not sign it", async () => {
  sign.mockResolvedValue({ ok: true, requestId: "sign", value: [] });
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "gone" });
  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.src).toBeUndefined();
});

it("drops cached links when the organization or warehouse changes", async () => {
  const { result, rerender } = photo({
    warehouseId: "wh-a",
    photoAssetId: "a1",
  });
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=1"),
  );
  rerender({ warehouseId: "wh-b", photoAssetId: "a1" });
  expect(result.current).toMatchObject({ src: undefined, pending: true });
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=2"),
  );
  expect(sign).toHaveBeenLastCalledWith({
    warehouseId: "wh-b",
    assetIds: ["a1"],
  });

  workspace.orgId = "org-b";
  rerender({ warehouseId: "wh-b", photoAssetId: "a1" });
  expect(result.current.src).toBeUndefined();
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=3"),
  );
});

it("ignores a signature that arrives after the scope changed", async () => {
  let answer!: (value: unknown) => void;
  sign.mockImplementationOnce(
    () => new Promise((resolve) => (answer = resolve)),
  );
  const { result, rerender } = photo({
    warehouseId: "wh-a",
    photoAssetId: "a1",
  });
  await waitFor(() => expect(sign).toHaveBeenCalledOnce());
  rerender({ warehouseId: "wh-b", photoAssetId: "a1" });
  await waitFor(() =>
    expect(result.current.src).toBe("https://r2.example/a1?v=1"),
  );
  await act(async () =>
    answer(signed({ warehouseId: "wh-a", assetIds: ["a1"] })),
  );
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
});
