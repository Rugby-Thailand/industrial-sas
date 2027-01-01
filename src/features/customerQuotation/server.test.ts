import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["NEXT_PUBLIC_CONVEX_URL"] = "https://one.convex.cloud";
  delete process.env["NEXT_PUBLIC_CONVEX_SITE_URL"];
});

import { fetchFile } from "./server";

describe("fetchFile", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("stops waiting when the connection hangs before headers arrive", async () => {
    let aborted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      ),
    );
    const pending = fetchFile("code", 1, 1000, 0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: false, code: "FAILED" });
    expect(aborted).toBe(true);
  });

  it("stops waiting when the file stands still half-way", async () => {
    vi.stubGlobal(
      "fetch",
      // As a browser does, stopping the call breaks off its body too.
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            init?.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    const pending = fetchFile("code", 1, 1000, 0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: false, code: "FAILED" });
  });

  it("finishes a slow file that keeps making progress past one idle window", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(body, {
            status: 200,
            headers: { "content-type": "application/pdf" },
          }),
      ),
    );
    const pending = fetchFile("code", 1, 1000, 0);
    // Four chunks 15 s apart = 60 s total, each within the idle limit.
    for (const byte of [0x25, 0x50, 0x44, 0x46]) {
      await vi.advanceTimersByTimeAsync(15_000);
      controller.enqueue(new Uint8Array([byte]));
    }
    controller.close();
    const result = await pending;
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(await result.blob.text()).toBe("%PDF");
      expect(result.blob.type).toBe("application/pdf");
    }
  });
});
