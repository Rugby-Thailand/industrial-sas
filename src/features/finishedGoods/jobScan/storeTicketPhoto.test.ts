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
const stored = ok({ assetId: "asset-r2", url: "https://signed.example/a" });
const verifying = ok({ status: "verifying" as const });

let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
beforeEach(() => {
  fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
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
  const result = await storeTicketPhoto("wh-a", image, attempt(), p);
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
  expect(result).toEqual({ ...stored.value, signed: true });
});

it("polls while the R2 object is verifying, backing off, until it is stored", async () => {
  vi.useFakeTimers();
  const p = ports(async () => verifying);
  p.finish
    .mockResolvedValueOnce(verifying)
    .mockResolvedValueOnce(verifying)
    .mockResolvedValueOnce(verifying)
    .mockResolvedValueOnce(stored);
  const work = storeTicketPhoto("wh-a", image, attempt(), p);
  await vi.advanceTimersByTimeAsync(0);
  expect(p.finish).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(p.finish).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(799);
  expect(p.finish).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(p.finish).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1600);
  await expect(work).resolves.toEqual({ ...stored.value, signed: true });
  expect(p.finish).toHaveBeenCalledTimes(4);
  expect(fetch).toHaveBeenCalledOnce();
});

it("stops polling as soon as the photo is discarded", async () => {
  vi.useFakeTimers();
  const p = ports(async () => verifying);
  const controller = new AbortController();
  const work = storeTicketPhoto("wh-a", image, attempt(controller), p);
  await vi.advanceTimersByTimeAsync(0);
  expect(p.finish).toHaveBeenCalledTimes(1);
  controller.abort();
  await expect(work).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(p.finish).toHaveBeenCalledTimes(1);
});

it("gives up after about 15 seconds of verifying; the retry binds without uploading again", async () => {
  vi.useFakeTimers();
  const p = ports(async () => verifying);
  const upload = attempt();
  const work = storeTicketPhoto("wh-a", image, upload, p);
  const failed = expect(work).rejects.toThrow("Photo verification timed out");
  await vi.advanceTimersByTimeAsync(16_000);
  await failed;
  const polls = p.finish.mock.calls.length;
  expect(polls).toBeGreaterThan(4);
  expect(polls).toBeLessThan(12);
  expect(upload).toMatchObject({ assetId: "asset-r2", uploaded: true });

  p.finish.mockResolvedValue(stored);
  await expect(storeTicketPhoto("wh-a", image, upload, p)).resolves.toEqual({
    ...stored.value,
    signed: true,
  });
  expect(p.begin).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

it("retries only the bind after a lost finish answer", async () => {
  const p = ports(async () => {
    throw new Error("Connection lost");
  });
  const upload = attempt();
  await expect(storeTicketPhoto("wh-a", image, upload, p)).rejects.toThrow(
    "Connection lost",
  );
  p.finish.mockResolvedValue(stored);
  await expect(storeTicketPhoto("wh-a", image, upload, p)).resolves.toEqual({
    ...stored.value,
    signed: true,
  });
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
    storeTicketPhoto("wh-a", image, upload, p),
  ).resolves.toBeUndefined();
  expect(upload).toEqual({ signal: upload.signal });
});

it("reports the daily limit without uploading", async () => {
  const p = ports(async () => stored);
  p.begin.mockResolvedValue(ok({ status: "limited", retryAt: 1234 }));
  const failure = storeTicketPhoto("wh-a", image, attempt(), p);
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
  await expect(storeTicketPhoto("wh-a", image, attempt(), p)).resolves.toEqual({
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
