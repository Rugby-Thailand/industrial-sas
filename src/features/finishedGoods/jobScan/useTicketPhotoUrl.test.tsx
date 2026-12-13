import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { ticketPhotoUrls, useTicketPhotoUrl } from "./useTicketPhotoUrl";

const workspace = vi.hoisted(() => ({ orgId: "org-a" }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ organization: { id: workspace.orgId } }),
}));

type SignArgs = { warehouseId: string; assetIds: string[] };
const sign = vi.fn();
let version = 0;
function signed({ assetIds }: SignArgs, ttl = 3_600_000) {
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
const MINUTE = 60_000;
/** With fake timers: advance the clock and let sign calls settle. */
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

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

it("keeps a link on screen past its expiry without signing again", async () => {
  vi.useFakeTimers();
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
  await tick(60 * MINUTE - 1);
  const cached = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(cached.result.current.src).toBe("https://r2.example/a1?v=1");
  await tick(1);
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
  expect(sign).toHaveBeenCalledOnce();

  // A row that mounts after the link expired signs a new one.
  const later = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(later.result.current.src).toBe("https://r2.example/a1?v=2");
  expect(sign).toHaveBeenCalledTimes(2);
});

it("signs once when the device clock runs ahead of the server", async () => {
  vi.useFakeTimers();
  sign.mockImplementation(async (args: SignArgs) => signed(args, -20 * MINUTE));
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  await tick(5 * MINUTE);
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
  expect(sign).toHaveBeenCalledOnce();
});

it("re-signs once per link after an image error", async () => {
  vi.useFakeTimers();
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  await tick(MINUTE);
  act(() => result.current.onError());
  await tick();
  expect(result.current.src).toBe("https://r2.example/a1?v=2");
  expect(sign).toHaveBeenCalledTimes(2);

  // The new link gets its own retry; this one returns the same link.
  sign.mockImplementation(async (args: SignArgs) => ({
    ...signed(args),
    value: [{ assetId: "a1", url: "https://r2.example/a1?v=2", expiresAt: 0 }],
  }));
  await tick(MINUTE);
  act(() => result.current.onError());
  await tick();
  expect(sign).toHaveBeenCalledTimes(3);
  expect(result.current.src).toBe("https://r2.example/a1?v=2");

  // That link already had its retry.
  await tick(MINUTE);
  act(() => result.current.onError());
  await tick();
  expect(sign).toHaveBeenCalledTimes(3);
});

it("signs a photo at most once a minute, even after image errors", async () => {
  vi.useFakeTimers();
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  act(() => result.current.onError());
  await tick(MINUTE - 1);
  act(() => result.current.onError());
  await tick();
  expect(sign).toHaveBeenCalledOnce();
  await tick(1);
  act(() => result.current.onError());
  await tick();
  expect(sign).toHaveBeenCalledTimes(2);
  expect(result.current.src).toBe("https://r2.example/a1?v=2");
});

it.each([
  ["rejects", () => sign.mockRejectedValueOnce(new Error("offline"))],
  [
    "returns ok:false",
    () =>
      sign.mockResolvedValueOnce({
        ok: false,
        requestId: "sign",
        error: { code: "FORBIDDEN" },
      }),
  ],
])("tries again on a later mount when the sign call %s", async (_, fail) => {
  vi.useFakeTimers();
  fail();
  const first = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(first.result.current).toMatchObject({
    src: undefined,
    pending: false,
  });
  first.unmount();

  // Too soon after the failed call.
  photo({ warehouseId: "wh-a", photoAssetId: "a1" }).unmount();
  await tick();
  expect(sign).toHaveBeenCalledOnce();

  await tick(MINUTE);
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(result.current.src).toBe("https://r2.example/a1?v=1");
  expect(sign).toHaveBeenCalledTimes(2);
});

it("shows no photo when the server will not sign it", async () => {
  vi.useFakeTimers();
  sign.mockResolvedValue({ ok: true, requestId: "sign", value: [] });
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "gone" });
  await tick();
  expect(result.current).toMatchObject({ src: undefined, pending: false });
  act(() => result.current.onError());
  await tick(20 * MINUTE);
  photo({ warehouseId: "wh-a", photoAssetId: "gone" });
  await tick();
  expect(sign).toHaveBeenCalledOnce();
});

it("retries a failing photo automatically only once; a later mount tries again", async () => {
  vi.useFakeTimers();
  sign.mockResolvedValue({ ok: false, requestId: "sign", error: "down" });
  const { result } = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  await tick(MINUTE);
  await tick(5 * MINUTE);
  expect(sign).toHaveBeenCalledTimes(2);
  expect(result.current).toMatchObject({ src: undefined, pending: false });

  sign.mockImplementation(async (args: SignArgs) => signed(args));
  const again = photo({ warehouseId: "wh-a", photoAssetId: "a1" });
  await tick();
  expect(sign).toHaveBeenCalledTimes(3);
  expect(again.result.current.src).toBe("https://r2.example/a1?v=1");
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

it("returns the signed thumbnail beside the full photo when the photo has one", async () => {
  sign.mockImplementation(async (args: SignArgs) => {
    const answer = signed(args);
    return {
      ...answer,
      value: answer.value.map((link) =>
        link.assetId === "a1"
          ? { ...link, thumbUrl: `${link.url}&thumb` }
          : link,
      ),
    };
  });
  const { result } = renderHook(() => [
    useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: "a1" }),
    useTicketPhotoUrl({ warehouseId: "wh-a", photoAssetId: "a2" }),
  ]);
  await waitFor(() => expect(result.current[0]!.src).toBeDefined());
  expect(result.current[0]).toMatchObject({
    src: "https://r2.example/a1?v=1",
    thumbSrc: "https://r2.example/a1?v=1&thumb",
  });
  expect(result.current[1]!.src).toBe("https://r2.example/a2?v=1");
  expect(result.current[1]!.thumbSrc).toBeUndefined();
});
