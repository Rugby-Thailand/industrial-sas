import { useMemo, type CSSProperties } from "react";
import { thumbHashToDataURL } from "thumbhash";

/** Decoded placeholders, shared by every row and preview showing the photo. */
const decoded = new Map<string, string | undefined>();
const MAX_DECODED = 500;

/** A blurred PNG data URL for a base64 ThumbHash, or undefined if unreadable. */
function thumbhashDataUrl(hash: string | undefined): string | undefined {
  if (!hash) return undefined;
  if (decoded.has(hash)) return decoded.get(hash);
  let url: string | undefined;
  try {
    url = thumbHashToDataURL(
      Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)),
    );
  } catch {
    url = undefined;
  }
  if (decoded.size >= MAX_DECODED) decoded.clear();
  decoded.set(hash, url);
  return url;
}

/** The background style that draws a photo's ThumbHash while it loads. */
export function useThumbhashBackground(
  hash: string | undefined,
): CSSProperties | undefined {
  return useMemo(() => {
    const url = thumbhashDataUrl(hash);
    return url
      ? {
          backgroundImage: `url(${url})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }
      : undefined;
  }, [hash]);
}
