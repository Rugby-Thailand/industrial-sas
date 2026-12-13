const PHOTO_UPLOAD_TIMEOUT_MS = 30_000;

/** Where `beginTicketUpload` told the browser to send the photo. */
export type TicketUploadTarget =
  | { readonly method: "POST"; readonly uploadUrl: string }
  | {
      readonly method: "PUT";
      readonly uploadUrl: string;
      readonly contentType: string;
    };

/**
 * Sends a ticket photo to its upload target. POST goes to a Convex Storage
 * upload URL and returns the storage id. PUT goes to a presigned R2 URL with
 * exactly the signed Content-Type and returns nothing; its body is not read.
 * The caller's signal cancels it; a 30 s stall rejects with a TimeoutError so
 * the upload can be retried instead of hanging.
 */
export async function uploadTicketPhoto(
  target: TicketUploadTarget,
  image: File,
  signal: AbortSignal,
): Promise<string | undefined> {
  // Some supported browsers lack AbortSignal.any() or .timeout().
  signal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("Photo upload timed out", "TimeoutError"),
      ),
    PHOTO_UPLOAD_TIMEOUT_MS,
  );
  try {
    const response = await fetch(target.uploadUrl, {
      method: target.method,
      headers: {
        "Content-Type":
          target.method === "PUT" ? target.contentType : image.type,
      },
      body: image,
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Photo upload failed (${response.status})`);
    if (target.method === "PUT") return undefined;
    const { storageId } = (await response.json()) as { storageId: string };
    return storageId;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
