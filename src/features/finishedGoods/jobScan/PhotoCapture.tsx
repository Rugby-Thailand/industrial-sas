"use client";

import { useId, useRef, type DragEvent } from "react";
import { ImagePlus, Sparkles, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";
import {
  StillPhotoCamera,
  type StillPhotoCameraHandle,
} from "./StillPhotoCamera";
import { usePhotoSelection } from "./usePhotoSelection";

export { MAX_PHOTOS } from "./usePhotoSelection";

const ticketFileName = () => `job-ticket-${Date.now()}.jpg`;

/** In-page camera plus multi-select; each collected photo becomes one AI ticket. */
export function PhotoCapture({
  onSubmit,
  onClose,
  selection,
  actionBar = false,
}: {
  onSubmit: (files: File[]) => boolean | void;
  /** Pin the send actions to the page's bottom bar once photos are collected. */
  actionBar?: boolean;
  /** Omit when the containing acquisition mode owns closing. */
  onClose?: () => void;
  selection?: ReturnType<typeof usePhotoSelection>;
}) {
  const t = useTranslations("JobScan");
  const photoContextId = useId();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<StillPhotoCameraHandle>(null);
  const localSelection = usePhotoSelection();
  const { photos, problem, add, remove, clear, getFiles, canCapture, limit } =
    selection ?? localSelection;

  function close() {
    camera.current?.stop();
    if (!selection) clear();
    onClose?.();
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    add([...event.dataTransfer.files]);
  }

  const full = photos.length >= limit;

  const actions = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-12"
          disabled={full}
          onClick={() => input.current?.click()}
        >
          <ImagePlus className="size-5" aria-hidden="true" />
          {t("choosePhotos")}
        </Button>
        <Button
          type="button"
          className="min-h-12 min-w-0 flex-1 whitespace-normal"
          aria-describedby={photoContextId}
          disabled={!photos.length || photos.length > limit}
          onClick={() => {
            const files = getFiles();
            if (!files.length) return;
            if (onSubmit(files) === false) return;
            camera.current?.stop();
            clear();
          }}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          {t("sendToAi", { count: photos.length })}
        </Button>
      </div>
      <p
        id={photoContextId}
        className={
          photos.length > 0 && actionBar ? "sr-only" : "text-sm text-muted"
        }
      >
        {t("photoHint")}
      </p>
    </>
  );
  return (
    <div
      className="space-y-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={drop}
    >
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t("choosePhotos")}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          add(files);
        }}
      />

      {problem && (
        <Notice
          tone="warning"
          role="alert"
          title={t(problem, { max: limit })}
        />
      )}

      {/* Counter and compact strip share one row so camera, shutter and send bar fit together. */}
      <div className="flex min-w-0 items-center gap-3">
        <p role="status" className="shrink-0 text-sm text-muted tabular-nums">
          {t("photoCount", { count: photos.length, max: limit })}
        </p>
        {photos.length > 0 && (
          <ul
            aria-label={t("collectedPhotos")}
            className="flex min-w-0 flex-1 gap-6 overflow-x-auto pt-3 pr-4 pb-1"
          >
            {photos.map((photo, index) => (
              <li key={photo.id} className="relative shrink-0">
                <JobScanPhotoPreview
                  src={photo.preview}
                  triggerClassName="flex min-h-12 min-w-12 items-center justify-center"
                  thumbnailClassName="h-12 w-9 rounded-md border border-border object-cover"
                />
                {/* A small disc on the corner; its 48px touch target extends past the photo. */}
                <IconButton
                  variant="ghost"
                  onClick={() => remove(photo.id)}
                  label={t("removePhoto", { index: index + 1 })}
                  className="absolute -top-4 -right-4 size-12 rounded-full hover:bg-transparent"
                >
                  <span className="grid size-6 place-items-center rounded-full border border-border bg-surface shadow-sm">
                    <Trash2 className="size-3" aria-hidden="true" />
                  </span>
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      {photos.length === 0 && (
        <p className="text-sm text-muted">{t("photoFramingHint")}</p>
      )}
      <StillPhotoCamera
        documentFrame
        capturePrimary={photos.length === 0}
        ref={camera}
        onPhoto={(file) => add([file], "camera")}
        {...(onClose ? { onClose: close } : {})}
        closeLabel={t("closePhotoAi")}
        captureLabel={t("takePhoto")}
        fileName={ticketFileName}
        canCapture={canCapture}
        captureDisabled={full}
      />
      {photos.length > 0 && actionBar ? (
        <StickyActionBar placement="responsive">
          <div className="mx-auto max-w-3xl space-y-2">{actions}</div>
        </StickyActionBar>
      ) : (
        actions
      )}
    </div>
  );
}
