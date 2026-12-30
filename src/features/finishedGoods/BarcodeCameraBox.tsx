"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Camera, Check, Flashlight } from "lucide-react";
import { useBarcodeScannerText } from "./scopedText";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { useBarcodeCamera } from "./useBarcodeCamera";
import {
  BarcodeImagePicker,
  type BarcodeImageReview,
} from "./BarcodeImagePicker";
import {
  CameraFrame,
  CameraGuide,
  cameraMediaClass,
  fullscreenCameraLayoutClass,
  fullscreenCameraDockClass,
  cameraOverlayButtonClass,
  useVideoAspect,
} from "./CameraFrame";
import type { BarcodeImageTarget } from "./barcodeImage";
import type { BarcodeCrop } from "./barcodeDecoder";

/** Longer than the wait between two reads of one label, also the slow ones. */
const STILL_HELD_MS = 2_500;

/**
 * A label held in front of the camera is read about once a second. It is caught
 * once, or it looks as if it counted again and again.
 */
function stillHeld(
  last: RefObject<{ code: string; at: number }>,
  code: string,
) {
  const { code: before, at } = last.current;
  last.current = { code, at: Date.now() };
  return code === before && last.current.at - at < STILL_HELD_MS;
}

/** Shared acquisition and controls for continuous intake and single-code verification. */
export function BarcodeCameraBox({
  mode,
  onCode,
  nameOf,
  onClose,
  onStart,
  feedback,
  videoLabel,
  startOnMount = true,
  disabled = false,
  stopAfterScan = false,
  closeControl = true,
  imageTarget = mode === "LOCATION" ? "LOCATION" : "ANY",
  onImageCodes,
  onRepeatTicket,
  onHeldTicketLabel,
  onReadWithAi,
  initialImageReview,
  onImageReviewChange,
  presentation = "default",
  guide = "barcode",
  progress,
  actions,
  children,
}: {
  mode: "PACKAGES" | "LOCATION";
  onCode: (code: string) => void;
  /** What people call the thing whose label only holds an ID or an address. */
  nameOf?: ((code: string) => string | undefined) | undefined;
  onClose?: () => void;
  /** An explicit Start or Retry attempt, after disabled/startup gates pass. */
  onStart?: () => void;
  /** An empty status leaves the dock to the caller’s progress announcement. */
  feedback?: string | undefined;
  videoLabel?: string;
  startOnMount?: boolean;
  disabled?: boolean;
  stopAfterScan?: boolean;
  /** Hide the frame's close control when the owning dialog already provides one. */
  closeControl?: boolean;
  imageTarget?: BarcodeImageTarget;
  onRepeatTicket?: () => void;
  onHeldTicketLabel?: (code: string) => void;
  onImageCodes?: (codes: string[]) => void;
  onReadWithAi?: (file?: File, crop?: BarcodeCrop) => void;
  initialImageReview?: BarcodeImageReview | undefined;
  onImageReviewChange?: (review: BarcodeImageReview | undefined) => void;
  /**
   * `expanded` gives the live preview more of the viewport and reduces the
   * image picker to an icon. `fullscreen` uses a camera dialog's stage and dock.
   */
  presentation?: "default" | "expanded" | "fullscreen";
  guide?: "barcode" | "label";
  progress?: ReactNode;
  actions?: ReactNode;
  children?: (scan: { stopCamera: () => void }) => ReactNode;
}) {
  const t = useBarcodeScannerText();
  const visibleTicketLabel = useRef<string | null>(null);
  const [read, setRead] = useState({ turn: 0, label: "" });
  const inView = useRef({ code: "", at: 0 });
  const continuousTickets = imageTarget === "TICKET" && !stopAfterScan;

  const fullscreen = presentation === "fullscreen";
  const [camera, setCamera] = useState(startOnMount && !initialImageReview);
  const [imageSession, setImageSession] = useState(0);
  const video = useVideoAspect(16 / 9);
  if (disabled && camera) setCamera(false);
  const {
    videoRef,
    state,
    error,
    torchAvailable,
    torchOn,
    toggleTorch,
    start,
    stop,
  } = useBarcodeCamera({
    mode,
    active: camera && !disabled,
    onCode: receive,
  });
  function receive(code: string) {
    if (disabled) return;
    if (continuousTickets) {
      if (visibleTicketLabel.current === code) {
        onHeldTicketLabel?.(code);
        return;
      }
      visibleTicketLabel.current = code;
    }
    if (!stillHeld(inView, code))
      setRead(({ turn }) => ({
        turn: turn + 1,
        // A number that is printed for people as well. An address or an ID says
        // nothing to them, so then there is only the tick.
        label: nameOf?.(code) ?? (/^[^\s:/]{1,24}$/.test(code) ? code : ""),
      }));
    if (stopAfterScan) close();
    onCode(code);
  }
  const retry = error && error !== "TORCH";
  const startupPending = !camera && state === "STARTING";
  const scanDisabled = disabled || startupPending;
  function close() {
    stop();
    setCamera(false);
    setImageSession((session) => session + 1);
    onClose?.();
  }
  function open() {
    if (scanDisabled) return;
    setRead({ turn: 0, label: "" });
    inView.current = { code: "", at: 0 };
    visibleTicketLabel.current = null;
    onStart?.();
    onImageReviewChange?.(undefined);
    setImageSession((session) => session + 1);
    if (camera) start();
    else setCamera(true);
  }
  const status =
    feedback ?? (camera && state === "ACTIVE" ? t("pointCamera") : undefined);
  return (
    <div className={fullscreen ? fullscreenCameraLayoutClass : "space-y-3"}>
      <CameraFrame
        hidden={!camera}
        status={retry ? "error" : state === "ACTIVE" ? "active" : "starting"}
        statusLabel={t("startingCamera")}
        aspect={video.aspect}
        size={
          fullscreen
            ? "fullscreen"
            : presentation === "expanded"
              ? "large"
              : "default"
        }
        onClose={closeControl ? close : undefined}
        closeLabel={t("stopCamera")}
        topStart={
          torchAvailable ? (
            <IconButton
              variant="ghost"
              className={cameraOverlayButtonClass}
              aria-pressed={torchOn}
              label={t("flashlight")}
              onClick={() => void toggleTorch()}
            >
              <Flashlight
                className="size-5 drop-shadow-sm"
                aria-hidden="true"
              />
            </IconButton>
          ) : undefined
        }
      >
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label={videoLabel ?? t("cameraPreview")}
          {...video.videoProps}
          className={cn(cameraMediaClass, retry && "invisible")}
        />
        {state === "ACTIVE" &&
          (fullscreen ? (
            <CameraGuide
              key={`guide-${read.turn}`}
              caught={read.turn > 0}
              shape={guide}
            />
          ) : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[10%] top-[37.5%] h-1/4 rounded-xl border-2 border-white/80"
            />
          ))}
        {read.turn > 0 && camera && (
          <span
            key={`read-${read.turn}`}
            aria-hidden="true"
            className="scan-catch pointer-events-none absolute top-1/2 left-1/2 flex max-w-[85%] -translate-x-1/2 items-center gap-2 rounded-md bg-surface px-3 py-1.5 font-semibold text-text opacity-0"
          >
            <Check className="size-5 shrink-0 text-success" strokeWidth={3} />
            {read.label ? (
              <span className="truncate tabular-nums">{read.label}</span>
            ) : null}
          </span>
        )}
      </CameraFrame>
      <div className={fullscreen ? fullscreenCameraDockClass : "space-y-3"}>
        {camera && error ? (
          <Notice
            tone="warning"
            role="alert"
            title={t(
              error === "PERMISSION"
                ? "cameraPermission"
                : error === "DECODER"
                  ? "cameraDecoderError"
                  : error === "TORCH"
                    ? "flashlightError"
                    : "cameraError",
            )}
          />
        ) : status ? (
          <p role="status" aria-live="polite" className="min-h-5 text-sm">
            {status}
          </p>
        ) : null}
        {camera && retry && (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={open}
            disabled={scanDisabled}
          >
            {t("retryCamera")}
          </Button>
        )}
        {!camera && (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={open}
            disabled={scanDisabled}
          >
            <Camera className="size-4" aria-hidden="true" />
            {t("startCamera")}
          </Button>
        )}
        {progress}
        {continuousTickets && camera && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              visibleTicketLabel.current = null;
              onRepeatTicket?.();
            }}
          >
            {t("repeatTicketLabel")}
          </Button>
        )}
        <BarcodeImagePicker
          key={`${imageSession}:${imageTarget}:${disabled}`}
          target={imageTarget}
          initialReview={initialImageReview}
          onReviewChange={onImageReviewChange}
          compact={presentation === "expanded"}
          liveView={fullscreen && camera && !retry}
          actions={actions}
          onScanAgain={scanDisabled ? undefined : open}
          onReadWithAi={
            onReadWithAi
              ? (file, crop) => {
                  stop();
                  setCamera(false);
                  if (!onImageReviewChange)
                    setImageSession((session) => session + 1);
                  onReadWithAi(file, crop);
                }
              : undefined
          }
          disabled={disabled}
          onSelect={() => {
            // Switching sources releases the stream without cancelling its owning workflow.
            stop();
            setCamera(false);
          }}
          onCodes={(codes) => {
            if (disabled) return;
            stop();
            setCamera(false);
            if (stopAfterScan) close();
            if (onImageCodes) onImageCodes(codes);
            else for (const code of codes) onCode(code);
          }}
        />
        {children?.({ stopCamera: close })}
      </div>
    </div>
  );
}
