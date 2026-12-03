export const STILL_PHOTO_JPEG_TYPE = "image/jpeg";

export function isJpegBlob(value: unknown): value is Blob {
  return (
    value instanceof Blob &&
    value.type === STILL_PHOTO_JPEG_TYPE &&
    value.size > 0
  );
}

export type StillPhotoEncodeRequest = {
  bitmap: ImageBitmap;
  options: ImageEncodeOptions;
};

/** One encoder per open camera, with one outstanding frame at a time. */
export function openStillPhotoEncoder() {
  if (
    typeof Worker !== "function" ||
    typeof OffscreenCanvas !== "function" ||
    typeof createImageBitmap !== "function"
  )
    return null;

  let worker: Worker;
  try {
    worker = new Worker(
      new URL("./stillPhotoEncoder.worker.ts", import.meta.url),
      {
        type: "module",
      },
    );
  } catch {
    return null;
  }

  let closed = false;
  let finish: ((blob: Blob | null) => void) | undefined;

  function close() {
    if (closed) return;
    closed = true;
    worker.terminate();
    finish?.(null);
  }

  worker.onmessage = ({ data }) => {
    if (isJpegBlob(data)) finish?.(data);
    else close();
  };
  worker.onmessageerror = close;
  worker.onerror = (event) => {
    event.preventDefault();
    close();
  };

  function encode(canvas: HTMLCanvasElement, options: ImageEncodeOptions) {
    if (closed) return Promise.resolve(null);
    return new Promise<Blob | null>((resolve) => {
      // Give a stalled worker a bounded window before using the canvas fallback.
      const timeout = setTimeout(close, 500);
      finish = (blob) => {
        clearTimeout(timeout);
        finish = undefined;
        resolve(blob);
      };
      const send = (bitmap: ImageBitmap) => {
        if (closed) {
          bitmap.close();
          return;
        }
        try {
          worker.postMessage(
            { bitmap, options } satisfies StillPhotoEncodeRequest,
            [bitmap],
          );
        } catch {
          bitmap.close();
          close();
        }
      };
      try {
        void createImageBitmap(canvas).then(send, close);
      } catch {
        close();
      }
    });
  }

  return { encode, close };
}
