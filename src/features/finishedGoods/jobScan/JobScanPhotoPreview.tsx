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

const percent = (share: number) => `${share * 100}%`;

/**
 * The photo as it fills the box, and moved up to one part of it: close enough
 * to read, with what is around it still in the picture.
 */
function closeUp(
  region: BarcodeCrop | null,
  box: { width: number; height: number; aspect: number },
) {
  const width = Math.max(box.width, box.height * box.aspect);
  const height = width / box.aspect;
  const scale = region
    ? Math.min(
        4,
        Math.max(
          1,
          Math.min(
            (box.width * 0.45) / (region.width * width),
            (box.height * 0.4) / (region.height * height),
          ),
        ),
      )
    : 1;
  // The middle of the part in the middle of the box, but never past an edge.
  const shift = (room: number, size: number, middle: number) =>
    Math.min(0, Math.max(room - size, room / 2 - middle * size));
  const x = region ? region.x + region.width / 2 : 0.5;
  const y = region ? region.y + region.height / 2 : 0.5;
  return {
    paper: {
      width,
      height,
      transform: `translate(${shift(box.width, width * scale, x)}px, ${shift(box.height, height * scale, y)}px) scale(${scale})`,
    },
    // Only when it is known where: a mark round half the sheet says nothing.
    mark: region &&
      scale > 1 && {
        left: percent(region.x),
        top: percent(region.y),
        width: percent(region.width),
        height: percent(region.height),
        boxShadow: `0 0 0 ${2 / scale}px var(--token-accent)`,
      },
  };
}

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
  /**
   * The part of the photo to go up to, in shares of its size. Null shows the
   * whole width and can go up to a part later. The box must have exactly the
   * `width` and `height` below.
   */
  readonly region?: BarcodeCrop | null | undefined;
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
  const close =
    region !== undefined && loaded && aspect
      ? closeUp(region, { width, height, aspect })
      : null;
  const photo = (
    // oxlint-disable-next-line nextjs/no-img-element -- local blob or remote upload preview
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
        "size-full object-cover transition-opacity duration-200 motion-reduce:transition-none",
        loaded ? "opacity-100" : "opacity-0",
      )}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        setLoadedSrc(shown);
        setAspect(naturalWidth / naturalHeight);
      }}
      onError={() => {
        if (shown !== src) return setFailedThumb(shown);
        setFailedSrc(src);
        onError?.();
      }}
    />
  );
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
            {region === undefined ? (
              photo
            ) : (
              <span
                data-slot="photo-close-up"
                className={
                  close
                    ? "absolute top-0 left-0 block origin-top-left transition-transform duration-300 ease-out"
                    : "contents"
                }
                style={close?.paper}
              >
                {photo}
                {close?.mark ? (
                  <span
                    data-slot="photo-region"
                    className="pointer-events-none absolute"
                    style={close.mark}
                  />
                ) : null}
              </span>
            )}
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
