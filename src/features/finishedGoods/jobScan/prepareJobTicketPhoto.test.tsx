import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  prepareJobTicketPhoto,
  type JobTicketPhotoEvidence,
} from "./prepareJobTicketPhoto";
import { readBarcodeImage } from "../barcodeImage";

vi.mock("../barcodeImage", () => ({
  readBarcodeImage: vi.fn(),
}));
import { prepareLocationImage } from "./prepareLocationImage";

const jpeg = new Blob([new Uint8Array(100)], { type: "image/jpeg" });
const aiJpeg = new Blob([new Uint8Array(40)], { type: "image/jpeg" });
const file = () => new File(["photo"], "ticket.png", { type: "image/png" });
const close = vi.fn();
const drawImage = vi.fn();
const onAiReady = vi.fn(
  async (_image: File, _evidence?: JobTicketPhotoEvidence) => {},
);
let bitmap: { width: number; height: number; close: typeof close };
let encodings: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  type: string | undefined;
  quality: number | undefined;
}[];

beforeEach(() => {
  close.mockReset();
  drawImage.mockReset();
  onAiReady.mockClear();
  vi.mocked(readBarcodeImage)
    .mockReset()
    .mockResolvedValue({
      codes: ["FO12345", "BOX-A"],
      reviewRequired: false,
      attempts: 1,
      elapsedMs: 60,
    });
  encodings = [];
  bitmap = { width: 4032, height: 3024, close };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => bitmap),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type,
    quality,
  ) {
    encodings.push({
      canvas: this,
      width: this.width,
      height: this.height,
      type,
      quality,
    });
    callback(jpeg);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function encodingSizes() {
  return encodings.map(({ type, width, height, quality }) => [
    type,
    width,
    height,
    quality,
  ]);
}

function prepare(signal = new AbortController().signal) {
  return prepareJobTicketPhoto(file(), { signal, onAiReady });
}

it("dispatches a 1280 px JPEG and a barcode-anchored close-up before encoding the 1600 px upload JPEG", async () => {
  vi.mocked(readBarcodeImage).mockResolvedValue({
    codes: ["FO12345", "BOX-A"],
    detailCrop: { x: 0, y: 0.2, width: 1, height: 0.5 },
    reviewRequired: false,
    attempts: 1,
    elapsedMs: 60,
  });
  let finishUpload!: BlobCallback;
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type,
    quality,
  ) {
    encodings.push({
      canvas: this,
      width: this.width,
      height: this.height,
      type,
      quality,
    });
    if (this.width === 1600 && this.height === 1200) {
      expect(onAiReady).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      finishUpload = callback;
    } else {
      callback(aiJpeg);
    }
  });
  const preparing = prepare();
  await waitFor(() => expect(finishUpload).toBeTypeOf("function"));
  const ai = onAiReady.mock.calls[0]![0];
  expect(ai.name).toBe("ticket.jpg");
  expect(ai.type).toBe("image/jpeg");
  expect(ai.size).toBe(40);
  expect(onAiReady.mock.calls[0]?.[1]).toMatchObject({
    codes: ["FO12345", "BOX-A"],
    detailImage: { type: "image/jpeg" },
  });
  expect(encodingSizes()).toEqual([
    ["image/jpeg", 1280, 960, 0.85],
    ["image/jpeg", 1600, 600, 0.85],
    ["image/jpeg", 1600, 1200, 0.85],
  ]);
  expect(drawImage).toHaveBeenNthCalledWith(1, bitmap, 0, 0, 1280, 960);
  expect(drawImage).toHaveBeenNthCalledWith(2, bitmap, 0, 0, 1600, 1200);
  expect(createImageBitmap).toHaveBeenCalledOnce();
  finishUpload(jpeg);
  const stored = await preparing;
  expect(stored).toMatchObject({
    name: "ticket.jpg",
    type: "image/jpeg",
    size: 100,
  });
  expect(encodings.every(({ canvas }) => !canvas.width && !canvas.height)).toBe(
    true,
  );
});

it("does not enlarge small photos and preserves portrait geometry", async () => {
  bitmap.width = 300;
  bitmap.height = 400;
  const stored = await prepare();
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0, 300, 400);
  expect(encodingSizes()).toEqual([["image/jpeg", 300, 400, 0.85]]);
  expect(stored).toBe(onAiReady.mock.calls[0]![0]);
});

it.each([true, false])(
  "reuses the AI JPEG after a failed stored encode only when it fits the upload cap (%s)",
  async (withDetailCrop) => {
    if (withDetailCrop) {
      vi.mocked(readBarcodeImage).mockResolvedValue({
        codes: ["FO12345", "BOX-A"],
        detailCrop: { x: 0, y: 0.2, width: 1, height: 0.5 },
        reviewRequired: false,
        attempts: 1,
        elapsedMs: 60,
      });
    }
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (
      this: HTMLCanvasElement,
      callback,
    ) {
      callback(this.width === 1600 && this.height === 1200 ? null : aiJpeg);
    });
    const stored = await prepare();
    expect(onAiReady).toHaveBeenCalledOnce();
    expect(stored).toBe(
      withDetailCrop ? onAiReady.mock.calls[0]![0] : undefined,
    );
  },
);

it("crops location photos before limiting the AI JPEG to 1280 px", async () => {
  bitmap.width = 4000;
  bitmap.height = 3000;
  const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.25 };
  expect(await prepareLocationImage(file(), { crop })).toMatch(
    /^data:image\/jpeg;base64,/,
  );
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(
    bitmap,
    1000,
    750,
    2000,
    750,
    0,
    0,
    1280,
    480,
  );
  expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledExactlyOnceWith(
    expect.any(Function),
    "image/jpeg",
    0.85,
  );
});

it.each([null, new Blob(["png"], { type: "image/png" })])(
  "rejects failed JPEG encoding instead of renaming or uploading invalid bytes (%s)",
  async (blob) => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(
      (callback) => callback(blob),
    );
    await expect(prepare()).rejects.toThrow("imageUnreadable");
    expect(onAiReady).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(encodings).toHaveLength(0);
  },
);

it("rejects a missing drawing context and still releases the full-size decode", async () => {
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
  await expect(prepare()).rejects.toThrow("imageUnreadable");
  expect(onAiReady).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
});

it("rejects a failed draw rather than storing an empty canvas", async () => {
  drawImage.mockImplementation(() => {
    throw new Error("Cannot draw");
  });
  await expect(prepare()).rejects.toThrow("Cannot draw");
  expect(close).toHaveBeenCalledOnce();
  expect(onAiReady).not.toHaveBeenCalled();
});

it.each([
  [0, 1],
  [1, 0],
])("rejects invalid pixel dimensions (%s × %s)", async (width, height) => {
  bitmap.width = width;
  bitmap.height = height;
  await expect(prepare()).rejects.toThrow("imageSize");
  expect(drawImage).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(onAiReady).not.toHaveBeenCalled();
});

it("continues to downscale valid 48 MP gallery photos", async () => {
  bitmap.width = 8064;
  bitmap.height = 6048;
  await prepare();
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1200);
  expect(onAiReady).toHaveBeenCalledOnce();
});

it("rejects undecodable photos without dispatching AI", async () => {
  vi.mocked(createImageBitmap).mockRejectedValue(
    new Error("Unsupported photo"),
  );
  await expect(prepare()).rejects.toThrow("Unsupported photo");
  expect(onAiReady).not.toHaveBeenCalled();
});

it("does no work for a photo already discarded", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(prepare(controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(createImageBitmap).not.toHaveBeenCalled();
});

it("does not return an upload after cancellation during encoding", async () => {
  let finishUpload!: BlobCallback;
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
  ) {
    if (this.width === 1600) finishUpload = callback;
    else callback(jpeg);
  });
  const controller = new AbortController();
  const preparing = prepare(controller.signal);
  const rejected = expect(preparing).rejects.toMatchObject({
    name: "AbortError",
  });
  await waitFor(() => expect(finishUpload).toBeTypeOf("function"));
  controller.abort();
  finishUpload(jpeg);
  await rejected;
});

it("keeps a larger whole-ticket AI image when barcode inspection is unavailable", async () => {
  vi.mocked(readBarcodeImage).mockRejectedValue(new Error("Unavailable"));
  await prepare();
  expect(drawImage).toHaveBeenNthCalledWith(1, bitmap, 0, 0, 2300, 1725);
  expect(drawImage).toHaveBeenNthCalledWith(2, bitmap, 0, 0, 1600, 1200);
  expect(encodingSizes()).toEqual([
    ["image/jpeg", 2300, 1725, 0.85],
    ["image/jpeg", 1800, 1087, 0.85],
    ["image/jpeg", 1600, 1200, 0.85],
  ]);
  expect(onAiReady.mock.calls[0]?.[1]).toMatchObject({
    codes: [],
    datesImage: { type: "image/jpeg" },
  });
});

it("keeps the AI detail, manufacturing-date, and delivery JPEG crops", async () => {
  vi.mocked(readBarcodeImage).mockResolvedValue({
    codes: ["FO12345"],
    detailCrop: { x: 0, y: 0.2, width: 1, height: 0.5 },
    deliveryCrop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
    reviewRequired: false,
    attempts: 1,
    elapsedMs: 60,
  });
  await prepare();
  expect(encodingSizes()).toEqual([
    ["image/jpeg", 1280, 960, 0.85],
    ["image/jpeg", 1600, 600, 0.85],
    ["image/jpeg", 1800, 1248, 0.85],
    ["image/jpeg", 1550, 1163, 0.85],
    ["image/jpeg", 1600, 1200, 0.85],
  ]);
  expect(drawImage.mock.calls.slice(2)).toEqual([
    [bitmap, 0, 605, 4032, 1512, 0, 0, 1600, 600],
    [bitmap, 101, 333, 2399, 1663, 0, 0, 1800, 1248],
    [bitmap, 2016, 1512, 2016, 1512, 0, 0, 1550, 1163],
  ]);
  expect(onAiReady.mock.calls[0]?.[1]).toMatchObject({
    codes: ["FO12345"],
    detailImage: { type: "image/jpeg" },
    datesImage: { type: "image/jpeg" },
    deliveryImage: { type: "image/jpeg" },
  });
});
