import {
  CHAT_LIMITS,
  isAnswerFile,
  needsPreview,
  PDF_TYPE,
} from "../../../../convex/model/customerLine/chats";

/** Enough to read a label on a box, and small enough to send. */
const PHOTO_SIDE = 4_096;
const PREVIEW_SIDE = 1_280;
const QUALITY = [0.85, 0.7, 0.5];

/** The photo as a JPEG, no side longer than `side`, or null without room. */
async function asJpeg(file: File, side: number, limit: number) {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    // Where a PNG is clear, a JPEG would be black.
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITY) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= limit)
        return new File([blob], `${file.name.replace(/\.\w+$/, "")}.jpg`, {
          type: "image/jpeg",
        });
    }
    return null;
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * What goes to the customer: a PDF as it is, and a photo that LINE can show.
 * Another kind of photo, or one that is too large, becomes a JPEG here. A
 * photo over 1 MB gets a smaller copy beside it, which LINE shows in the chat.
 */
export async function prepareFile(
  file: File,
): Promise<
  { readonly file: File; readonly preview?: File } | { readonly code: string }
> {
  if (file.type === PDF_TYPE)
    return isAnswerFile(file.type, file.size)
      ? { file }
      : { code: "FILE_TOO_LARGE" };
  if (!file.type.startsWith("image/")) return { code: "INVALID_FILE" };
  try {
    const photo = isAnswerFile(file.type, file.size)
      ? file
      : await asJpeg(file, PHOTO_SIDE, CHAT_LIMITS.photoBytes);
    if (photo === null) return { code: "PHOTO_TOO_LARGE" };
    if (!needsPreview(photo.type, photo.size)) return { file: photo };
    const preview = await asJpeg(photo, PREVIEW_SIDE, CHAT_LIMITS.previewBytes);
    return preview ? { file: photo, preview } : { code: "PHOTO_TOO_LARGE" };
  } catch {
    // This browser cannot read it, such as a photo of an iPhone on a computer.
    return { code: "INVALID_FILE" };
  }
}
