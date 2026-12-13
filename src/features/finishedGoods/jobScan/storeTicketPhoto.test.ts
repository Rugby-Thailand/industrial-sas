import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadLimitError, type UploadAttempt } from "./acquisition";
import { storeTicketPhoto, type TicketUploadPorts } from "./storeTicketPhoto";

const image = new File(["photo-bytes"], "ticket.jpg", { type: "image/jpeg" });
const ok = <T>(value: T) => ({ ok: true as const, requestId: "r", value });
const putIntent = ok({
  status: "pending" as const,
  method: "PUT" as const,
  assetId: "asset-r2",
  uploadUrl: "https://bucket.r2.example/key",
  contentType: "image/jpeg",
});
const stored = ok({ assetId: "asset-r2" });

let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
beforeEach(() => {
  fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function ports(finish: TicketUploadPorts["finish"]) {
  return {
    begin: vi.fn<TicketUploadPorts["begin"]>().mockResolvedValue(putIntent),
    finish: vi.fn(finish),
  };
}
const attempt = (controller = new AbortController()): UploadAttempt => ({
  signal: controller.signal,
});

it("sends the prepared type and size, PUTs, then binds without a storage id", async () => {
  const p = ports(async () => stored);
  const result = await storeTicketPhoto("wh-a", { image }, attempt(), p);
  expect(p.begin).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "wh-a",
    contentType: "image/jpeg",
    size: image.size,
  });
  expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "PUT" });
  expect(p.finish).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "wh-a",
    assetId: "asset-r2",
  });
  expect(result).toEqual(stored.value);
});

it("does not bind a photo discarded during its PUT", async () => {
  const controller = new AbortController();
  fetch.mockImplementationOnce(async () => {
    controller.abort();
    return new Response(null, { status: 200 });
  });
  const p = ports(async () => stored);
  await expect(
    storeTicketPhoto("wh-a", { image }, attempt(controller), p),
  ).resolves.toBeUndefined();
  expect(p.finish).not.toHaveBeenCalled();
});

it("retries only the bind after a lost finish answer", async () => {
  const p = ports(async () => {
    throw new Error("Connection lost");
  });
  const upload = attempt();
  await expect(storeTicketPhoto("wh-a", { image }, upload, p)).rejects.toThrow(
    "Connection lost",
  );
  p.finish.mockResolvedValue(stored);
  await expect(storeTicketPhoto("wh-a", { image }, upload, p)).resolves.toEqual(
    stored.value,
  );
  expect(p.begin).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
  expect(p.finish).toHaveBeenLastCalledWith({
    warehouseId: "wh-a",
    assetId: "asset-r2",
  });
});

it("starts over after the server definitively rejects the upload", async () => {
  const p = ports(async () => ok(null));
  const upload = attempt();
  await expect(
    storeTicketPhoto("wh-a", { image }, upload, p),
  ).resolves.toBeUndefined();
  expect(upload).toEqual({ signal: upload.signal });
});

it("reports the daily limit without uploading", async () => {
  const p = ports(async () => stored);
  p.begin.mockResolvedValue(ok({ status: "limited", retryAt: 1234 }));
  const failure = storeTicketPhoto("wh-a", { image }, attempt(), p);
  await expect(failure).rejects.toBeInstanceOf(UploadLimitError);
  await expect(failure).rejects.toMatchObject({ retryAt: 1234 });
  expect(fetch).not.toHaveBeenCalled();
  expect(p.finish).not.toHaveBeenCalled();
});

it("keeps the Convex Storage POST path: binds the returned storage id", async () => {
  fetch.mockResolvedValue(Response.json({ storageId: "storage-a" }));
  const p = ports(async () => ok({ assetId: "asset-c", url: "https://c/a" }));
  p.begin.mockResolvedValue(
    ok({
      status: "pending",
      method: "POST",
      assetId: "asset-c",
      uploadUrl: "https://convex/upload",
    }),
  );
  await expect(
    storeTicketPhoto("wh-a", { image }, attempt(), p),
  ).resolves.toEqual({
    assetId: "asset-c",
    url: "https://c/a",
  });
  expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "POST" });
  expect(p.finish).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "wh-a",
    assetId: "asset-c",
    storageId: "storage-a",
  });
});

const thumbnail = new File(["thumb"], "ticket-thumb.jpg", {
  type: "image/jpeg",
});
const thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI";
const thumbIntent = ok({
  ...putIntent.value,
  thumb: {
    uploadUrl: "https://bucket.r2.example/key-thumb",
    contentType: "image/jpeg",
  },
});

it("PUTs the photo and its thumbnail in parallel, then binds", async () => {
  const p = ports(async () => stored);
  p.begin.mockResolvedValue(thumbIntent);
  const answers: (() => void)[] = [];
  fetch.mockImplementation(
    () =>
      new Promise((resolve) =>
        answers.push(() => resolve(new Response(null, { status: 200 }))),
      ),
  );
  const storing = storeTicketPhoto(
    "wh-a",
    { image, thumbnail, thumbhash },
    attempt(),
    p,
  );
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(p.begin).toHaveBeenCalledExactlyOnceWith({
    warehouseId: "wh-a",
    contentType: "image/jpeg",
    size: image.size,
    thumbhash,
    thumbContentType: "image/jpeg",
    thumbSize: thumbnail.size,
  });
  expect(fetch.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
    ["https://bucket.r2.example/key", image],
    ["https://bucket.r2.example/key-thumb", thumbnail],
  ]);
  expect(fetch.mock.calls[1]![1]).toMatchObject({
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
  });
  expect(p.finish).not.toHaveBeenCalled();
  for (const answer of answers) answer();
  await expect(storing).resolves.toEqual(stored.value);
  expect(p.finish).toHaveBeenCalledOnce();
});

it("keeps the photo when the thumbnail PUT fails", async () => {
  const p = ports(async () => stored);
  p.begin.mockResolvedValue(thumbIntent);
  fetch.mockImplementation(async (url) =>
    String(url).endsWith("-thumb")
      ? new Response(null, { status: 403 })
      : new Response(null, { status: 200 }),
  );
  await expect(
    storeTicketPhoto("wh-a", { image, thumbnail, thumbhash }, attempt(), p),
  ).resolves.toEqual(stored.value);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(p.finish).toHaveBeenCalledOnce();
});

it("binds after 8 seconds at most when the thumbnail PUT stalls", async () => {
  vi.useFakeTimers();
  try {
    const p = ports(async () => stored);
    p.begin.mockResolvedValue(thumbIntent);
    fetch.mockImplementation((url, init) =>
      String(url).endsWith("-thumb")
        ? new Promise((_, reject) =>
            init?.signal?.addEventListener("abort", () =>
              reject(init.signal!.reason),
            ),
          )
        : Promise.resolve(new Response(null, { status: 200 })),
    );
    const work = storeTicketPhoto(
      "wh-a",
      { image, thumbnail, thumbhash },
      attempt(),
      p,
    );
    await vi.advanceTimersByTimeAsync(7_999);
    expect(p.finish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(work).resolves.toEqual(stored.value);
    expect(p.finish).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("sends a thumbhash alone, and no thumbnail fields without one", async () => {
  const p = ports(async () => stored);
  await storeTicketPhoto("wh-a", { image, thumbhash }, attempt(), p);
  await storeTicketPhoto("wh-a", { image, thumbnail }, attempt(), p);
  const sent = (call: number) => p.begin.mock.calls[call]![0];
  expect(sent(0)).toEqual({
    warehouseId: "wh-a",
    contentType: "image/jpeg",
    size: image.size,
    thumbhash,
  });
  expect(sent(1)).not.toHaveProperty("thumbSize");
  expect(sent(1)).not.toHaveProperty("thumbhash");
  // The intent opened no thumbnail PUT, so only the photo is sent.
  expect(fetch).toHaveBeenCalledTimes(2);
});
