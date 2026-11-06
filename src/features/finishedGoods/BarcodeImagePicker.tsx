"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { Crop, ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { classifyTicketBarcode } from "./jobScan/ticketDraft";
import { BarcodeCropControls } from "./BarcodeCropControls";
import type { BarcodeCrop } from "./barcodeDecoder";
import {
  readBarcodeImage,
  ImageScanError,
  validateBarcodeFile,
  type BarcodeImageResult,
  type BarcodeImageTarget,
} from "./barcodeImage";

export function BarcodeImagePicker({
  target,
  disabled,
  onSelect,
  onCodes,
  onReadWithAi,
  compact = false,
  sourceControl,
}: {
  target: BarcodeImageTarget;
  disabled: boolean;
  onSelect: () => void;
  onCodes: (codes: string[]) => void;
  onReadWithAi?: ((file?: File, crop?: BarcodeCrop) => void) | undefined;
  /** Offer the picker as a left-aligned icon action instead of a full-width button. */
  compact?: boolean;
  /** Existing camera action laid out alongside the image source, after selected-image review. */
  sourceControl?: ReactNode;
}) {
  const t = useTranslations("JobScan");
  const cropControlsId = useId();
  const input = useRef<HTMLInputElement>(null),
    pending = useRef<AbortController | null>(null),
    version = useRef(0);
  const [image, setImage] = useState<string>(),
    [reading, setReading] = useState(false),
    [result, setResult] = useState<BarcodeImageResult>(),
    [error, setError] = useState<string>();
  const preview = useRef<string | undefined>(undefined);
  const selected = useRef<File | undefined>(undefined);
  const [cropping, setCropping] = useState(false);
  const [fullPreview, setFullPreview] = useState(false);
  const [crop, setCrop] = useState<BarcodeCrop>({
    x: 0.1,
    y: 0.25,
    width: 0.8,
    height: 0.5,
  });
  function clear() {
    version.current++;
    pending.current?.abort();
    pending.current = null;
    setReading(false);
    setResult(undefined);
    setError(undefined);
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = undefined;
    setImage(undefined);
    setFullPreview(false);
    selected.current = undefined;
  }
  useEffect(
    () => () => {
      version.current++;
      pending.current?.abort();
      if (preview.current) URL.revokeObjectURL(preview.current);
    },
    [],
  );
  useEffect(() => {
    if (disabled) pending.current?.abort();
  }, [disabled]);
  async function select(file: File, selectedCrop?: BarcodeCrop) {
    clear();
    if (!selectedCrop) {
      setCropping(false);
      setCrop({ x: 0.1, y: 0.25, width: 0.8, height: 0.5 });
    }
    onSelect();
    const current = version.current;
    try {
      validateBarcodeFile(file);
    } catch (cause) {
      setError(
        t(
          cause instanceof ImageScanError
            ? `barcodeImage${cause.code}`
            : "barcodeImageIMAGE",
        ),
      );
      return;
    }
    const url = URL.createObjectURL(file);
    selected.current = file;
    preview.current = url;
    setImage(url);
    setReading(true);
    const controller = new AbortController();
    pending.current = controller;
    try {
      const found = await readBarcodeImage(
        file,
        target,
        controller.signal,
        selectedCrop,
      );
      if (current !== version.current || controller.signal.aborted) return;
      if (found.codes.length) setResult(found);
      else setError(t("barcodeImageNotFound"));
    } catch (cause) {
      if (current !== version.current || controller.signal.aborted) return;
      setError(
        t(
          cause instanceof ImageScanError
            ? `barcodeImage${cause.code}`
            : "barcodeImageDECODER",
        ),
      );
    } finally {
      if (current === version.current) setReading(false);
    }
  }
  const accept = (codes: string[]) => {
    if (disabled || reading) return;
    clear();
    onCodes(codes);
  };
  const isPair =
    target === "TICKET" &&
    result?.codes.length === 2 &&
    result.codes.filter(
      (code) => classifyTicketBarcode(code) === "factoryOrder",
    ).length === 1;
  const sources = (
    <div className="space-y-2">
      <div className={sourceControl ? "grid grid-cols-2 gap-2" : ""}>
        {sourceControl}
        {compact ? (
          <IconButton
            label={t("chooseBarcodeImage")}
            variant="ghost"
            disabled={disabled || reading}
            onClick={() => input.current?.click()}
          >
            <ImagePlus className="size-5" aria-hidden="true" />
          </IconButton>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            disabled={disabled || reading}
            onClick={() => input.current?.click()}
          >
            <ImagePlus className="size-4" aria-hidden="true" />
            {t("chooseBarcodeImage")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted">{t("barcodeImagePrivacy")}</p>
    </div>
  );
  return (
    <div className="space-y-3">
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        aria-label={t("chooseBarcodeImage")}
        disabled={disabled || reading}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void select(file);
        }}
      />
      {image && (
        <div className="space-y-3">
          <div className="relative w-fit overflow-hidden rounded">
            <button
              type="button"
              onClick={() => setFullPreview(true)}
              className="block w-fit"
              aria-label={t("barcodeImageView")}
            >
              <Image
                src={image}
                alt={t("barcodeImagePreview")}
                width={120}
                height={160}
                unoptimized
                className={
                  cropping
                    ? "max-h-44 w-auto max-w-full rounded object-contain"
                    : "max-h-40 w-auto max-w-full rounded object-contain"
                }
              />
            </button>
            {cropping && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute border-2 border-white"
                style={{
                  // Image pixels do not follow the app theme. Two contrasting
                  // edges and an outside mask keep the crop visible on any label.
                  boxShadow: "0 0 0 1px #000, 0 0 0 999px rgb(0 0 0 / 0.4)",
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
              />
            )}
          </div>
          <Dialog open={fullPreview} onOpenChange={setFullPreview}>
            <DialogContent
              size="wide"
              closeLabel={t("cancel")}
              aria-describedby={undefined}
            >
              <DialogTitle>{t("barcodeImageView")}</DialogTitle>
              <Image
                src={image}
                alt={t("barcodeImagePreview")}
                width={800}
                height={1000}
                unoptimized
                className="h-auto max-h-[75dvh] w-full object-contain"
              />
            </DialogContent>
          </Dialog>
        </div>
      )}
      {reading && (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            {t("barcodeImageReading")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-12"
            onClick={() => {
              clear();
            }}
          >
            {t("cancel")}
          </Button>
        </div>
      )}
      {error && (
        <Notice
          tone="warning"
          title={error}
          body={t("barcodeImageRecovery")}
          role="alert"
        />
      )}
      {result && (
        <div className="space-y-3">
          {result.reviewRequired ? (
            <Notice
              tone="warning"
              title={t("barcodeImageReview")}
              body={t("barcodeImageReviewHint")}
            />
          ) : (
            <p role="status" className="text-sm">
              {t("barcodeImageRead")}
            </p>
          )}
          <ul className="space-y-2">
            {result.codes.map((code) => (
              <li key={code} className="font-mono text-sm break-all">
                {code}
              </li>
            ))}
          </ul>
          {result.codes.length > 1 && !isPair ? (
            <>
              <p className="text-sm text-muted">{t("barcodeImageMultiple")}</p>
              {result.codes.map((code) => (
                <Button
                  type="button"
                  key={code}
                  className="h-auto min-h-12 w-full font-mono break-all whitespace-normal"
                  disabled={disabled}
                  onClick={() => accept([code])}
                >
                  {code}
                </Button>
              ))}
            </>
          ) : (
            <Button
              type="button"
              className="min-h-12 w-full"
              disabled={disabled}
              onClick={() => accept(result.codes)}
            >
              {t(
                result.reviewRequired
                  ? "barcodeImageConfirm"
                  : "barcodeImageUse",
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            onClick={clear}
          >
            {t("scanAgain")}
          </Button>
        </div>
      )}
      {image && (
        <div className="space-y-3">
          {!reading && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant={cropping ? "active" : "outline"}
                aria-expanded={cropping}
                aria-controls={cropControlsId}
                className="min-h-12"
                disabled={disabled}
                onClick={() => {
                  setCropping(!cropping);
                  setResult(undefined);
                }}
              >
                <Crop aria-hidden="true" className="size-4" />
                {t("cropBarcodeImage")}
              </Button>
              <Button
                type="button"
                variant={result ? "outline" : "default"}
                className="min-h-12"
                disabled={disabled}
                onClick={() => {
                  if (selected.current)
                    void select(selected.current, cropping ? crop : undefined);
                }}
              >
                {t("readBarcodeImage")}
              </Button>
            </div>
          )}
          {cropping && (
            <div id={cropControlsId}>
              <BarcodeCropControls
                crop={crop}
                disabled={disabled || reading}
                onChange={(value) => {
                  setCrop(value);
                  setResult(undefined);
                }}
              />
            </div>
          )}
        </div>
      )}
      {sources}
      {onReadWithAi && image && (
        <Button
          type="button"
          variant="outline"
          className="min-h-12 w-full"
          disabled={disabled}
          onClick={() => {
            const file = selected.current,
              selectedCrop = cropping ? crop : undefined;
            clear();
            onReadWithAi(file, selectedCrop);
          }}
        >
          {t("readLocationAi")}
        </Button>
      )}
    </div>
  );
}
