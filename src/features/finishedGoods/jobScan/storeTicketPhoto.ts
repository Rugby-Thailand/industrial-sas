import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  UploadLimitError,
  type StoredTicketPhoto,
  type UploadAttempt,
} from "./acquisition";
import { uploadTicketPhoto } from "./uploadTicketPhoto";

type Begin = typeof fgRefs.beginTicketUpload;
type Finish = typeof fgRefs.finishTicketUpload;
export type TicketUploadPorts = {
  readonly begin: (
    args: FunctionArgs<Begin>,
  ) => Promise<FunctionReturnType<Begin>>;
  readonly finish: (
    args: FunctionArgs<Finish>,
  ) => Promise<FunctionReturnType<Finish>>;
};

/** Backoff between `{ status: "verifying" }` answers, about 15 s in all. */
const VERIFY_FIRST_DELAY_MS = 400;
const VERIFY_MAX_DELAY_MS = 2_000;
const VERIFY_BUDGET_MS = 15_000;

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Begin, upload and bind one ticket photo. The attempt remembers the intent
 * and that the bytes arrived, so a retry after a lost finish answer only binds
 * again. R2 objects may be verifying for a moment; that is polled briefly,
 * then thrown so the caller shows its retryable failure.
 */
export async function storeTicketPhoto(
  warehouseId: string,
  image: File,
  attempt: UploadAttempt,
  ports: TicketUploadPorts,
): Promise<StoredTicketPhoto | undefined> {
  const { signal } = attempt;
  if (!attempt.uploaded) {
    if (signal.aborted) return;
    const intent = await ports.begin({
      warehouseId,
      contentType: image.type,
      size: image.size,
    });
    if (!intent.ok || signal.aborted) return;
    if (intent.value.status === "limited")
      throw new UploadLimitError(intent.value.retryAt);
    attempt.assetId = intent.value.assetId;
    const storageId = await uploadTicketPhoto(intent.value, image, signal);
    if (intent.value.method === "POST") {
      if (!storageId) return;
      attempt.storageId = storageId;
    }
    attempt.uploaded = true;
  }
  const { assetId, storageId } = attempt;
  if (!assetId || signal.aborted) return;
  const deadline = Date.now() + VERIFY_BUDGET_MS;
  let delay = VERIFY_FIRST_DELAY_MS;
  for (;;) {
    // Idempotent: a retry after a lost answer binds the same stored file.
    const result = await ports.finish({
      warehouseId,
      assetId,
      ...(storageId ? { storageId } : {}),
    });
    if (!result.ok) throw new Error("Photo upload unavailable");
    const value = result.value;
    if (value === null) {
      delete attempt.assetId;
      delete attempt.storageId;
      delete attempt.uploaded;
      return;
    }
    if ("url" in value) return storageId ? value : { ...value, signed: true };
    if (Date.now() + delay > deadline)
      throw new Error("Photo verification timed out");
    await pause(delay, signal);
    if (signal.aborted) return;
    delay = Math.min(delay * 2, VERIFY_MAX_DELAY_MS);
  }
}
