import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  UploadLimitError,
  type StoredTicketPhoto,
  type UploadAttempt,
} from "./acquisition";
import type { PreparedTicketPhoto } from "./prepareJobTicketPhoto";
import {
  THUMBNAIL_UPLOAD_TIMEOUT_MS,
  uploadTicketPhoto,
} from "./uploadTicketPhoto";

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

/**
 * Begin, upload and bind one ticket photo. The attempt remembers the intent
 * and that the bytes arrived, so a retry after a lost finish answer only binds
 * again. An R2 intent may also take the list thumbnail, PUT beside the photo;
 * a failed thumbnail PUT is ignored, and lists fall back to the photo.
 */
export async function storeTicketPhoto(
  warehouseId: string,
  { image, thumbnail, thumbhash }: PreparedTicketPhoto,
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
      ...(thumbhash ? { thumbhash } : {}),
      ...(thumbnail && thumbhash
        ? { thumbContentType: thumbnail.type, thumbSize: thumbnail.size }
        : {}),
    });
    if (!intent.ok || signal.aborted) return;
    if (intent.value.status === "limited")
      throw new UploadLimitError(intent.value.retryAt);
    attempt.assetId = intent.value.assetId;
    const thumb =
      intent.value.method === "PUT" ? intent.value.thumb : undefined;
    const [storageId] = await Promise.all([
      uploadTicketPhoto(intent.value, image, signal),
      thumb &&
        thumbnail &&
        uploadTicketPhoto(
          { method: "PUT", ...thumb },
          thumbnail,
          signal,
          THUMBNAIL_UPLOAD_TIMEOUT_MS,
        ).catch(() => undefined),
    ]);
    if (intent.value.method === "POST") {
      if (!storageId) return;
      attempt.storageId = storageId;
    }
    attempt.uploaded = true;
  }
  const { assetId, storageId } = attempt;
  if (!assetId || signal.aborted) return;
  const result = await ports.finish({
    warehouseId,
    assetId,
    ...(storageId ? { storageId } : {}),
  });
  if (!result.ok) throw new Error("Photo upload unavailable");
  if (result.value !== null) return result.value;
  delete attempt.assetId;
  delete attempt.storageId;
  delete attempt.uploaded;
}
