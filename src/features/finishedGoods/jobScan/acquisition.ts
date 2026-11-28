import type { FunctionReturnType } from "convex/server";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  MAX_JOB_TICKET_AI_DATA_URL,
  MAX_JOB_TICKET_UPLOAD_BYTES,
  type prepareJobTicketPhoto,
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

export type AcquisitionPorts = {
  prepare: typeof prepareJobTicketPhoto;
  toDataUrl: (file: File) => Promise<string>;
  extract: (
    imageUrl: string,
    images?: TicketImages,
  ) => Promise<FunctionReturnType<typeof fgRefs.extractJobTicket>>;
  upload: (file: File) => Promise<{ url: string; assetId: string } | undefined>;
  createObjectURL: (file: File) => string;
  revokeObjectURL: (url: string) => void;
  addTicket: (ticket: TicketDraft) => void;
  updateTicket: (
    key: string,
    change: (ticket: TicketDraft) => TicketDraft,
  ) => void;
  onUploadError: (error: unknown) => void;
};

/** One workflow lifetime. Never owns save completion, navigation or other scopes' drafts. */
export class JobScanAcquisition {
  private readonly photos = new Map<
    string,
    {
      controller: AbortController;
      previewUrl: string;
      /** Retained inputs for stage retries, released with the ticket. */
      aiInput?: { imageUrl: string; images: TicketImages };
      upload?: File;
      /** Each retry supersedes older responses of the same stage. */
      generation: { reading: number; attachment: number };
    }
  >();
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
    };
    const photo: {
      controller: AbortController;
      previewUrl: string;
      aiInput?: { imageUrl: string; images: TicketImages };
      upload?: File;
      generation: { reading: number; attachment: number };
    } = {
      controller: new AbortController(),
      previewUrl,
      generation: { reading: 0, attachment: 0 },
    };
    this.photos.set(ticket.key, photo);
    // release() and dispose() remove the entry, so membership is the only check.
    const current = () => this.photos.get(ticket.key) === photo;
    let reading: Promise<
      Awaited<ReturnType<AcquisitionPorts["extract"]>> | undefined
    > = Promise.resolve(undefined);
    let codes: readonly string[] = [];
    try {
      this.ports.addTicket(ticket);
      const image = await this.ports.prepare(file, {
        signal: photo.controller.signal,
        onAiReady: async (aiFile, evidence) => {
          if (!current()) return;
          codes = evidence?.codes ?? [];
          // Dispatch before optional WebP encoding, without awaiting the action.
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
            photo.aiInput = { imageUrl, images };
            reading = this.read(photo.aiInput);
          } catch {
            // AI input failure must not prevent storing the photo.
          }
        },
      });
      if (!current()) return;
      const storable = image.size <= MAX_JOB_TICKET_UPLOAD_BYTES;
      if (storable) photo.upload = image;
      const [attachment, outcome] = await Promise.all([
        storable ? this.store(image) : undefined,
        reading,
      ]);
      if (!current()) return;
      const imageUrl = attachment?.url;
      const result = outcome?.ok ? outcome.value : undefined;
      const barcodeFields = Object.fromEntries(
        codes.map((code) => [classifyTicketBarcode(code), code]),
      );
      this.ports.updateTicket(ticket.key, (row) => ({
        ...mergeExtracted(
          codes.length ? mergeExtracted(row, barcodeFields) : row,
          result?.ok ? result.fields : {},
        ),
        status: "ready",
        ...(imageUrl && attachment?.assetId
          ? { imageUrl, imageAssetId: attachment.assetId }
          : {}),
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
          : !imageUrl
            ? "uploadFailed"
            : result.mock
              ? "aiMock"
              : "aiFilled",
        ...(result?.ok
          ? {}
          : {
              reading:
                result?.error.code === "RATE_LIMITED"
                  ? ("rateLimited" as const)
                  : ("failed" as const),
            }),
        ...(imageUrl ? {} : { attachment: "failed" as const }),
        retryable: {
          ...(photo.aiInput && !result?.ok ? { reading: true as const } : {}),
          ...(photo.upload && !imageUrl ? { attachment: true as const } : {}),
        },
      }));
    } catch {
      if (current())
        this.ports.updateTicket(ticket.key, (row) => ({
          ...row,
          status: "ready",
          notice: "photoProcessingFailed",
        }));
    }
  }

  private read(input: { imageUrl: string; images: TicketImages }) {
    return (
      Object.keys(input.images).length
        ? this.ports.extract(input.imageUrl, input.images)
        : this.ports.extract(input.imageUrl)
    ).catch(() => undefined);
  }

  private store(image: File) {
    return this.ports.upload(image).catch((error: unknown) => {
      this.ports.onUploadError(error);
      return undefined;
    });
  }

  /**
   * Re-read only the AI stage from the retained input. Extracted values fill
   * empty fields only, so values typed meanwhile are kept; a response older
   * than the latest retry, or for a released ticket, changes nothing.
   */
  async retryReading(key: string): Promise<void> {
    const photo = this.photos.get(key);
    if (!photo?.aiInput || this.disposed) return;
    const generation = ++photo.generation.reading;
    const current = () =>
      this.photos.get(key) === photo && photo.generation.reading === generation;
    this.ports.updateTicket(key, (row) => ({ ...row, reading: "retrying" }));
    const outcome = await this.read(photo.aiInput);
    if (!current()) return;
    const result = outcome?.ok ? outcome.value : undefined;
    this.ports.updateTicket(key, (row) => {
      if (!result?.ok)
        return {
          ...row,
          reading:
            result?.error.code === "RATE_LIMITED" ? "rateLimited" : "failed",
          notice:
            result?.error.code === "RATE_LIMITED"
              ? "aiRateLimited"
              : "aiFailed",
        };
      const { reading: _reading, ...rest } = mergeExtracted(row, result.fields);
      return {
        ...rest,
        // Fields an earlier read filled and nobody edited stay marked.
        aiFields: [...new Set([...row.aiFields, ...rest.aiFields])],
        aiRaw: result.raw,
        ...(result.mock
          ? {}
          : { aiUsageOperationId: result.aiUsageOperationId }),
        retryable: {
          ...(row.retryable?.attachment ? { attachment: true as const } : {}),
        },
        notice: row.attachment
          ? "uploadFailed"
          : result.mock
            ? "aiMock"
            : "aiFilled",
      };
    });
  }

  /**
   * Attach an evidence photo to an existing ticket (for example one restored
   * from a draft, whose photo was never retained). The ticket keeps every
   * typed and read field: no extraction runs. The upload is scoped by the
   * workflow's warehouse, and the save re-validates the asset's tenant,
   * warehouse and owner.
   */
  async attachPhoto(key: string, file: File): Promise<void> {
    if (this.disposed) return;
    const previous = this.photos.get(key);
    if (previous) {
      this.photos.delete(key);
      previous.controller.abort();
      this.ports.revokeObjectURL(previous.previewUrl);
    }
    const previewUrl = this.ports.createObjectURL(file);
    const photo: {
      controller: AbortController;
      previewUrl: string;
      upload?: File;
      generation: { reading: number; attachment: number };
    } = {
      controller: new AbortController(),
      previewUrl,
      generation: { reading: 0, attachment: 1 },
    };
    this.photos.set(key, photo);
    const current = () =>
      this.photos.get(key) === photo && photo.generation.attachment === 1;
    this.ports.updateTicket(key, (row) => {
      const {
        notice: _notice,
        imageUrl: _imageUrl,
        imageAssetId: _imageAssetId,
        ...rest
      } = row;
      return { ...rest, previewUrl, attachment: "retrying" };
    });
    try {
      const image = await this.ports.prepare(file, {
        signal: photo.controller.signal,
        // Fields are kept: attaching never re-reads the ticket.
        onAiReady: async () => undefined,
      });
      if (!current()) return;
      const storable = image.size <= MAX_JOB_TICKET_UPLOAD_BYTES;
      if (storable) photo.upload = image;
      const attachment = storable ? await this.store(image) : undefined;
      if (!current()) return;
      this.ports.updateTicket(key, (row) => {
        if (!attachment?.url || !attachment.assetId)
          return {
            ...row,
            attachment: "failed",
            retryable: storable ? { attachment: true } : {},
          };
        const { attachment: _attachment, ...rest } = row;
        return {
          ...rest,
          imageUrl: attachment.url,
          imageAssetId: attachment.assetId,
          retryable: {},
        };
      });
    } catch {
      if (current())
        this.ports.updateTicket(key, (row) => ({
          ...row,
          attachment: "failed",
          retryable: {},
        }));
    }
  }

  /** Store the retained photo again; the save waits until this settles. */
  async retryAttachment(key: string): Promise<void> {
    const photo = this.photos.get(key);
    if (!photo?.upload || this.disposed) return;
    const generation = ++photo.generation.attachment;
    const current = () =>
      this.photos.get(key) === photo &&
      photo.generation.attachment === generation;
    this.ports.updateTicket(key, (row) => ({ ...row, attachment: "retrying" }));
    const attachment = await this.store(photo.upload);
    if (!current()) return;
    this.ports.updateTicket(key, (row) => {
      if (!attachment?.url || !attachment.assetId)
        return { ...row, attachment: "failed" };
      const { attachment: _attachment, notice: _notice, ...rest } = row;
      const notice =
        row.reading === "failed"
          ? ("aiFailed" as const)
          : row.reading === "rateLimited"
            ? ("aiRateLimited" as const)
            : row.aiUsageOperationId
              ? ("aiFilled" as const)
              : row.aiRaw !== undefined
                ? ("aiMock" as const)
                : undefined;
      return {
        ...rest,
        imageUrl: attachment.url,
        imageAssetId: attachment.assetId,
        retryable: row.retryable?.reading ? { reading: true as const } : {},
        ...(notice ? { notice } : {}),
      };
    });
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
