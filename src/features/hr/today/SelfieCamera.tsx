"use client";

import { Camera } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** A face is clear at this size, and it is sent quickly on a weak signal. */
const EDGE = 720;
const TYPE = "image/jpeg";

/** The middle of the picture as a small square photo. */
function shrink(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<File | null> {
  const side = Math.min(width, height);
  const edge = Math.min(EDGE, side);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = edge;
  const context = canvas.getContext("2d");
  if (context === null || side === 0) return Promise.resolve(null);
  context.drawImage(
    source,
    (width - side) / 2,
    (height - side) / 2,
    side,
    side,
    0,
    0,
    edge,
    edge,
  );
  return new Promise((resolve) =>
    canvas.toBlob(
      (blob) =>
        resolve(
          blob === null ? null : new File([blob], "selfie.jpg", { type: TYPE }),
        ),
      TYPE,
      0.85,
    ),
  );
}

/** A photo from the phone's own camera app, made just as small. */
async function shrinkFile(file: File): Promise<File> {
  try {
    const picture = await createImageBitmap(file);
    const small = await shrink(picture, picture.width, picture.height);
    picture.close();
    return small ?? file;
  } catch {
    return file;
  }
}

/** One photo of the person's own face, taken with one press. */
export function SelfieCamera({
  open,
  onOpenChange,
  onPhoto,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The caller closes the camera; its Back entry is gone by then. */
  readonly onPhoto: (photo: File) => void;
}) {
  const t = useTranslations("Hr.today.camera");
  const completion = useRef<DialogCompletionHandle>(null);
  // Going Back for a photo that was taken is not the person closing the camera.
  const taken = useRef(false);
  useEffect(() => {
    taken.current = false;
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || !taken.current) onOpenChange(next);
      }}
      completionRef={completion}
    >
      <DialogContent
        size="sm"
        closeLabel={t("close")}
        aria-describedby={undefined}
        className="max-w-sm"
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <Lens
          onPhoto={(photo) => {
            taken.current = true;
            completion.current?.complete(
              () => onPhoto(photo),
              () => {
                taken.current = false;
              },
            );
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Lens({ onPhoto }: { readonly onPhoto: (photo: File) => void }) {
  const t = useTranslations("Hr.today.camera");
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    "STARTING" | "ON" | "TAKING" | "DENIED" | "FAILED"
  >("STARTING");

  useEffect(() => {
    const element = video.current;
    let stream: MediaStream | null = null;
    let left = false;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    const start = async () => {
      try {
        const taken = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 1280 } },
        });
        stream = taken;
        if (left || element === null) {
          stop();
          return;
        }
        element.srcObject = taken;
        await element.play();
        if (!left) setState("ON");
      } catch (error) {
        stop();
        if (left) return;
        setState(
          error instanceof DOMException &&
            (error.name === "NotAllowedError" || error.name === "SecurityError")
            ? "DENIED"
            : "FAILED",
        );
      }
    };
    void start();
    return () => {
      left = true;
      stop();
      if (element) element.srcObject = null;
    };
  }, [attempt]);

  const take = async () => {
    const element = video.current;
    if (element === null) return;
    setState("TAKING");
    const photo = await shrink(
      element,
      element.videoWidth,
      element.videoHeight,
    );
    if (photo === null) setState("FAILED");
    else onPhoto(photo);
  };
  const broken = state === "DENIED" || state === "FAILED";
  return (
    <div className="grid justify-items-center gap-4 pb-1">
      <video
        ref={video}
        muted
        playsInline
        aria-label={t("preview")}
        className={cn(
          "size-60 max-w-full -scale-x-100 rounded-full bg-raised object-cover",
          broken && "hidden",
        )}
      />
      {broken ? (
        <>
          <p role="alert" className="text-center text-sm leading-6 text-text">
            {t(state === "DENIED" ? "denied" : "failed")}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setState("STARTING");
                setAttempt((count) => count + 1);
              }}
            >
              {t("retry")}
            </Button>
            <Button type="button" onClick={() => picker.current?.click()}>
              <Camera aria-hidden="true" />
              {t("app")}
            </Button>
          </div>
          <input
            ref={picker}
            type="file"
            accept="image/jpeg,image/png"
            capture="user"
            aria-label={t("app")}
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void shrinkFile(file).then(onPhoto);
            }}
          />
        </>
      ) : (
        <Button
          type="button"
          disabled={state !== "ON"}
          onClick={() => void take()}
        >
          {state === "ON" ? (
            <Camera aria-hidden="true" />
          ) : (
            <Spinner aria-hidden="true" />
          )}
          {t(state === "STARTING" ? "starting" : "shoot")}
        </Button>
      )}
    </div>
  );
}
