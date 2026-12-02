import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "../support/fixtures";

// Vite verification cannot prove Next's worker bundling or production headers.
test("compiled still-photo encoder worker loads under deployment headers and returns a valid JPEG", async ({
  page,
}) => {
  const files = readdirSync(".next/static/chunks").filter((name) =>
    name.endsWith(".js"),
  );
  const sources = files.map((name) => ({
    name,
    source: readFileSync(`.next/static/chunks/${name}`, "utf8"),
  }));
  const chunkByPath = new Map(
    sources.map(({ name, source }) => [`static/chunks/${name}`, source]),
  );
  // Read the complete chunk list emitted for this worker's factory. Next 16.4
  // separates runtime registration from the runtime implementation, so every
  // chunk in the factory must be passed to the Turbopack worker bootstrap.
  const entry = sources
    .flatMap(({ source }) =>
      [
        ...source.matchAll(
          /\.f\("(static\/chunks\/turbopack-worker-[^"]+\.js)",(\[[^\]]*\])\)/g,
        ),
      ].map((match) => ({
        bootstrap: match[1]!,
        chunks: JSON.parse(match[2]!) as string[],
      })),
    )
    .find(({ chunks }) =>
      chunks.some((chunk) => {
        const source = chunkByPath.get(chunk);
        return (
          source?.includes("OffscreenCanvas") &&
          source.includes("convertToBlob")
        );
      }),
    );
  expect(entry, "compiled still-photo encoder worker factory").toBeDefined();

  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const response = await page.goto("/en/sign-in");
  expect(response?.status()).toBe(200);
  expect(response?.headers()["content-security-policy-report-only"]).toContain(
    "worker-src 'self' blob:",
  );
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");

  const result = await page.evaluate(
    async ({ bootstrap, chunks }) => {
      const params = encodeURIComponent(
        JSON.stringify([chunks, "", "/_next/", "", ""]),
      );
      const worker = new Worker(`/_next/${bootstrap}?params=${params}`);
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 48;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#164e63";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#f8fafc";
      context.fillRect(8, 8, 48, 32);
      const bitmap = await createImageBitmap(canvas);

      const message = await new Promise<
        | { ok: true; blob: Blob; transferredWidth: number }
        | { ok: false; error: string }
      >((resolve) => {
        const timeout = setTimeout(() => {
          worker.terminate();
          resolve({ ok: false, error: "timeout" });
        }, 10_000);
        worker.onmessage = (event) => {
          clearTimeout(timeout);
          worker.terminate();
          if (event.data instanceof Blob) {
            resolve({
              ok: true,
              blob: event.data,
              transferredWidth: bitmap.width,
            });
          } else {
            resolve({ ok: false, error: "non-blob" });
          }
        };
        worker.onmessageerror = () => {
          clearTimeout(timeout);
          worker.terminate();
          resolve({ ok: false, error: "messageerror" });
        };
        worker.onerror = (event) => {
          clearTimeout(timeout);
          worker.terminate();
          resolve({ ok: false, error: event.message || "worker-error" });
        };
        worker.postMessage(
          { bitmap, options: { type: "image/jpeg", quality: 0.9 } },
          [bitmap],
        );
      });

      if (!message.ok) return message;
      const bytes = new Uint8Array(await message.blob.arrayBuffer());
      const decoded = await createImageBitmap(message.blob);
      const decodedWidth = decoded.width;
      const decodedHeight = decoded.height;
      decoded.close();
      return {
        ok: true as const,
        type: message.blob.type,
        size: message.blob.size,
        magic: [...bytes.slice(0, 3)],
        transferredWidth: message.transferredWidth,
        decodedWidth,
        decodedHeight,
      };
    },
    {
      bootstrap: entry!.bootstrap,
      // Match the emitted worker factory's reversal before bootstrap loading.
      chunks: entry!.chunks.map((path) => `/_next/${path}`).reverse(),
    },
  );

  expect(pageErrors).toEqual([]);
  expect(result).toMatchObject({
    ok: true,
    type: "image/jpeg",
    magic: [0xff, 0xd8, 0xff],
    transferredWidth: 0,
    decodedWidth: 64,
    decodedHeight: 48,
  });
  if (result.ok) expect(result.size).toBeGreaterThan(0);
});
