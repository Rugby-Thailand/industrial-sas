import { useMemo, type CSSProperties } from "react";
import { thumbHashToDataURL } from "thumbhash";

/** A blurred PNG data URL for a base64 ThumbHash, or undefined if unreadable. */
function thumbhashDataUrl(hash: string | undefined): string | undefined {
  if (!hash) return undefined;
  try {
    return thumbHashToDataURL(
      Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)),
    );
  } catch {
    return undefined;
  }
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
