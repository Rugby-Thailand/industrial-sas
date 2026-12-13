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

export function JobScanPhotoPreview({
  src,
  onError,
  thumbnailClassName,
  triggerClassName,
  width,
  height,
  priority = false,
}: {
  readonly src: string;
  /** Lets an expired signed link be signed again. */
  readonly onError?: () => void;
  /** Size, corners and border of the thumbnail box. */
  readonly thumbnailClassName: string;
  readonly triggerClassName?: string;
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
  const loaded = loadedSrc === src;
  const failed = failedSrc === src;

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
              !loaded && !failed && "motion-safe:animate-pulse",
              thumbnailClassName,
            )}
          >
            {/* oxlint-disable-next-line nextjs/no-img-element -- local blob or remote upload preview */}
            <img
              ref={(img) => {
                // A cached image can finish before React attaches onLoad.
                if (img?.complete && img.naturalWidth > 0) setLoadedSrc(src);
              }}
              src={src}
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
              onLoad={() => setLoadedSrc(src)}
              onError={() => {
                setFailedSrc(src);
                onError?.();
              }}
            />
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
