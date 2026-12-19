import { drafts } from "@/lib/browser/storage";
import type { PreparedTicketPhoto } from "./prepareJobTicketPhoto";
import {
  DETAIL_FIELDS,
  MAX_JOB_SCAN_ITEMS,
  REQUIRED_FIELDS,
  type PickedLocation,
  type TicketDraft,
  type TicketField,
} from "./ticketDraft";

/**
 * An unsaved batch is kept this long after its last change: the grace period
 * of its uploaded photos (`ATTACHMENT_GRACE_MS`), well inside the 30 days the
 * server keeps a save receipt, so a resend of a restored batch still replays.
 */
export const JOB_SCAN_DRAFT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const VERSION = 1;

/** The unsaved batch as stored; blob previews and retry times stay in memory. */
export type JobScanDraft = {
  readonly location: PickedLocation;
  readonly tickets: readonly TicketDraft[];
  readonly customerId?: string;
};

/** Customer IDs the scan screen accepts from its `customer` query. */
export const CUSTOMER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A photo that has not reached the server is kept on the device to retry. */
export const keepsLocalPhoto = (ticket: TicketDraft) =>
  ticket.uploadState === "uploading" || ticket.uploadState === "failed";

export const draftPhotoKey = (draftKey: string, ticketKey: string) =>
  `${draftKey}|${ticketKey}`;

type Check<T> = (value: unknown) => value is T;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isString: Check<string> = (value) => typeof value === "string";
const oneOf =
  <T extends string>(...values: readonly T[]): Check<T> =>
  (value): value is T =>
    values.includes(value as T);
const FIELDS = new Set<string>([...REQUIRED_FIELDS, ...DETAIL_FIELDS]);
const isField: Check<TicketField> = (value): value is TicketField =>
  typeof value === "string" && FIELDS.has(value);

/** Copies `source[name]` when it passes `check`; false when it is present and fails. */
function pick<T extends object>(
  target: T,
  source: Record<string, unknown>,
  name: keyof T & string,
  check: Check<unknown>,
): boolean {
  const value = source[name];
  if (value === undefined) return true;
  if (!check(value)) return false;
  Object.assign(target, { [name]: value });
  return true;
}

function decodeLocation(value: unknown): PickedLocation | undefined {
  if (!isRecord(value) || !isString(value["text"]) || !value["text"].trim())
    return undefined;
  const location: PickedLocation = { text: value["text"] };
  const texts = [
    "locationId",
    "buildingId",
    "buildingName",
    "floorId",
    "zoneId",
    "supportPositionId",
    "code",
    "name",
  ] as const;
  const valid =
    texts.every((name) => pick(location, value, name, isString)) &&
    pick(location, value, "floorNumber", (floor): floor is number =>
      Number.isFinite(floor),
    ) &&
    pick(
      location,
      value,
      "layoutPending",
      (flag): flag is boolean => typeof flag === "boolean",
    );
  return valid ? location : undefined;
}

function decodeTicket(value: unknown): TicketDraft | undefined {
  if (!isRecord(value)) return undefined;
  const { key, source, status, values, aiFields } = value;
  if (
    !isString(key) ||
    !key ||
    key.length > 100 ||
    !oneOf("AI", "BARCODE", "MANUAL")(source) ||
    !oneOf("reading", "ready")(status) ||
    !isRecord(values) ||
    !Object.entries(values).every(
      ([field, text]) => isField(field) && isString(text),
    ) ||
    !Array.isArray(aiFields) ||
    !aiFields.every(isField)
  )
    return undefined;
  const ticket: TicketDraft = {
    key,
    source,
    status,
    values: { ...(values as TicketDraft["values"]) },
    aiFields: [...aiFields],
  };
  const valid =
    pick(ticket, value, "storageFormat", oneOf("PALLET", "BOX", "OTHER")) &&
    pick(ticket, value, "imageAssetId", isString) &&
    pick(
      ticket,
      value,
      "uploadState",
      oneOf("uploading", "failed", "unavailable", "stored", "omitted"),
    ) &&
    pick(ticket, value, "aiUsageOperationId", isString) &&
    pick(ticket, value, "aiRaw", isString) &&
    pick(
      ticket,
      value,
      "notice",
      oneOf(
        "aiFilled",
        "aiMock",
        "aiFailed",
        "aiRateLimited",
        "uploadFailed",
        "photoProcessingFailed",
      ),
    );
  return valid ? ticket : undefined;
}

/** A stored batch, or undefined when absent, expired, foreign or damaged. */
export function readJobScanDraft(
  key: string,
  now = Date.now(),
): JobScanDraft | undefined {
  return drafts.read(
    key,
    (value) => {
      if (
        !isRecord(value) ||
        value["v"] !== VERSION ||
        typeof value["savedAt"] !== "number" ||
        !(now - value["savedAt"] < JOB_SCAN_DRAFT_RETENTION_MS) ||
        !Array.isArray(value["tickets"]) ||
        value["tickets"].length === 0 ||
        value["tickets"].length > MAX_JOB_SCAN_ITEMS
      )
        return undefined;
      const location = decodeLocation(value["location"]);
      const tickets = value["tickets"].map(decodeTicket);
      const customerId = value["customerId"];
      if (
        !location ||
        !tickets.every((ticket) => ticket !== undefined) ||
        new Set(tickets.map((ticket) => ticket.key)).size !== tickets.length ||
        (customerId !== undefined &&
          !(isString(customerId) && CUSTOMER_ID.test(customerId)))
      )
        return undefined;
      return { location, tickets, ...(customerId ? { customerId } : {}) };
    },
    undefined,
  );
}

/** False when storage refused the write (blocked or full). */
export function writeJobScanDraft(key: string, draft: JobScanDraft) {
  return drafts.write(key, {
    v: VERSION,
    savedAt: Date.now(),
    location: draft.location,
    tickets: draft.tickets.map(
      ({ previewUrl: _preview, uploadRetryAt: _retry, ...ticket }) => ticket,
    ),
    ...(draft.customerId ? { customerId: draft.customerId } : {}),
  });
}

export const removeJobScanDraft = (key: string) => drafts.remove(key);

/** A kept photo as IndexedDB returned it, or undefined when it is not one. */
export function decodeDraftPhoto(
  value: unknown,
): PreparedTicketPhoto | undefined {
  if (!isRecord(value)) return undefined;
  const asFile = (blob: unknown, name: string) =>
    blob instanceof File
      ? blob
      : blob instanceof Blob
        ? new File([blob], name, { type: blob.type })
        : undefined;
  const image = asFile(value["image"], "ticket.jpg");
  const thumbnail = asFile(value["thumbnail"], "ticket-thumb.jpg");
  const thumbhash = value["thumbhash"];
  return image
    ? {
        image,
        ...(thumbnail ? { thumbnail } : {}),
        ...(isString(thumbhash) ? { thumbhash } : {}),
      }
    : undefined;
}

/**
 * A restored ticket. A read the page closed during becomes manual entry, and
 * a photo that was neither uploaded nor kept on the device needs the user's
 * decision, as an unavailable photo does.
 */
export function resumeTicket(
  ticket: TicketDraft,
  photoKept: boolean,
): TicketDraft {
  const resumed: TicketDraft = { ...ticket };
  if (resumed.status === "reading") {
    resumed.status = "ready";
    resumed.notice ??= "aiFailed";
  }
  if (keepsLocalPhoto(resumed) && !photoKept)
    resumed.uploadState = "unavailable";
  return resumed;
}
