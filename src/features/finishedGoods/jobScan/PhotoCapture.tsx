"use client";

import { useRef, type DragEvent, type ReactNode } from "react";
import { ImagePlus, Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

import { Notice } from "@/components/ui/Notice";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";
import {
  StillPhotoCamera,
  type StillPhotoCameraHandle,
} from "./StillPhotoCamera";
import { usePhotoSelection } from "./usePhotoSelection";

const ticketFileName = () => `job-ticket-${Date.now()}.jpg`;

/** Camera and multi-select for collecting one photo per AI ticket. */
export function PhotoCapture({
  onSubmit,
  onClose,
  selection,
  actions,
  feedback,
}: {
  onSubmit: (files: File[]) => boolean | void;
  /** Omit when the containing acquisition mode owns closing. */
  onClose?: () => void;
  selection?: ReturnType<typeof usePhotoSelection>;
  actions?: ReactNode;
  feedback?: string | undefined;
}) {
  const t = useTranslations("JobScan");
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

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(event) => event.preventDefault()}
      onDrop={drop}
    >
      <StillPhotoCamera
        ref={camera}
        onPhoto={(file) => add([file], "camera")}
        {...(onClose ? { onClose: close } : {})}
        closeLabel={t("closePhotoAi")}
        captureLabel={t("takePhoto")}
        fileName={ticketFileName}
        canCapture={canCapture}
        captureDisabled={full}
        presentation="fullscreen"
        dock={(shutter) => (
          <>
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

            {photos.length > 0 && (
              <div className="flex items-center gap-3">
                <ul
                  aria-label={t("collectedPhotos")}
                  className="flex min-w-0 flex-1 gap-3 overflow-x-auto pt-3 pr-3 pb-1"
                >
                  {photos.map((photo, index) => (
                    <li key={photo.id} className="relative shrink-0">
                      <JobScanPhotoPreview
                        src={photo.preview}
                        width={64}
                        height={80}
                        thumbnailClassName="h-20 w-16 rounded-md border border-border [@media(orientation:landscape)_and_(max-height:35rem)]:h-12 [@media(orientation:landscape)_and_(max-height:35rem)]:w-10"
                      />
                      <button
                        type="button"
                        onClick={() => remove(photo.id)}
                        aria-label={t("removePhoto", { index: index + 1 })}
                        className="absolute -top-3 -right-3 flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="flex size-6 items-center justify-center rounded-full bg-black/70 text-white">
                          <X className="size-4" aria-hidden="true" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p
                  role="status"
                  className="shrink-0 text-sm whitespace-nowrap text-muted"
                >
                  {t("photoCount", { count: photos.length, max: limit })}
                </p>
              </div>
            )}

            {problem && (
              <Notice
                tone="warning"
                role="alert"
                title={t(problem, { max: limit })}
              />
            )}

            {feedback && (
              <p role="status" className="text-sm">
                {feedback}
              </p>
            )}
            <p className="text-sm text-muted">{t("photoHint")}</p>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-12 whitespace-normal"
                disabled={full}
                onClick={() => input.current?.click()}
              >
                <ImagePlus className="size-5" aria-hidden="true" />
                {t("choosePhotos")}
              </Button>
              {shutter}
              <Button
                type="button"
                className="min-h-12 whitespace-normal"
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
            {actions}
          </>
        )}
      />
    </div>
  );
}
