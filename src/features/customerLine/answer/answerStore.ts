import { sessionDrafts } from "@/lib/browser/storage";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CHAT_LIMITS } from "../../../../convex/model/customerLine/chats";
import type { Refusal } from "../lineApi";

/** A file that is in storage and waits for its answer. */
interface AnswerFile {
  readonly fileId: Id<"customerLineUploads">;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}
/** An answer that left this screen and is not in the chat yet. */
export interface Sending {
  /** One tap. The same answer again keeps it, so it cannot arrive twice. */
  readonly clientId: string;
  readonly text: string;
  readonly files: readonly AnswerFile[];
  readonly remindAt?: number | undefined;
  readonly at: number;
}
interface Draft {
  readonly text: string;
  readonly files: readonly AnswerFile[];
  readonly remindAt?: number | undefined;
  readonly sending: readonly Sending[];
  /** The last answer that came back, and what it was sent as. */
  readonly tried?:
    { readonly clientId: string; readonly content: string } | undefined;
}
export interface Upload {
  readonly id: string;
  readonly file: File;
  /** Why it did not go up. Missing: it is on its way. */
  readonly failed?: string | undefined;
}
/** All that somebody prepared for one chat, and nothing of another one. */
export interface Box extends Draft {
  readonly uploads: readonly Upload[];
  readonly refusal?: Refusal | undefined;
}

const EMPTY: Box = { text: "", files: [], sending: [], uploads: [] };

/**
 * The boxes of every chat, for as long as the app is open: an answer or a file
 * goes on while another chat is read. The words are also in this tab's own
 * storage, which a reload leaves alone.
 */
const boxes = new Map<string, Box>();
const listeners = new Set<() => void>();
/** The answers of this page that wait for the server. Others were cut off. */
const inFlight = new Set<string>();

export const subscribeBoxes = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const list = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((one) => typeof one === "object" && one !== null)
    : [];
const filesOf = (value: unknown) =>
  list(value).filter(
    ({ fileId, name, type, size }) =>
      typeof fileId === "string" &&
      typeof name === "string" &&
      typeof type === "string" &&
      typeof size === "number",
  ) as unknown as readonly AnswerFile[];
const timeOf = (value: unknown) =>
  typeof value === "number" ? { remindAt: value } : {};

function decode(value: unknown): Box {
  if (typeof value !== "object" || value === null) return EMPTY;
  const { text, files, remindAt, sending, tried } = value as Partial<
    Record<keyof Draft, unknown>
  >;
  const last = tried as Draft["tried"] | undefined;
  return {
    ...EMPTY,
    text: typeof text === "string" ? text : "",
    files: filesOf(files),
    ...timeOf(remindAt),
    sending: list(sending).flatMap((one) =>
      typeof one.clientId === "string" && typeof one.text === "string"
        ? [
            {
              clientId: one.clientId,
              text: one.text,
              files: filesOf(one.files),
              ...timeOf(one.remindAt),
              at: typeof one.at === "number" ? one.at : 0,
            },
          ]
        : [],
    ),
    ...(typeof last?.clientId === "string" && typeof last.content === "string"
      ? { tried: last }
      : {}),
  };
}

export function readBox(key: string | null): Box {
  if (key === null) return EMPTY;
  const known = boxes.get(key);
  if (known) return known;
  const saved = sessionDrafts.read(key, decode, EMPTY);
  if (saved !== EMPTY) boxes.set(key, saved);
  return saved;
}
export const noBox = () => EMPTY;

/** Words or files that somebody would miss. */
export const isFilled = ({ text, files }: Pick<Draft, "text" | "files">) =>
  text !== "" || files.length > 0;
/** There is an answer, or one to come: a time in the box goes with it. */
export const hasAnswer = ({
  text,
  files,
  uploads,
}: Pick<Box, "text" | "files" | "uploads">) =>
  text.trim() !== "" || files.length + uploads.length > 0;

function change(key: string, next: (box: Box) => Box) {
  const changed = next(readBox(key));
  // Without an answer nothing would ever save the time.
  const box = hasAnswer(changed)
    ? changed
    : { ...changed, remindAt: undefined };
  const { text, files, remindAt, sending, tried } = box;
  // Every chat that was ever open would leave an empty one.
  if (
    isFilled(box) ||
    sending.length + box.uploads.length > 0 ||
    box.refusal !== undefined
  )
    boxes.set(key, box);
  else boxes.delete(key);
  if (isFilled(box) || sending.length > 0)
    sessionDrafts.write(key, { text, files, remindAt, sending, tried });
  else sessionDrafts.remove(key);
  for (const listener of listeners) listener();
}

/** What makes two answers the same one. */
const contentOf = ({ text, files }: Pick<Draft, "text" | "files">) =>
  JSON.stringify([text.trim(), files.map(({ fileId }) => fileId)]);

/** Nothing is left to refuse in an empty box. */
const settled = (box: Box): Box =>
  isFilled(box) || box.uploads.length > 0
    ? box
    : { ...box, refusal: undefined };

export const write = (key: string, text: string) =>
  change(key, (box) => settled({ ...box, text }));
/** A time that goes with the answer. Without one it is the chat's own. */
export const setReminder = (key: string, remindAt: number | undefined) =>
  change(key, (box) => ({ ...box, remindAt }));
export const removeFile = (key: string, fileId: string) =>
  change(key, (box) =>
    settled({
      ...box,
      files: box.files.filter((file) => file.fileId !== fileId),
    }),
  );
/** Nothing of a chat that was deleted is kept. */
export const forgetBox = (key: string) => change(key, () => EMPTY);

/** An answer that did not go: its words and files are back in the box. */
function giveBack(box: Box, one: Sending, refusal: Refusal): Box {
  const expired = refusal.code === "UPLOAD_EXPIRED";
  const files = expired ? [] : one.files;
  return {
    ...box,
    text: [one.text, box.text].filter((text) => text.trim()).join("\n"),
    files: [...files, ...box.files],
    remindAt: box.remindAt ?? one.remindAt,
    sending: box.sending.filter(({ clientId }) => clientId !== one.clientId),
    tried: { clientId: one.clientId, content: contentOf(one) },
    refusal,
  };
}

export interface Answer {
  readonly clientId: string;
  readonly text?: string;
  readonly fileIds?: Id<"customerLineUploads">[];
  readonly remindAt?: number;
}

/**
 * Sends what is in the box, once. It leaves the box at the tap, so a second
 * tap has nothing to send, and it comes back whole when it was refused.
 */
export async function sendBox(
  key: string,
  dispatch: (answer: Answer) => Promise<Refusal | null>,
): Promise<Refusal | null> {
  const box = readBox(key);
  const text = box.text.trim();
  const { files } = box;
  if (!isFilled({ text, files })) return null;
  // The time passed while the words waited here.
  const remindAt =
    box.remindAt !== undefined && box.remindAt > Date.now()
      ? box.remindAt
      : undefined;
  const same = box.tried?.content === contentOf(box);
  const clientId = same ? box.tried!.clientId : crypto.randomUUID();
  const one: Sending = { clientId, text, files, remindAt, at: Date.now() };
  inFlight.add(clientId);
  rememberPhotos(clientId, files);
  change(key, (now) => ({
    ...now,
    text: "",
    files: [],
    remindAt: undefined,
    tried: undefined,
    refusal: undefined,
    sending: [...now.sending, one],
  }));
  const refusal = await dispatch({
    clientId,
    ...(text ? { text } : {}),
    ...(files.length ? { fileIds: files.map(({ fileId }) => fileId) } : {}),
    ...(remindAt === undefined ? {} : { remindAt }),
  }).catch((): Refusal => ({ code: "UNKNOWN" }));
  inFlight.delete(clientId);
  change(key, (now) =>
    refusal === null
      ? {
          ...now,
          sending: now.sending.filter((other) => other.clientId !== clientId),
        }
      : giveBack(now, one, refusal),
  );
  return refusal;
}

/**
 * After a reload nobody knows whether an answer arrived: the chat does. What
 * is in it leaves the box, and what is not in it comes back there.
 */
export function settleBox(key: string, arrived: ReadonlySet<string>) {
  const box = readBox(key);
  const cut = box.sending.filter(({ clientId }) => !inFlight.has(clientId));
  const { tried } = box;
  const late =
    tried !== undefined &&
    arrived.has(tried.clientId) &&
    tried.content === contentOf(box);
  if (cut.length === 0 && !late) return;
  change(key, (now) => {
    let next: Box = late
      ? {
          ...now,
          text: "",
          files: [],
          remindAt: undefined,
          tried: undefined,
          refusal: undefined,
        }
      : now;
    for (const one of cut)
      next = arrived.has(one.clientId)
        ? {
            ...next,
            sending: next.sending.filter(
              ({ clientId }) => clientId !== one.clientId,
            ),
          }
        : giveBack(next, one, { code: "CUT_OFF" });
    return next;
  });
}

/* Files. */

/** The pictures this browser sent, so they stay while the chat loads its own. */
const pictures = new Map<string, string>();
/** The files of the answers that had one; its picture can be gone since. */
const sentFiles = new Map<string, readonly string[]>();
const MAX_PICTURES = 40;
const canShow = () => typeof URL.createObjectURL === "function";

function keepPicture(fileId: string, file: File) {
  if (!file.type.startsWith("image/") || !canShow()) return;
  pictures.set(fileId, URL.createObjectURL(file));
  if (pictures.size <= MAX_PICTURES) return;
  const [oldest, url] = pictures.entries().next().value!;
  pictures.delete(oldest);
  URL.revokeObjectURL(url);
}
function rememberPhotos(clientId: string, files: readonly AnswerFile[]) {
  if (!files.some(({ fileId }) => pictures.has(fileId))) return;
  sentFiles.set(
    clientId,
    files.map(({ fileId }) => fileId),
  );
  if (sentFiles.size > MAX_PICTURES)
    sentFiles.delete(sentFiles.keys().next().value!);
}
export const pictureOf = (fileId: string) => pictures.get(fileId);
export const sentPicture = (clientId: string | undefined, place: number) =>
  pictureOf(sentFiles.get(clientId ?? "")?.[place] ?? "");

/** Puts one file into storage; answers its ID, or why not. */
export type PutFile = (
  file: File,
) => Promise<
  | { readonly fileId: Id<"customerLineUploads">; readonly file: File }
  | { readonly code: string }
>;

async function upload(key: string, id: string, file: File, put: PutFile) {
  const done = await put(file).catch(() => ({ code: "UPLOAD_FAILED" }));
  change(key, (box) => {
    // Removed while it went up: the server clears what no answer took.
    if (!box.uploads.some((one) => one.id === id)) return box;
    if ("code" in done)
      return {
        ...box,
        uploads: box.uploads.map((one) =>
          one.id === id ? { ...one, failed: done.code } : one,
        ),
      };
    keepPicture(done.fileId, done.file);
    return {
      ...box,
      uploads: box.uploads.filter((one) => one.id !== id),
      files: [
        ...box.files,
        {
          fileId: done.fileId,
          name: file.name,
          type: done.file.type,
          size: done.file.size,
        },
      ],
    };
  });
}

export function addFiles(key: string, files: readonly File[], put: PutFile) {
  const box = readBox(key);
  const room = CHAT_LIMITS.files - box.files.length - box.uploads.length;
  const taken = files
    .slice(0, Math.max(0, room))
    .map((file) => ({ id: crypto.randomUUID(), file }));
  change(key, (now) => ({
    ...now,
    uploads: [...now.uploads, ...taken],
    refusal: files.length > room ? { code: "TOO_MANY_FILES" } : undefined,
  }));
  for (const { id, file } of taken) void upload(key, id, file, put);
}
export const removeUpload = (key: string, id: string) =>
  change(key, (box) =>
    settled({ ...box, uploads: box.uploads.filter((one) => one.id !== id) }),
  );
export function uploadAgain(key: string, { id, file }: Upload, put: PutFile) {
  change(key, (box) => ({
    ...box,
    uploads: box.uploads.map((one) =>
      one.id === id ? { id: one.id, file: one.file } : one,
    ),
  }));
  void upload(key, id, file, put);
}

/** What a reload of the page does to all of this. */
export function reloadBoxes() {
  boxes.clear();
  inFlight.clear();
}
