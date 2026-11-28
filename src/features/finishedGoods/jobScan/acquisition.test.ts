import { expect, it, vi } from "vitest";
import { JobScanAcquisition, type AcquisitionPorts } from "./acquisition";
import {
  MAX_JOB_TICKET_AI_DATA_URL,
  MAX_JOB_TICKET_UPLOAD_BYTES,
} from "./prepareJobTicketPhoto";
import { editTicketField, type TicketDraft } from "./ticketDraft";

type Extraction = Awaited<ReturnType<AcquisitionPorts["extract"]>>;
type Attachment = Awaited<ReturnType<AcquisitionPorts["upload"]>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const file = new File(["photo"], "ticket.jpg", { type: "image/jpeg" });
const attachment = {
  url: "https://example.com/ticket.webp",
  assetId: "asset-a",
};
const extracted: Extraction = {
  ok: true,
  requestId: "extract-a",
  value: {
    ok: true,
    mock: false,
    fields: { factoryOrder: "FO12345", productBarcodeText: "PRODUCT-A" },
    raw: "{}",
    aiUsageOperationId: "usage-a",
  },
};

function harness() {
  const tickets = new Map<string, TicketDraft>();
  const extractStarted = deferred<void>();
  const uploadStarted = deferred<void>();
  const ports = {
    prepare: vi.fn<AcquisitionPorts["prepare"]>(async (image, options) => {
      await options.onAiReady(image);
      return image;
    }),
    toDataUrl: vi
      .fn<AcquisitionPorts["toDataUrl"]>()
      .mockResolvedValue("data:image/jpeg;base64,AA"),
    extract: vi.fn<AcquisitionPorts["extract"]>(async () => {
      extractStarted.resolve();
      return extracted;
    }),
    upload: vi.fn<AcquisitionPorts["upload"]>(async () => {
      uploadStarted.resolve();
      return attachment;
    }),
    createObjectURL: vi.fn<AcquisitionPorts["createObjectURL"]>(
      () => `blob:${crypto.randomUUID()}`,
    ),
    revokeObjectURL: vi.fn<AcquisitionPorts["revokeObjectURL"]>(),
    addTicket: vi.fn<AcquisitionPorts["addTicket"]>((ticket) => {
      tickets.set(ticket.key, ticket);
    }),
    updateTicket: vi.fn<AcquisitionPorts["updateTicket"]>((key, change) => {
      const ticket = tickets.get(key);
      if (ticket) tickets.set(key, change(ticket));
    }),
    onUploadError: vi.fn<AcquisitionPorts["onUploadError"]>(),
  };
  return {
    controller: new JobScanAcquisition(() => ports),
    ports,
    tickets,
    extractStarted,
    uploadStarted,
    first: () => [...tickets.values()][0]!,
  };
}

function pendingTransports(h: ReturnType<typeof harness>) {
  const extraction = deferred<Extraction>();
  const upload = deferred<Attachment>();
  h.ports.extract.mockImplementation(() => {
    h.extractStarted.resolve();
    return extraction.promise;
  });
  h.ports.upload.mockImplementation(() => {
    h.uploadStarted.resolve();
    return upload.promise;
  });
  return { extraction, upload };
}

it("removing a ticket during preparation aborts local work and ignores late preparation", async () => {
  const h = harness();
  const prepared = deferred<File>();
  h.ports.prepare.mockImplementation(async (_file, options) => {
    const image = await prepared.promise;
    // Deliberately ignore the signal, as an already-running browser task can.
    await options.onAiReady(image);
    return image;
  });
  const work = h.controller.acquire(file);
  const ticket = h.first();
  h.controller.release(ticket.key);
  h.tickets.delete(ticket.key);
  expect(h.ports.prepare.mock.calls[0]![1].signal.aborted).toBe(true);
  prepared.resolve(file);
  await work;
  expect(h.ports.toDataUrl).not.toHaveBeenCalled();
  expect(h.ports.extract).not.toHaveBeenCalled();
  expect(h.ports.upload).not.toHaveBeenCalled();
  expect(h.ports.updateTicket).not.toHaveBeenCalled();
  h.controller.dispose();
  expect(h.ports.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
    ticket.previewUrl,
  );
});

it("keeps AI fields and typed edits when extraction succeeds but upload fails", async () => {
  const h = harness();
  const pending = pendingTransports(h);
  const work = h.controller.acquire(file);
  await h.uploadStarted.promise;
  const ticket = h.first();
  h.tickets.set(ticket.key, {
    ...ticket,
    values: { factoryOrder: "FO-TYPED" },
  });
  pending.extraction.resolve(extracted);
  const error = new Error("upload failed");
  pending.upload.reject(error);
  await work;
  expect(h.first()).toMatchObject({
    status: "ready",
    values: { factoryOrder: "FO-TYPED", productBarcodeText: "PRODUCT-A" },
    aiFields: ["productBarcodeText"],
    aiRaw: "{}",
    aiUsageOperationId: "usage-a",
    notice: "uploadFailed",
  });
  expect(h.first().imageAssetId).toBeUndefined();
  expect(h.ports.onUploadError).toHaveBeenCalledExactlyOnceWith(error);
  h.controller.dispose();
});

it.each(["rejected", "unreadable", "rateLimited"] as const)(
  "keeps the uploaded asset when AI fails: %s",
  async (failure) => {
    const h = harness();
    const pending = pendingTransports(h);
    const work = h.controller.acquire(file);
    await h.uploadStarted.promise;
    pending.upload.resolve(attachment);
    if (failure === "rejected")
      pending.extraction.reject(new Error("AI unavailable"));
    else
      pending.extraction.resolve({
        ok: true,
        requestId: "extract-a",
        value:
          failure === "rateLimited"
            ? { ok: false, error: { code: "RATE_LIMITED" }, retryAfterMs: 1000 }
            : { ok: false, error: { code: "AI_UNREADABLE" } },
      });
    await work;
    expect(h.first()).toMatchObject({
      status: "ready",
      imageUrl: attachment.url,
      imageAssetId: attachment.assetId,
      values: {},
      notice: failure === "rateLimited" ? "aiRateLimited" : "aiFailed",
    });
    h.controller.dispose();
  },
);

it("starts a fresh acquisition after a preparation failure without losing the failed ticket", async () => {
  const h = harness();
  const failed = deferred<File>();
  h.ports.prepare.mockImplementationOnce(() => failed.promise);
  const firstWork = h.controller.acquire(file);
  failed.reject(new Error("decode failed"));
  await firstWork;
  expect(h.first()).toMatchObject({
    status: "ready",
    notice: "photoProcessingFailed",
  });
  await h.controller.acquire(file);
  expect([...h.tickets.values()].map((ticket) => ticket.notice)).toEqual([
    "photoProcessingFailed",
    "aiFilled",
  ]);
  expect(h.ports.extract).toHaveBeenCalledOnce();
  expect(h.ports.upload).toHaveBeenCalledOnce();
  h.controller.dispose();
  expect(h.ports.revokeObjectURL).toHaveBeenCalledTimes(2);
});

// Warehouse switches remount JobScanWorkflow with a new controller; the keyed
// remount and old-controller rejection are covered in JobScanScreen.test.tsx
// and by the dispose cases below.

it.each([false, true])(
  "marks sample-data extraction as aiMock even when attachment needs a retry (%s)",
  async (retry) => {
    const h = harness();
    if (retry) h.ports.upload.mockRejectedValueOnce(new Error("network"));
    h.ports.extract.mockResolvedValue({
      ok: true,
      requestId: "extract-mock",
      value: {
        ok: true,
        mock: true,
        fields: { factoryOrder: "FO-MOCK" },
        raw: "{}",
      },
    });
    await h.controller.acquire(file);
    if (retry) {
      expect(h.first().notice).toBe("uploadFailed");
      await h.controller.retryAttachment(h.first().key);
    }
    expect(h.first()).toMatchObject({ notice: "aiMock", aiRaw: "{}" });
    expect(h.first()).not.toHaveProperty("aiUsageOperationId");
    h.controller.dispose();
  },
);

it("skips upload for an oversized image but still applies AI fields", async () => {
  const h = harness();
  const oversized = new File(["x"], "big.jpg", { type: "image/jpeg" });
  Object.defineProperty(oversized, "size", {
    value: MAX_JOB_TICKET_UPLOAD_BYTES + 1,
  });
  h.ports.prepare.mockImplementation(async (_image, options) => {
    await options.onAiReady(file);
    return oversized;
  });
  await h.controller.acquire(file);
  expect(h.ports.upload).not.toHaveBeenCalled();
  expect(h.first()).toMatchObject({ status: "ready", notice: "uploadFailed" });
  expect(h.first().values.factoryOrder).toBe("FO12345");
  h.controller.dispose();
});

it("skips AI for an oversized data URL but still stores the photo", async () => {
  const h = harness();
  h.ports.toDataUrl.mockResolvedValue(
    "x".repeat(MAX_JOB_TICKET_AI_DATA_URL + 1),
  );
  await h.controller.acquire(file);
  expect(h.ports.extract).not.toHaveBeenCalled();
  expect(h.ports.upload).toHaveBeenCalledOnce();
  expect(h.first()).toMatchObject({
    status: "ready",
    notice: "aiFailed",
    imageAssetId: "asset-a",
  });
  h.controller.dispose();
});

it.each(["preparation", "dataUrl", "transport"] as const)(
  "dispose mid-flight during %s rejects every late result and new intake",
  async (phase) => {
    const h = harness();
    const prepared = deferred<File>();
    const dataUrl = deferred<string>();
    const pending = pendingTransports(h);
    if (phase === "preparation")
      h.ports.prepare.mockImplementation(() => prepared.promise);
    if (phase === "dataUrl") h.ports.toDataUrl.mockReturnValue(dataUrl.promise);
    const work = h.controller.acquire(file);
    if (phase === "transport") await h.uploadStarted.promise;
    h.controller.dispose();
    prepared.resolve(file);
    dataUrl.resolve("data:image/jpeg;base64,AA");
    pending.extraction.resolve(extracted);
    pending.upload.resolve(attachment);
    await work;
    await h.controller.acquire(file);
    expect(h.ports.updateTicket).not.toHaveBeenCalled();
    expect(h.ports.addTicket).toHaveBeenCalledOnce();
    expect(h.ports.revokeObjectURL).toHaveBeenCalledOnce();
    expect(h.ports.prepare.mock.calls[0]![1].signal.aborted).toBe(true);
    if (phase !== "transport") {
      expect(h.ports.extract).not.toHaveBeenCalled();
      expect(h.ports.upload).not.toHaveBeenCalled();
    }
  },
);

it("revokes every preview exactly once across removal, failure, completion and repeated disposal", async () => {
  const h = harness();
  await h.controller.acquire(file);
  const removed = h.first();
  h.controller.release(removed.key);
  h.controller.release(removed.key);
  h.ports.prepare.mockRejectedValueOnce(new Error("bad image"));
  await h.controller.acquire(file);
  await h.controller.acquire(file);
  // Successful upload does not release a preview still displayed by the draft.
  expect(h.ports.revokeObjectURL).toHaveBeenCalledTimes(1);
  h.controller.dispose();
  h.controller.dispose();
  for (const ticket of h.tickets.values()) h.controller.release(ticket.key);
  const created = h.ports.createObjectURL.mock.results.map(
    (result) => result.value,
  );
  const revoked = h.ports.revokeObjectURL.mock.calls.map(([url]) => url);
  expect(created).toHaveLength(3);
  expect(new Set(created).size).toBe(3);
  expect(revoked.sort()).toEqual(created.sort());
});

it("runs tickets in parallel and starts upload while each AI response is still pending", async () => {
  const h = harness();
  const firstAI = deferred<Extraction>();
  const secondAI = deferred<Extraction>();
  const bothUploads = deferred<void>();
  h.ports.extract
    .mockReturnValueOnce(firstAI.promise)
    .mockReturnValueOnce(secondAI.promise);
  h.ports.upload.mockImplementation(async () => {
    if (h.ports.upload.mock.calls.length === 2) bothUploads.resolve();
    return attachment;
  });
  const firstWork = h.controller.acquire(file);
  const secondWork = h.controller.acquire(file);
  await bothUploads.promise;
  expect(h.ports.extract).toHaveBeenCalledTimes(2);
  expect(h.ports.updateTicket).not.toHaveBeenCalled();
  secondAI.resolve(extracted);
  await secondWork;
  expect([...h.tickets.values()].map((ticket) => ticket.status)).toEqual([
    "reading",
    "ready",
  ]);
  firstAI.resolve(extracted);
  await firstWork;
  h.controller.dispose();
});

it("keeps a typed identifier, uses the other decoded barcode, and sends the close-up for Luna", async () => {
  const h = harness();
  const pending = pendingTransports(h);
  const detail = new File(["close-up"], "detail.jpg", { type: "image/jpeg" });
  h.ports.prepare.mockImplementation(async (image, options) => {
    await options.onAiReady(image, {
      codes: ["FO69888", "BARCODE-VALUE"],
      detailImage: detail,
    });
    return image;
  });
  h.ports.toDataUrl
    .mockResolvedValueOnce("data:image/jpeg;base64,AA")
    .mockResolvedValueOnce("data:image/jpeg;base64,BB");
  const work = h.controller.acquire(file);
  await h.uploadStarted.promise;
  const current = h.first();
  h.tickets.set(current.key, {
    ...current,
    values: { factoryOrder: "FO-TYPED" },
  });
  pending.extraction.resolve({
    ok: true,
    requestId: "extract-a",
    value: {
      ok: true,
      mock: false,
      raw: "{}",
      aiUsageOperationId: "usage-a",
      fields: {
        factoryOrder: "FO12345",
        productBarcodeText: "MODEL",
        quantity: 0,
      },
    },
  });
  pending.upload.resolve(attachment);
  await work;
  expect(h.ports.extract).toHaveBeenCalledExactlyOnceWith(
    "data:image/jpeg;base64,AA",
    { detailImageUrl: "data:image/jpeg;base64,BB" },
  );
  expect(h.first()).toMatchObject({
    values: {
      factoryOrder: "FO-TYPED",
      productBarcodeText: "BARCODE-VALUE",
      quantity: "0",
    },
    aiFields: ["quantity"],
  });
  h.controller.dispose();
});

it("retries reading and attachment independently, keeps typed fields and ignores superseded responses", async () => {
  const h = harness();
  h.ports.extract.mockResolvedValueOnce({
    ok: true,
    requestId: "extract-failed",
    value: { ok: false, error: { code: "AI_FAILED" } },
  } as Extraction);
  h.ports.upload.mockRejectedValueOnce(new Error("network"));
  await h.controller.acquire(file);
  const key = h.first().key;
  expect(h.first()).toMatchObject({
    status: "ready",
    reading: "failed",
    attachment: "failed",
    retryable: { reading: true, attachment: true },
  });
  // The operator types a Job No. before retrying the read.
  h.ports.updateTicket(key, (row) => ({
    ...row,
    values: { ...row.values, factoryOrder: "TYPED-1" },
  }));
  const late = deferred<Extraction>();
  h.ports.extract.mockImplementationOnce(() => late.promise);
  const superseded = h.controller.retryReading(key);
  expect(h.first().reading).toBe("retrying");
  const latest = h.controller.retryReading(key);
  await latest;
  late.resolve({
    ok: true,
    requestId: "late",
    value: {
      ok: true,
      mock: false,
      fields: { factoryOrder: "LATE", productBarcodeText: "LATE-SKU" },
      raw: "{late}",
      aiUsageOperationId: "usage-late",
    },
  });
  await superseded;
  expect(h.first()).toMatchObject({
    values: { factoryOrder: "TYPED-1", productBarcodeText: "PRODUCT-A" },
    aiUsageOperationId: "usage-a",
    attachment: "failed",
    retryable: { attachment: true },
  });
  expect(h.first()).not.toHaveProperty("reading");
  // Only the attachment stage is retried; the photo becomes attached.
  await h.controller.retryAttachment(key);
  expect(h.ports.upload).toHaveBeenCalledTimes(2);
  expect(h.first()).toMatchObject({
    imageUrl: attachment.url,
    imageAssetId: attachment.assetId,
    notice: "aiFilled",
  });
  expect(h.first()).not.toHaveProperty("attachment");
  // A released ticket ignores any retry.
  h.controller.release(key);
  await h.controller.retryReading(key);
  expect(h.ports.extract).toHaveBeenCalledTimes(3);
});

it("a delayed re-read never refills a field the operator cleared or set to zero", async () => {
  const h = harness();
  h.ports.extract.mockResolvedValueOnce({
    ok: true,
    requestId: "first",
    value: {
      ok: true,
      mock: false,
      fields: {
        factoryOrder: "FO1",
        productBarcodeText: "SKU",
        partName: "Tray",
        quantity: 5,
      },
      raw: "{}",
      aiUsageOperationId: "usage-1",
    },
  } as Extraction);
  h.ports.upload.mockRejectedValueOnce(new Error("network"));
  await h.controller.acquire(file);
  const key = h.first().key;
  // Reading succeeded but the attachment failed; a manual re-read is still
  // possible from a failed-read ticket, so force a retryable read.
  h.ports.updateTicket(key, (row) =>
    editTicketField(editTicketField(row, "partName", ""), "quantity", "0"),
  );
  const late = deferred<Extraction>();
  h.ports.extract.mockImplementationOnce(() => late.promise);
  h.ports.updateTicket(key, (row) => ({
    ...row,
    retryable: { reading: true },
  }));
  const retry = h.controller.retryReading(key);
  late.resolve({
    ok: true,
    requestId: "late",
    value: {
      ok: true,
      mock: false,
      fields: { partName: "Late tray", quantity: 99, customer: "Acme" },
      raw: "{late}",
      aiUsageOperationId: "usage-2",
    },
  } as Extraction);
  await retry;
  expect(h.first().values).toMatchObject({
    partName: "",
    quantity: "0",
    customer: "Acme",
  });
});
