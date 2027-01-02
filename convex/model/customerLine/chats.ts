/**
 * What both the server and the screen have to know about a customer's chat in
 * LINE. Pure.
 */
const DAY = 24 * 60 * 60 * 1000;

export const CHAT_LIMITS = Object.freeze({
  /** One text, in LINE's own count (UTF-16 units). */
  text: 5_000,
  /** What staff call a chat. */
  name: 100,
  /** Files of one answer: a push has five parts, and the text is one. */
  files: 4,
  fileName: 200,
  /** LINE shows a photo up to this size. */
  photoBytes: 10_000_000,
  /** A larger photo needs a smaller copy beside it, for the chat itself. */
  previewBytes: 1_000_000,
  pdfBytes: 15 * 1024 * 1024,
  /** What a customer sends. Larger ones stay in LINE. */
  incomingBytes: 50 * 1024 * 1024,
  /** The words of the notice. */
  note: 1_000,
  remindWithinMs: 366 * DAY,
  /**
   * Somebody who is not a friend gets a message only this long after their
   * last one. LINE says yes later too, and delivers nothing.
   */
  notFriendMs: 7 * DAY,
});

export const PHOTO_TYPES: readonly string[] = ["image/jpeg", "image/png"];
export const PDF_TYPE = "application/pdf";

/** Also one that is still on its way, whose type nobody knows yet. */
export const isPhoto = (kind: string, type: string | undefined) =>
  type === undefined ? kind === "IMAGE" : type.startsWith("image/");

/** Words, or something to look at or to listen to: a problem can come from it. */
export const saysSomething = (kind: string) =>
  ["TEXT", "IMAGE", "VIDEO", "AUDIO", "FILE"].includes(kind);

/** Shown in the browser. Anything else is saved under its name. */
export const isShown = (type: string | undefined) =>
  type !== undefined &&
  (PHOTO_TYPES.includes(type) ||
    type === PDF_TYPE ||
    /^(?:image\/(?:gif|webp)|video\/|audio\/)/.test(type));

const isSize = (size: number, limit: number) =>
  Number.isSafeInteger(size) && size >= 1 && size <= limit;

/** Whether LINE, or our link, can give this file to the customer. */
export const isAnswerFile = (type: string, size: number) =>
  PHOTO_TYPES.includes(type)
    ? isSize(size, CHAT_LIMITS.photoBytes)
    : type === PDF_TYPE && isSize(size, CHAT_LIMITS.pdfBytes);

export const needsPreview = (type: string, size: number) =>
  PHOTO_TYPES.includes(type) && size > CHAT_LIMITS.previewBytes;
export const isPreviewFile = (type: string, size: number) =>
  PHOTO_TYPES.includes(type) && isSize(size, CHAT_LIMITS.previewBytes);

/** Half of an emoji is no text that can be saved or sent. */
export const wellFormed = (text: string) => text.replace(/\p{Cs}/gu, "\uFFFD");

/**
 * Where LINE, or a customer, gets one file of an answer, on the site address
 * of Convex. The code is the last part, as nobody can send LINE anything else.
 */
export const FILE_PATH = "/customer-line/file/";
export const FILE_CODE_BYTES = 32;
export const isFileCode = (text: string) => /^[A-Za-z0-9_-]{43}$/.test(text);

const PREVIEW_CHARACTERS = 120;
/** One line for the list of chats. Never half of an emoji. */
export function previewOf(text: string | undefined): string | undefined {
  const line = text?.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  const characters = [...wellFormed(line.slice(0, PREVIEW_CHARACTERS * 4))];
  return characters.length > PREVIEW_CHARACTERS
    ? `${characters.slice(0, PREVIEW_CHARACTERS - 1).join("")}…`
    : characters.join("");
}

/** Without control characters, in one line; undefined when nothing is left. */
export function cleanName(
  value: string | undefined,
  limit: number = CHAT_LIMITS.name,
): string | undefined {
  const clean = value
    ?.replace(/[\p{Cf}\p{Cs}]/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return clean ? [...clean].slice(0, limit).join("").trim() : undefined;
}

/**
 * The notice a chat gets once, Thai first. Staff can write other words
 * (`note` of the connection).
 */
export function defaultNote(account: string, origin: string | null): string {
  const link = (locale: "th" | "en") =>
    origin === null ? [] : [`${origin}/${locale}/privacy`];
  return [
    `ข้อความในแชทนี้จะถูกบันทึกไว้โดย ${account} เพื่อใช้ดูแลคุณ`,
    ...link("th"),
    "",
    `Messages in this chat are saved by ${account} to look after you.`,
    ...link("en"),
  ].join("\n");
}
