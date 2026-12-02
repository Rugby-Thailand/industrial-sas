import type { StillPhotoEncodeRequest } from "./stillPhotoEncoder";

self.onmessage = async ({
  data: { bitmap, options },
}: MessageEvent<StillPhotoEncodeRequest>) => {
  let canvas: OffscreenCanvas | undefined;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("CANVAS");
    context.drawImage(bitmap, 0, 0);
    self.postMessage(await canvas.convertToBlob(options));
  } catch {
    self.postMessage(null);
  } finally {
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
};
