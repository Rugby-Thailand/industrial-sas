import { isDocumentFile } from "../../../convex/model/customers/records";

/** A screenshot is smaller than this, and its small letters stay readable. */
const SMALL = 1_500_000;
const LONGEST_SIDE = 2_300;

/**
 * A photo of the phone's camera, small enough for the Wi-Fi of a loading bay
 * and of a kind that can be saved. One that the browser can't draw stays as it
 * is: the server then says whether it can be used.
 */
export async function smallerPhoto(photo: File): Promise<File> {
  if (photo.size <= SMALL && isDocumentFile(photo.type, photo.size))
    return photo;
  try {
    const picture = await createImageBitmap(photo);
    const scale = Math.min(
      1,
      LONGEST_SIDE / Math.max(picture.width, picture.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const small = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.8),
    );
    return small
      ? new File([small], photo.name, { type: "image/jpeg" })
      : photo;
  } catch {
    return photo;
  }
}
