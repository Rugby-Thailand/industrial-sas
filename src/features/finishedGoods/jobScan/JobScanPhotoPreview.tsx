"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { BarcodeCrop } from "../barcodeDecoder";
import { useThumbhashBackground } from "./thumbhashPlaceholder";

export function JobScanPhotoPreview({
  src,
  thumbSrc,
  thumbhash,
  onError,
  thumbnailClassName,
  triggerClassName,
  region,
  width,
  height,
  priority = false,
}: {
  /** The full photo, shown in the dialog and when the thumbnail fails. */
  readonly src: string;
  /** A small list thumbnail; the box falls back to `src` once if it fails. */
  readonly thumbSrc?: string | undefined;
  /** Base64 ThumbHash drawn as the placeholder instead of the pulse. */
  readonly thumbhash?: string | undefined;
  /** Lets an expired signed link be signed again. */
  readonly onError?: () => void;
  /** Size, corners and border of the thumbnail box. */
  readonly thumbnailClassName: string;
  readonly triggerClassName?: string;
  readonly region?: BarcodeCrop | undefined;
  /** The thumbnail's rendered size in CSS pixels at phone width. */
  readonly width: number;
  readonly height: number;
  /** The first thumbnail in a list loads at once and ahead of the rest. */
  readonly priority?: boolean;
}) {
  const t = useTranslations("JobScan");
  const app = useTranslations("App");
  // Keyed by src, so a link signed again shows the placeholder until it loads.
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSrc, setFailedSrc] = useState<string>();
  // A missing or expired thumbnail falls back to the full photo once.
  const [failedThumb, setFailedThumb] = useState<string>();
  const shown = thumbSrc && failedThumb !== thumbSrc ? thumbSrc : src;
  const loaded = loadedSrc === shown;
  const failed = failedSrc === shown;
  const placeholder = useThumbhashBackground(thumbhash);

  const [aspect, setAspect] = useState<number>();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t("openPhoto")}
          className={cn(
            "shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            triggerClassName,
          )}
        >
          <span
            data-slot="photo-thumbnail"
            className={cn(
              "relative block overflow-hidden bg-raised",
              !loaded && !failed && !placeholder && "motion-safe:animate-pulse",
              thumbnailClassName,
            )}
            style={failed ? undefined : placeholder}
          >
            {/* oxlint-disable-next-line nextjs/no-img-element -- local blob or remote upload preview */}
            <img
              ref={(img) => {
                // A cached image can finish before React attaches onLoad.
                if (img?.complete && img.naturalWidth > 0) {
                  setLoadedSrc(shown);
                  setAspect(img.naturalWidth / img.naturalHeight);
                }
              }}
              src={shown}
              alt=""
              width={width}
              height={height}
              loading={priority ? "eager" : "lazy"}
              decoding="async"
              fetchPriority={priority ? "high" : undefined}
              className={cn(
                "size-full transition-opacity duration-200 motion-reduce:transition-none",
                region ? "object-contain" : "object-cover",
                loaded ? "opacity-100" : "opacity-0",
              )}
              onLoad={(event) => {
                setLoadedSrc(shown);
                setAspect(
                  event.currentTarget.naturalWidth /
                    event.currentTarget.naturalHeight,
                );
              }}
              onError={() => {
                if (shown !== src) return setFailedThumb(shown);
                setFailedSrc(src);
                onError?.();
              }}
            />
            {region && loaded && aspect ? (
              <span
                data-slot="photo-region"
                className="pointer-events-none absolute border-2 border-link bg-selected/25"
                style={{
                  left: `calc(50% + ${(region.x - 0.5) * Math.min(width, height * aspect)}px)`,
                  top: `calc(50% + ${(region.y - 0.5) * Math.min(height, width / aspect)}px)`,
                  width: region.width * Math.min(width, height * aspect),
                  height: region.height * Math.min(height, width / aspect),
                }}
              />
            ) : null}
            {failed && (
              <ImageOff
                data-slot="photo-failed"
                className="absolute inset-0 m-auto size-5 text-muted/60"
                aria-hidden="true"
              />
            )}
          </span>
        </button>
      </DialogTrigger>
      <DialogContent
        size="wide"
        closeLabel={app("close")}
        aria-describedby={undefined}
        className="p-3 sm:p-4"
      >
        <DialogTitle className="sr-only">{t("openPhoto")}</DialogTitle>
        {/* oxlint-disable-next-line nextjs/no-img-element -- preserve original uploaded resolution */}
        <img
          src={src}
          alt={t("openPhoto")}
          onError={onError}
          className="max-h-[calc(100dvh-7rem)] w-full rounded-md object-contain"
        />
      </DialogContent>
    </Dialog>
  );
}
