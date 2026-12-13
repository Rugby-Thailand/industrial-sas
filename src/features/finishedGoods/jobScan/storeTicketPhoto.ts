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

/**
 * Begin, upload and bind one ticket photo. The attempt remembers the intent
 * and that the bytes arrived, so a retry after a lost finish answer only binds
 * again.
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
