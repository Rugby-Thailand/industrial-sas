const UPLOAD_TIMEOUT_MS = 30_000;

/** Where the server told the browser to send the file. */
interface SignedUploadTarget {
  readonly method?: "PUT";
  readonly uploadUrl: string;
  readonly contentType: string;
}

/**
 * PUT the raw file with its signed Content-Type. R2 returns no storage receipt.
 * The caller's signal cancels it; a stall (30 s by default) rejects with a
 * TimeoutError so the upload can be retried instead of hanging.
 */
export async function uploadSignedFile(
  target: SignedUploadTarget,
  file: File,
  signal: AbortSignal,
  timeoutMs = UPLOAD_TIMEOUT_MS,
): Promise<void> {
  // Some supported browsers lack AbortSignal.any(), .timeout() or
  // .throwIfAborted().
  if (signal.aborted)
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("File upload timed out", "TimeoutError"),
      ),
    timeoutMs,
  );
  try {
    const response = await fetch(target.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": target.contentType },
      body: file,
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`File upload failed (${response.status})`);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
