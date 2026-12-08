const PHOTO_UPLOAD_TIMEOUT_MS = 30_000;

/**
 * POSTs a ticket photo to a Convex Storage upload URL and returns its
 * storage id. The caller's signal cancels it; a 30 s stall rejects with a
 * TimeoutError so the upload can be retried instead of hanging.
 */
export async function uploadTicketPhoto(
  url: string,
  image: File,
  signal: AbortSignal,
) {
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
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": image.type },
      body: image,
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Photo upload failed (${response.status})`);
    const { storageId } = (await response.json()) as { storageId: string };
    return storageId;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
