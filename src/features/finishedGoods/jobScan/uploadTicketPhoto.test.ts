import { afterEach, expect, it, vi } from "vitest";
import { uploadTicketPhoto } from "./uploadTicketPhoto";

const image = new File(["photo"], "ticket.jpg", { type: "image/jpeg" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("PUTs the raw file with exactly the signed Content-Type and reads no body", async () => {
  const response = new Response(null, { status: 200 });
  const json = vi.spyOn(response, "json");
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  const result = await uploadTicketPhoto(
    {
      method: "PUT",
      uploadUrl: "https://bucket.r2.example/key?X-Amz-Signature=s",
      contentType: "image/jpeg",
    },
    image,
    new AbortController().signal,
  );
  expect(result).toBeUndefined();
  expect(json).not.toHaveBeenCalled();
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("https://bucket.r2.example/key?X-Amz-Signature=s");
  expect(init).toMatchObject({
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: image,
  });
  expect(Object.keys(init!.headers as object)).toEqual(["Content-Type"]);
});

it("rejects a refused PUT so the upload can be retried", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(null, { status: 403 })),
  );
  await expect(
    uploadTicketPhoto(
      { method: "PUT", uploadUrl: "https://r2", contentType: "image/jpeg" },
      image,
      new AbortController().signal,
    ),
  ).rejects.toThrow("Photo upload failed (403)");
});

it("still POSTs to Convex Storage and returns its storage id", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ storageId: "storage-a" }));
  vi.stubGlobal("fetch", fetch);
  await expect(
    uploadTicketPhoto(
      { method: "POST", uploadUrl: "https://convex/upload" },
      image,
      new AbortController().signal,
    ),
  ).resolves.toBe("storage-a");
  expect(fetch.mock.calls[0]![1]).toMatchObject({
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: image,
  });
});

it("times out a stalled PUT after 30 seconds and honours the caller's abort", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener("abort", () =>
            reject(init.signal!.reason),
          ),
        ),
    ),
  );
  const target = {
    method: "PUT",
    uploadUrl: "https://r2",
    contentType: "image/jpeg",
  } as const;
  const stalled = uploadTicketPhoto(
    target,
    image,
    new AbortController().signal,
  );
  const timedOut = expect(stalled).rejects.toMatchObject({
    name: "TimeoutError",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await timedOut;

  const caller = new AbortController();
  const cancelled = uploadTicketPhoto(target, image, caller.signal);
  caller.abort(new Error("discarded"));
  await expect(cancelled).rejects.toThrow("discarded");
});
