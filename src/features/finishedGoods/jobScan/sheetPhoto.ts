"use client";

/**
 * One photo of one job sheet, read and stored the way the scan screen does it.
 * It is the entry for other features: nothing here saves a ticket. A photo
 * that is never attached is removed by the server's hourly clean-up.
 */
import { useState } from "react";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { useAction, useMutation } from "@/lib/convex/react";
import { toDataUrl } from "./imageDataUrl";
import { prepareJobTicketPhoto } from "./prepareJobTicketPhoto";
import { storeTicketPhoto } from "./storeTicketPhoto";
import type { TicketDraft } from "./ticketDraft";
import { useJobScanAcquisition } from "./useJobScanAcquisition";

export { JobScanPhotoPreview } from "./JobScanPhotoPreview";
export { StillPhotoCamera } from "./StillPhotoCamera";

export function useSheetPhoto(warehouseId: string) {
  const beginUpload = useMutation(fgRefs.beginTicketUpload);
  const finishUpload = useMutation(fgRefs.finishTicketUpload);
  const extract = useAction(fgRefs.extractJobTicket);
  const [photo, setPhoto] = useState<TicketDraft>();
  const acquisition = useJobScanAcquisition({
    prepare: prepareJobTicketPhoto,
    toDataUrl,
    extract: (imageUrl, images) =>
      extract({ warehouseId, imageUrl, ...images }),
    upload: (image, attempt) =>
      storeTicketPhoto(warehouseId, image, attempt, {
        begin: beginUpload,
        finish: finishUpload,
      }),
    createObjectURL: (file) => URL.createObjectURL(file),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    addTicket: setPhoto,
    updateTicket: (key, change) =>
      setPhoto((now) => (now?.key === key ? change(now) : now)),
    onUploadError: (error) => console.error("Job ticket upload failed", error),
  });
  const clear = () => {
    if (photo) acquisition.release(photo.key);
    setPhoto(undefined);
  };
  return {
    /** Its `values` are what was read, its `status` says whether that is done. */
    photo,
    take: (file: File) => {
      clear();
      void acquisition.acquire(file);
    },
    clear,
    retryUpload: () => {
      if (photo) void acquisition.retryUpload(photo.key);
    },
  };
}
