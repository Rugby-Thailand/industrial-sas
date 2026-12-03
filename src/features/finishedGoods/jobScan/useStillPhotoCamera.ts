"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createShutterSound, type ShutterSound } from "./playShutterSound";
import {
  isJpegBlob,
  openStillPhotoEncoder,
  STILL_PHOTO_JPEG_TYPE,
} from "./stillPhotoEncoder";

export type StillCameraState = "starting" | "on" | "error" | "permission";

const MAX_PIXELS = 40_000_000;
const JPEG_OPTIONS = { type: STILL_PHOTO_JPEG_TYPE, quality: 0.9 };

/**
 * One rear-camera stream for still photos. Every accepted capture plays one
 * shutter click; a closed, unmounted or replaced session ignores late grants
 * and late encodes.
 */
export function useStillPhotoCamera({
  onPhoto,
  fileName,
  onCapturingChange,
  canCapture,
  stopAfterCapture = false,
}: {
  onPhoto: (file: File) => void;
  fileName: () => string;
  onCapturingChange: (capturing: boolean) => void;
  /** Read at the press and again at delivery, so a filled limit drops a late photo. */
  canCapture?: () => boolean;
  /** Release the stream before handing over a single photo. */
  stopAfterCapture?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const snapshotRef = useRef<HTMLCanvasElement>(null);
  const media = useRef<MediaStream | null>(null);
  const encoder = useRef<ReturnType<typeof openStillPhotoEncoder>>(null);
  const generation = useRef(0);
  const pending = useRef<HTMLCanvasElement | null>(null);
  const sound = useRef<ShutterSound | null>(null);
  const latest = useRef({ onPhoto, fileName, canCapture, stopAfterCapture });
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<StillCameraState>("starting");

  useEffect(() => {
    latest.current = { onPhoto, fileName, canCapture, stopAfterCapture };
  });

  const finishCapture = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return;
    pending.current = null;
    snapshot.width = snapshot.height = 0;
    onCapturingChange(false);
  }, [onCapturingChange]);

  const stop = useCallback(() => {
    generation.current++;
    finishCapture();
    encoder.current?.close();
    encoder.current = null;
    media.current?.getTracks().forEach((track) => track.stop());
    media.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, [finishCapture]);

  useEffect(
    () => () => {
      sound.current?.dispose();
      sound.current = null;
    },
    [],
  );

  useEffect(() => {
    const token = ++generation.current;
    const element = videoRef.current;
    const open = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia || !element)
          throw new Error("UNAVAILABLE");
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
        });
        if (token !== generation.current) {
          acquired.getTracks().forEach((track) => track.stop());
          return;
        }
        media.current = acquired;
        element.srcObject = acquired;
        encoder.current = openStillPhotoEncoder();
        const playing = element.play();
        sound.current ??= createShutterSound();
        sound.current.prepare();
        await playing;
        if (token === generation.current) setState("on");
      } catch (error) {
        if (token !== generation.current) return;
        const permissionDenied =
          !media.current &&
          error instanceof DOMException &&
          (error.name === "NotAllowedError" || error.name === "SecurityError");
        stop();
        setState(permissionDenied ? "permission" : "error");
      }
    };
    void open();
    return () => {
      stop();
      if (element) element.srcObject = null;
    };
  }, [attempt, stop]);

  function fail() {
    stop();
    setState("error");
  }

  function capture() {
    const element = videoRef.current;
    const canvas = snapshotRef.current;
    const allowed = latest.current.canCapture ?? (() => true);
    if (
      state !== "on" ||
      !media.current ||
      pending.current ||
      !canvas ||
      !element?.videoWidth ||
      !element.videoHeight ||
      !allowed()
    )
      return;
    pending.current = canvas;
    const token = generation.current;
    try {
      if (element.videoWidth * element.videoHeight > MAX_PIXELS)
        throw new Error("SIZE");
      canvas.width = element.videoWidth;
      canvas.height = element.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("CANVAS");
      context.drawImage(element, 0, 0);
      onCapturingChange(true);
      // The press is the only moment browsers reliably allow audio to start.
      sound.current?.prime();
      const deliver = (blob: Blob | null) => {
        // A late encode must leave any newer capture alone.
        if (token !== generation.current) return;
        finishCapture();
        if (!isJpegBlob(blob)) {
          fail();
          return;
        }
        const current = latest.current;
        if (current.canCapture && !current.canCapture()) return;
        if (current.stopAfterCapture) stop();
        sound.current?.play();
        current.onPhoto(
          new File([blob], current.fileName(), { type: JPEG_OPTIONS.type }),
        );
      };
      const encodeOnCanvas = () => {
        if (token !== generation.current) return;
        try {
          canvas.toBlob(deliver, JPEG_OPTIONS.type, JPEG_OPTIONS.quality);
        } catch {
          fail();
        }
      };
      const photoEncoder = encoder.current;
      if (photoEncoder) {
        void photoEncoder.encode(canvas, JPEG_OPTIONS).then((blob) => {
          if (blob) deliver(blob);
          else encodeOnCanvas();
        });
      } else encodeOnCanvas();
    } catch {
      fail();
    }
  }

  function retry() {
    stop();
    setState("starting");
    setAttempt((value) => value + 1);
  }

  return { videoRef, snapshotRef, state, capture, stop, retry };
}
