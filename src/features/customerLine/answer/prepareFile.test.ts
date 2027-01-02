import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_LIMITS } from "../../../../convex/model/customerLine/chats";
import { prepareFile } from "./prepareFile";

const MB = 1024 * 1024;
const file = (type: string, size: number, name = "a") => {
  const made = new File(["x"], name, { type });
  Object.defineProperty(made, "size", { value: size });
  return made;
};
/** What the canvas of the browser makes of a photo, by its longest side. */
function canvas(bytes: (side: number, quality: number) => number) {
  const drawn: number[] = [];
  vi.stubGlobal("createImageBitmap", async () => ({
    width: 8_000,
    height: 4_000,
    close: () => undefined,
  }));
  vi.stubGlobal("document", {
    createElement: () => {
      const element = {
        width: 0,
        height: 0,
        getContext: () => ({
          fillRect: () => undefined,
          drawImage: () => drawn.push(element.width),
        }),
        toBlob: (done: (blob: Blob) => void, type: string, quality: number) => {
          const size = bytes(element.width, quality);
          done(new Blob([new Uint8Array(size)], { type }));
        },
      };
      return element;
    },
  });
  return drawn;
}
afterEach(() => vi.unstubAllGlobals());

describe("a file for an answer", () => {
  it("leaves a PDF and a small photo as they are", async () => {
    const pdf = file("application/pdf", 2 * MB);
    const photo = file("image/png", 200_000);
    await expect(prepareFile(pdf)).resolves.toEqual({ file: pdf });
    await expect(prepareFile(photo)).resolves.toEqual({ file: photo });
  });

  it.each([
    ["a PDF that is too large", "application/pdf", 16 * MB, "FILE_TOO_LARGE"],
    ["a table", "text/csv", 10, "INVALID_FILE"],
    ["a video", "video/mp4", 10, "INVALID_FILE"],
  ])("refuses %s", async (_what, type, size, code) => {
    await expect(prepareFile(file(type, size))).resolves.toEqual({ code });
  });

  it("gives a photo over 1 MB a smaller copy to show in the chat", async () => {
    canvas(() => 300_000);
    const photo = file("image/jpeg", 3 * MB, "box.jpeg");
    const ready = await prepareFile(photo);
    expect(ready).toMatchObject({
      file: photo,
      preview: { name: "box.jpg", type: "image/jpeg", size: 300_000 },
    });
  });

  it("makes a JPEG of a photo that LINE cannot show or that is too large", async () => {
    const drawn = canvas((side, quality) =>
      side > 2_000 ? (quality > 0.8 ? CHAT_LIMITS.photoBytes + 1 : MB) : 100,
    );
    const ready = await prepareFile(file("image/webp", 20 * MB, "box.webp"));
    expect(ready).toMatchObject({
      file: { name: "box.jpg", type: "image/jpeg" },
    });
    expect(drawn[0]).toBeLessThanOrEqual(4_096);
  });

  it.each([
    ["itself", 20 * MB, () => CHAT_LIMITS.photoBytes + 1],
    ["with its smaller copy", 3 * MB, () => CHAT_LIMITS.previewBytes + 1],
  ])("says that a photo is too large %s", async (_what, size, bytes) => {
    canvas(bytes);
    await expect(prepareFile(file("image/jpeg", size))).resolves.toEqual({
      code: "PHOTO_TOO_LARGE",
    });
  });

  it("says so when the browser cannot read a photo", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("no HEIC here");
    });
    await expect(prepareFile(file("image/heic", 10))).resolves.toEqual({
      code: "INVALID_FILE",
    });
  });
});
