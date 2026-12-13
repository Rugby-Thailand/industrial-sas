const PHOTO_UPLOAD_TIMEOUT_MS = 30_000;
/** An optional thumbnail must not hold up Save for long. */
export const THUMBNAIL_UPLOAD_TIMEOUT_MS = 8_000;

/** Where `beginTicketUpload` told the browser to send the photo. */
type TicketUploadTarget = {
  readonly method: "PUT";
  readonly uploadUrl: string;
  readonly contentType: string;
};

/**
 * PUT the raw file with its signed Content-Type. R2 returns no storage receipt.
 * The caller's signal cancels it; a stall (30 s by default) rejects with a
 * TimeoutError so the upload can be retried instead of hanging.
 */
export async function uploadTicketPhoto(
  target: TicketUploadTarget,
  image: File,
  signal: AbortSignal,
  timeoutMs = PHOTO_UPLOAD_TIMEOUT_MS,
): Promise<void> {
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
    timeoutMs,
  );
  try {
    const response = await fetch(target.uploadUrl, {
      method: target.method,
      headers: { "Content-Type": target.contentType },
      body: image,
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Photo upload failed (${response.status})`);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
