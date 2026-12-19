import type { FunctionReturnType } from "convex/server";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  MAX_JOB_TICKET_AI_DATA_URL,
  MAX_JOB_TICKET_UPLOAD_BYTES,
  type prepareJobTicketPhoto,
  type PreparedTicketPhoto,
} from "./prepareJobTicketPhoto";
import {
  classifyTicketBarcode,
  mergeExtracted,
  newTicket,
  type TicketDraft,
} from "./ticketDraft";

type TicketImages = {
  detailImageUrl?: string;
  datesImageUrl?: string;
  deliveryImageUrl?: string;
};
type Extraction = FunctionReturnType<typeof fgRefs.extractJobTicket>;

export class UploadLimitError extends Error {
  constructor(readonly retryAt: number) {
    super("Ticket upload limit reached");
  }
}
export type UploadAttempt = {
  assetId?: string;
  /** Set once the file reached storage, so a retry only binds it. */
  uploaded?: boolean;
  signal: AbortSignal;
};
export type StoredTicketPhoto = { assetId: string };
type Photo = {
  controller: AbortController;
  previewUrl: string;
  image?: PreparedTicketPhoto;
  attempt: UploadAttempt;
  busy: boolean;
  retryAt?: number;
};

export type AcquisitionPorts = {
  prepare: typeof prepareJobTicketPhoto;
  toDataUrl: (file: File) => Promise<string>;
  extract: (imageUrl: string, images?: TicketImages) => Promise<Extraction>;
  upload: (
    photo: PreparedTicketPhoto,
    attempt: UploadAttempt,
  ) => Promise<StoredTicketPhoto | undefined>;
  createObjectURL: (file: File) => string;
  revokeObjectURL: (url: string) => void;
  addTicket: (ticket: TicketDraft) => void;
  updateTicket: (
    key: string,
    change: (ticket: TicketDraft) => TicketDraft,
  ) => void;
  onUploadError: (error: unknown) => void;
  /** Keep a prepared photo on the device until it is uploaded (draft persistence). */
  keepPhoto?: (key: string, photo: PreparedTicketPhoto) => void;
};

/** One workflow lifetime. Never owns save completion, navigation or other scopes' drafts. */
export class JobScanAcquisition {
  private readonly photos = new Map<string, Photo>();
  private disposed = false;

  /** Ports are read on each use, so a React owner can supply its latest callbacks. */
  constructor(private readonly currentPorts: () => AcquisitionPorts) {}

  private get ports() {
    return this.currentPorts();
  }

  async acquire(file: File): Promise<void> {
    if (this.disposed) return;
    const previewUrl = this.ports.createObjectURL(file);
    const ticket = {
      ...newTicket("AI"),
      status: "reading" as const,
      previewUrl,
      uploadState: "uploading" as const,
    };
    const controller = new AbortController();
    const photo: Photo = {
      controller,
      previewUrl,
      busy: false,
      attempt: { signal: controller.signal },
    };
    this.photos.set(ticket.key, photo);
    // release() and dispose() remove the entry, so membership is the only check.
    const current = () => this.photos.get(ticket.key) === photo;
    let reading: Promise<void> | undefined;
    const applyReading = (
      outcome: Extraction | undefined,
      codes: readonly string[] = [],
    ) => {
      if (!current()) return;
      const result = outcome?.ok ? outcome.value : undefined;
      const barcodeFields = Object.fromEntries(
        codes.map((code) => [classifyTicketBarcode(code), code]),
      );
      this.ports.updateTicket(ticket.key, (row) => {
        if (row.notice === "photoProcessingFailed") return row;
        return {
          ...mergeExtracted(
            codes.length ? mergeExtracted(row, barcodeFields) : row,
            result?.ok ? result.fields : {},
          ),
          status: "ready",
          ...(result?.ok
            ? {
                aiRaw: result.raw,
                ...(result.mock
                  ? {}
                  : { aiUsageOperationId: result.aiUsageOperationId }),
              }
            : {}),
          notice: !result?.ok
            ? result?.error.code === "RATE_LIMITED"
              ? "aiRateLimited"
              : "aiFailed"
            : result.mock
              ? "aiMock"
              : "aiFilled",
        };
      });
    };
    try {
      this.ports.addTicket(ticket);
      const image = await this.ports.prepare(file, {
        signal: photo.controller.signal,
        onAiReady: async (aiFile, evidence) => {
          if (!current()) return;
          let extraction = Promise.resolve<Extraction | undefined>(undefined);
          // Dispatch before encoding the stored JPEG, without awaiting the action.
          try {
            const imageUrl = await this.ports.toDataUrl(aiFile);
            if (!current() || imageUrl.length > MAX_JOB_TICKET_AI_DATA_URL)
              return;
            const images: TicketImages = {};
            let imageBytes = imageUrl.length;
            for (const [output, input] of [
              ["detailImageUrl", evidence?.detailImage],
              ["datesImageUrl", evidence?.datesImage],
              ["deliveryImageUrl", evidence?.deliveryImage],
            ] as const) {
              if (!input) continue;
              const url = await this.ports
                .toDataUrl(input)
                .catch(() => undefined);
              if (!current()) return;
              if (!url || imageBytes + url.length > MAX_JOB_TICKET_AI_DATA_URL)
                continue;
              images[output] = url;
              imageBytes += url.length;
            }
            extraction = (
              Object.keys(images).length
                ? this.ports.extract(imageUrl, images)
                : this.ports.extract(imageUrl)
            ).catch(() => undefined);
          } catch {
            // AI input failure must not prevent storing the photo.
          } finally {
            reading = extraction.then((result) =>
              applyReading(result, evidence?.codes),
            );
          }
        },
      });
      if (!current()) return;
      if (image && image.image.size <= MAX_JOB_TICKET_UPLOAD_BYTES) {
        photo.image = image;
        this.ports.keepPhoto?.(ticket.key, image);
      }
      if (!reading) applyReading(undefined);
      await Promise.all([this.storePhoto(ticket.key, photo), reading]);
    } catch {
      if (current())
        this.ports.updateTicket(ticket.key, (row) => ({
          ...row,
          status: "ready",
          notice: "photoProcessingFailed",
          uploadState: "unavailable",
        }));
    }
  }

  private async storePhoto(key: string, photo: Photo) {
    photo.busy = true;
    let attachment: Awaited<ReturnType<AcquisitionPorts["upload"]>>;
    try {
      if (photo.image)
        attachment = await this.ports.upload(photo.image, photo.attempt);
    } catch (error) {
      if (error instanceof UploadLimitError) photo.retryAt = error.retryAt;
      else if (!photo.controller.signal.aborted)
        this.ports.onUploadError(error);
    } finally {
      photo.busy = false;
    }
    if (this.photos.get(key) !== photo) return;
    if (attachment?.assetId) {
      delete photo.image;
      this.ports.updateTicket(key, (row) => ({
        ...row,
        uploadState: "stored",
        uploadRetryAt: undefined,
        imageAssetId: attachment.assetId,
      }));
    } else {
      this.ports.updateTicket(key, (row) => ({
        ...row,
        uploadState: photo.image ? "failed" : "unavailable",
        uploadRetryAt: photo.retryAt,
      }));
    }
  }

  async retryUpload(key: string) {
    const photo = this.photos.get(key);
    if (!photo?.image || photo.busy) return;
    delete photo.retryAt;
    this.ports.updateTicket(key, (row) => ({
      ...row,
      uploadState: "uploading",
      uploadRetryAt: undefined,
    }));
    await this.storePhoto(key, photo);
  }

  /**
   * Take over a photo kept from an earlier page for a restored ticket: show
   * it again, let Retry upload it, and with `upload` resume its upload now.
   */
  adopt(key: string, image: PreparedTicketPhoto, upload: boolean): void {
    if (this.disposed || this.photos.has(key)) return;
    const controller = new AbortController();
    const previewUrl = this.ports.createObjectURL(image.image);
    this.photos.set(key, {
      controller,
      previewUrl,
      image,
      busy: false,
      attempt: { signal: controller.signal },
    });
    this.ports.updateTicket(key, (row) => ({ ...row, previewUrl }));
    if (upload) void this.retryUpload(key);
  }

  /** Cancel local preparation and reject late transport results; server actions may still finish. */
  release(key: string): void {
    const photo = this.photos.get(key);
    if (!photo) return;
    this.photos.delete(key);
    photo.controller.abort();
    this.ports.revokeObjectURL(photo.previewUrl);
  }

  dispose(): void {
    this.disposed = true;
    for (const key of this.photos.keys()) this.release(key);
  }
}
