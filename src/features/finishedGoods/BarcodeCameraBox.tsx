"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Camera, Flashlight, ScanBarcode, SwitchCamera } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { Input } from "@/components/ui/input";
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

function useReaderQueue(receive: (code: string) => unknown) {
  // Per-code repeat window, matching the camera: A, B, A within 1 s keeps
  // only the first A.
  const readerSeen = useRef(new Map<string, number>());
  const readerQueue = useRef<{ code: string; at: number }[]>([]);
  /** Reader session: leaving reader mode retires every queued code. */
  const readerSession = useRef(0);
  const readerDraining = useRef(false);
  // Queued reader codes are delivered through the latest render's intake.
  const latestReceive = useRef(receive);
  useLayoutEffect(() => {
    latestReceive.current = receive;
  });

  const retire = useCallback(() => {
    readerSession.current += 1;
    // A retired code never reached intake: a rescan must not be a repeat.
    for (const { code, at } of readerQueue.current)
      if (readerSeen.current.get(code) === at) readerSeen.current.delete(code);
    readerQueue.current = [];
  }, []);

  const drain = useCallback(async () => {
    if (readerDraining.current) return;
    readerDraining.current = true;
    try {
      while (readerQueue.current.length > 0) {
        const session = readerSession.current;
        while (readerQueue.current.length > 0) {
          // Check the session before shifting so scans queued in a newer session stay intact.
          if (session !== readerSession.current) break;
          const next = readerQueue.current.shift();
          if (!next) break;
          const accepted = await Promise.resolve(
            latestReceive.current(next.code),
          ).catch(() => true);
          // A refused code was not taken: a rescan must not be suppressed.
          if (
            accepted === false &&
            readerSeen.current.get(next.code) === next.at
          )
            readerSeen.current.delete(next.code);
        }
      }
    } finally {
      readerDraining.current = false;
    }
  }, []);

  const enqueue = useCallback(
    (code: string, now: number) => {
      // Readers can repeat one trigger; the camera applies the same 1 s window.
      const seen = readerSeen.current;
      if (now - (seen.get(code) ?? -Infinity) < 1000) return;
      for (const [oldCode, time] of seen)
        if (now - time >= 1000) seen.delete(oldCode);
      seen.set(code, now);
      // A fast second scan waits for the first lookup instead of being lost.
      readerQueue.current.push({ code, at: now });
      void drain();
    },
    [drain],
  );

  return { retire, enqueue };
}

/** Shared acquisition and controls for continuous intake and single-code verification. */
export function BarcodeCameraBox({
  mode,
  onCode,
  onClose,
  onStart,
  onTypeCode,
  preferCameraFallback = false,
  feedback,
  videoLabel,
  startOnMount = true,
  disabled = false,
  stopAfterScan = false,
  closeControl = true,
  imageTarget = mode === "LOCATION" ? "LOCATION" : "ANY",
  onImageCodes,
  onReadWithAi,
  initialImageReview,
  onImageReviewChange,
  presentation = "default",
  guide = "barcode",
  progress,
  actions,
  aim,
  latest,
  connectedReader = false,
  children,
}: {
  mode: "PACKAGES" | "LOCATION";
  /**
   * Scoped intake. It may return a promise (a lookup) and `false` when it
   * did not accept the code; connected-reader codes are then delivered one
   * at a time, and a refused code is not remembered as a repeat.
   */
  onCode: (code: string) => unknown;
  onClose?: () => void;
  /** An explicit Start or Retry attempt, after disabled/startup gates pass. */
  onStart?: () => void;
  /** Return to the caller's scoped manual input if there is no usable camera. */
  onTypeCode?: () => void;
  /** Some verification flows keep an explicit camera retry beside manual entry. */
  preferCameraFallback?: boolean;
  /** An empty status leaves the dock to the caller’s progress announcement. */
  feedback?: string | undefined;
  videoLabel?: string;
  startOnMount?: boolean;
  disabled?: boolean;
  stopAfterScan?: boolean;
  /** Hide the frame's close control when the owning dialog already provides one. */
  closeControl?: boolean;
  imageTarget?: BarcodeImageTarget;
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
  /** The target-specific prompt shown on the live frame (and announced once). */
  aim?: string;
  /** The last recognized code, shown on a compact rail at the frame's bottom. */
  latest?: string | undefined;
  /**
   * Offer a keyboard-wedge (HID) reader mode: a dedicated focused input whose
   * terminated values go to the same scoped `onCode` handler as the camera.
   */
  connectedReader?: boolean;
  children?: (scan: { stopCamera: () => void }) => ReactNode;
}) {
  const t = useTranslations("JobScan");
  const fullscreen = presentation === "fullscreen";
  const [camera, setCamera] = useState(startOnMount && !initialImageReview);
  const [imageSession, setImageSession] = useState(0);
  const video = useVideoAspect(16 / 9);
  if (disabled && camera) setCamera(false);
  const [reader, setReader] = useState(false);
  const readerInput = useRef<HTMLInputElement>(null);
  const readerOpener = useRef<HTMLButtonElement>(null);
  if (disabled && reader) setReader(false);
  const {
    videoRef,
    state,
    error,
    torchAvailable,
    torchOn,
    toggleTorch,
    canSwitchCamera,
    switchCamera,
    start,
    stop,
  } = useBarcodeCamera({
    mode,
    active: camera && !disabled && !reader,
    onCode: receive,
  });
  const aimText =
    aim ??
    t(
      mode === "LOCATION"
        ? "aimLocation"
        : guide === "label"
          ? "aimLabel"
          : "aimBarcode",
    );
  const { retire: retireReaderQueue, enqueue: enqueueReaderCode } =
    useReaderQueue(receive);
  function receive(code: string) {
    if (disabled) return;
    if (stopAfterScan) close();
    return onCode(code);
  }
  // Leaving reader mode by any path (or unmounting) retires queued codes;
  // explicit exits also retire them synchronously in their handlers.
  useEffect(() => {
    if (!reader) retireReaderQueue();
  }, [reader, retireReaderQueue]);
  useEffect(() => () => retireReaderQueue(), [retireReaderQueue]);
  const failed = error !== null && error !== "TORCH";
  const preferFallback = preferCameraFallback || onTypeCode !== undefined;
  const cameraBlocked =
    preferFallback && (error === "PERMISSION" || error === "UNAVAILABLE");
  const retry = failed && !cameraBlocked;
  const startupPending = !camera && state === "STARTING";
  const scanDisabled = disabled || startupPending;
  function receiveFromReader(raw: string, now: number) {
    const code = raw.trim();
    if (!code || disabled) return;
    enqueueReaderCode(code, now);
  }
  function openReader() {
    if (disabled) return;
    retireReaderQueue();
    stop();
    setCamera(false);
    setReader(true);
  }
  function exitReader() {
    retireReaderQueue();
    setReader(false);
    // Restore focus to the control that entered reader mode.
    queueMicrotask(() => readerOpener.current?.focus());
  }
  function close() {
    retireReaderQueue();
    setReader(false);
    stop();
    setCamera(false);
    setImageSession((session) => session + 1);
    onClose?.();
  }
  function open() {
    if (scanDisabled || cameraBlocked) return;
    retireReaderQueue();
    setReader(false);
    onStart?.();
    onImageReviewChange?.(undefined);
    setImageSession((session) => session + 1);
    if (camera) start();
    else setCamera(true);
  }
  const live = camera && state === "ACTIVE";
  // The visible prompt sits on the frame; the dock keeps one live region.
  const status = feedback ?? (live ? aimText : undefined);
  const statusOnFrame = feedback === undefined && live;
  return (
    <div className={fullscreen ? fullscreenCameraLayoutClass : "space-y-3"}>
      <CameraFrame
        hidden={!camera}
        status={failed ? "error" : state === "ACTIVE" ? "active" : "starting"}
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
          torchAvailable || canSwitchCamera ? (
            // Stacked, so the centred prompt keeps the top edge's middle.
            <div className="flex flex-col gap-2">
              {torchAvailable && (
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
              )}
              {canSwitchCamera && (
                <IconButton
                  variant="ghost"
                  className={cameraOverlayButtonClass}
                  label={t("switchCamera")}
                  onClick={switchCamera}
                >
                  <SwitchCamera
                    className="size-5 drop-shadow-sm"
                    aria-hidden="true"
                  />
                </IconButton>
              )}
            </div>
          ) : undefined
        }
      >
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label={videoLabel ?? t("cameraPreview")}
          {...video.videoProps}
          className={cn(cameraMediaClass, failed && "invisible")}
        />
        {state === "ACTIVE" &&
          (fullscreen ? (
            <CameraGuide shape={guide} />
          ) : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[10%] top-[37.5%] h-1/4 rounded-xl border-2 border-white/80"
            />
          ))}
        {live && (
          // Guidance sits at the frame's top edge, clear of the reticle.
          <p
            aria-hidden="true"
            data-testid="camera-aim"
            className="pointer-events-none absolute inset-x-0 top-5 mx-auto w-fit max-w-[calc(100%-7.5rem)] truncate rounded-full bg-black/65 px-3 py-1 text-center text-xs font-medium text-white sm:text-sm"
          >
            {aimText}
          </p>
        )}
        {live && latest && (
          <p
            aria-hidden="true"
            data-testid="camera-latest"
            className="pointer-events-none absolute inset-x-0 bottom-3 mx-auto w-fit max-w-[calc(100%-1.5rem)] truncate rounded-full bg-black/65 px-3 py-1 font-mono text-xs text-white sm:text-sm"
          >
            {t("latestCode", { code: latest })}
          </p>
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
                : error === "UNAVAILABLE"
                  ? "cameraUnavailable"
                  : error === "DECODER"
                    ? "cameraDecoderError"
                    : error === "TORCH"
                      ? "flashlightError"
                      : "cameraError",
            )}
            {...(preferFallback && error === "PERMISSION"
              ? { body: t("cameraPermissionHint") }
              : {})}
          />
        ) : status ? (
          <p
            role="status"
            aria-live="polite"
            className={statusOnFrame ? "sr-only" : "min-h-5 text-sm"}
          >
            {status}
          </p>
        ) : null}
        {reader && (
          <div className="space-y-2 rounded-lg border border-link/40 bg-accent-surface p-3">
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("readerLabel")}</span>
              <Input
                ref={readerInput}
                // A dedicated, visibly focused target: keystrokes elsewhere
                // never reach the scoped handler.
                autoFocus
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="done"
                disabled={disabled}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== "Tab") return;
                  const value = event.currentTarget.value;
                  if (!value.trim()) return;
                  event.preventDefault();
                  event.currentTarget.value = "";
                  receiveFromReader(value, event.timeStamp);
                }}
              />
            </label>
            <p className="text-xs text-muted">{t("readerHint")}</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-12 w-full"
              onClick={exitReader}
            >
              {t("readerExit")}
            </Button>
          </div>
        )}
        {camera && retry && (
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            onClick={open}
            disabled={scanDisabled}
          >
            {t("retryCamera")}
          </Button>
        )}
        {!camera && !cameraBlocked && (
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            onClick={open}
            disabled={scanDisabled}
          >
            <Camera className="size-4" aria-hidden="true" />
            {t("startCamera")}
          </Button>
        )}
        {connectedReader && !reader && (
          <Button
            ref={readerOpener}
            type="button"
            variant="ghost"
            className="min-h-12 w-full"
            onClick={openReader}
            disabled={disabled}
          >
            <ScanBarcode className="size-4" aria-hidden="true" />
            {t("readerOpen")}
          </Button>
        )}
        {progress}
        <BarcodeImagePicker
          key={`${imageSession}:${imageTarget}:${disabled}`}
          target={imageTarget}
          initialReview={initialImageReview}
          onReviewChange={onImageReviewChange}
          compact={presentation === "expanded" && !cameraBlocked}
          liveView={fullscreen && camera && !failed}
          {...(cameraBlocked ? { chooseLabel: t("useBarcodePhoto") } : {})}
          actions={prependManualRecovery()}
          onScanAgain={scanDisabled || cameraBlocked ? undefined : open}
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

  function prependManualRecovery() {
    if (!cameraBlocked || !onTypeCode) return actions;
    return (
      <>
        <Button
          type="button"
          variant="outline"
          className="min-h-12"
          onClick={() => {
            stop();
            onTypeCode();
          }}
          disabled={disabled}
        >
          {t("typeBarcode")}
        </Button>
        {actions}
      </>
    );
  }
}
