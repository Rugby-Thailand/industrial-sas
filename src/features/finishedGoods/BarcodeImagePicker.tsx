"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Image from "next/image";
import { Crop, ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { classifyTicketBarcode } from "../../../convex/model/finishedGoods/jobScans";
import { BarcodeCropControls } from "./BarcodeCropControls";
import type { BarcodeCrop } from "./barcodeDecoder";
import {
  readBarcodeImage,
  ImageScanError,
  validateBarcodeFile,
  type BarcodeImageResult,
  type BarcodeImageTarget,
} from "./barcodeImage";

const DEFAULT_CROP = { x: 0.1, y: 0.25, width: 0.8, height: 0.5 };
const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };

export type BarcodeImageReview = {
  file: File | undefined;
  result: BarcodeImageResult | undefined;
  error: string | undefined;
  cropping: boolean;
  crop: BarcodeCrop;
};

export function BarcodeImagePicker({
  target,
  disabled,
  onSelect,
  onCodes,
  onReadWithAi,
  compact = false,
  chooseLabel,
  liveView = false,
  actions,
  onScanAgain,
  initialReview,
  onReviewChange,
}: {
  target: BarcodeImageTarget;
  disabled: boolean;
  onSelect: () => void;
  onCodes: (codes: string[]) => void;
  onReadWithAi?: ((file?: File, crop?: BarcodeCrop) => void) | undefined;
  /** Offer the picker as a left-aligned icon action instead of a full-width button. */
  compact?: boolean;
  chooseLabel?: string;
  liveView?: boolean;
  actions?: ReactNode;
  onScanAgain: (() => void) | undefined;
  initialReview?: BarcodeImageReview | undefined;
  onReviewChange?:
    ((review: BarcodeImageReview | undefined) => void) | undefined;
}) {
  const t = useTranslations("JobScan");
  const privacyId = useId();
  const input = useRef<HTMLInputElement>(null),
    pending = useRef<AbortController | null>(null),
    version = useRef(0);
  const [image, setImage] = useState<string>(),
    [reading, setReading] = useState(false),
    [result, setResult] = useState(initialReview?.result),
    [error, setError] = useState(initialReview?.error);
  const [selectedCode, setSelectedCode] = useState("");
  const preview = useRef<string | undefined>(undefined);
  const selected = useRef(initialReview?.file);
  const [cropping, setCropping] = useState(initialReview?.cropping ?? false);
  const [fullPreview, setFullPreview] = useState(false);
  const [crop, setCrop] = useState<BarcodeCrop>(
    initialReview?.crop ?? DEFAULT_CROP,
  );
  function clear() {
    version.current++;
    pending.current?.abort();
    pending.current = null;
    setReading(false);
    setSelectedCode("");
    setResult(undefined);
    setError(undefined);
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = undefined;
    setImage(undefined);
    setFullPreview(false);
    selected.current = undefined;
  }
  useLayoutEffect(() => {
    onReviewChange?.(
      selected.current || error
        ? { file: selected.current, result, error, cropping, crop }
        : undefined,
    );
  }, [onReviewChange, image, result, error, cropping, crop]);
  useEffect(() => {
    if (selected.current && !preview.current) {
      preview.current = URL.createObjectURL(selected.current);
      setImage(preview.current);
    }
    const requestVersion = version;
    return () => {
      requestVersion.current++;
      pending.current?.abort();
      if (preview.current) URL.revokeObjectURL(preview.current);
      preview.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (disabled) pending.current?.abort();
  }, [disabled]);
  async function select(file: File, selectedCrop?: BarcodeCrop) {
    clear();
    if (!selectedCrop) {
      setCropping(false);
      setCrop(DEFAULT_CROP);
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
  function changeCrop(value: BarcodeCrop) {
    setCrop(value);
    setResult(undefined);
  }

  const isPair =
    target === "TICKET" &&
    result?.codes.length === 2 &&
    result.codes.filter(
      (code) => classifyTicketBarcode(code) === "factoryOrder",
    ).length === 1;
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
      <div className="flex flex-wrap items-center gap-2">
        {!image &&
          (compact ? (
            <IconButton
              label={t("chooseBarcodeImage")}
              aria-describedby={privacyId}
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
              aria-describedby={privacyId}
              className={actions ? "min-h-12" : "min-h-12 w-full"}
              disabled={disabled || reading}
              onClick={() => input.current?.click()}
            >
              <ImagePlus className="size-4" aria-hidden="true" />
              {chooseLabel ?? t("chooseBarcodeImage")}
            </Button>
          ))}
        {actions}
      </div>
      <p id={privacyId} className={liveView ? "sr-only" : "text-xs text-muted"}>
        {t("barcodeImagePrivacy")}
      </p>
      {image && (
        <div className="space-y-3">
          <div className="relative w-fit">
            <div className="w-fit">
              <Image
                src={image}
                alt={t("barcodeImagePreview")}
                width={120}
                height={160}
                unoptimized
                className={
                  cropping
                    ? "max-h-96 w-auto max-w-full rounded object-contain"
                    : "max-h-40 w-auto max-w-full rounded object-contain"
                }
              />
            </div>
            {cropping && (
              <div
                aria-hidden="true"
                className="border-focus pointer-events-none absolute border-2 bg-white/10"
                style={{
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
          {!reading && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => setFullPreview(true)}
              >
                {t("barcodeImageView")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                aria-pressed={cropping}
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
                variant="outline"
                disabled={disabled}
                onClick={() => input.current?.click()}
              >
                {t("replaceBarcodePhoto")}
              </Button>
              {cropping && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => changeCrop(FULL_CROP)}
                >
                  {t("resetBarcodeCrop")}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  if (selected.current)
                    void select(selected.current, cropping ? crop : undefined);
                }}
              >
                {t(cropping ? "readBarcodeCrop" : "readBarcodeImage")}
              </Button>
            </div>
          )}
          {cropping && (
            <BarcodeCropControls
              crop={crop}
              disabled={disabled || reading}
              onChange={changeCrop}
            />
          )}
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
          {result.codes.length > 1 && !isPair ? (
            <fieldset disabled={disabled} className="min-w-0 space-y-2">
              <legend className="text-sm text-muted">
                {t("barcodeImageMultiple")}
              </legend>
              {result.codes.map((code) => (
                <label
                  key={code}
                  className="flex min-h-12 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-checked:border-ring"
                >
                  <input
                    type="radio"
                    name={privacyId}
                    className="size-4 shrink-0 accent-link focus-ring"
                    checked={selectedCode === code}
                    onChange={() => setSelectedCode(code)}
                  />
                  <span className="font-mono wrap-anywhere">{code}</span>
                </label>
              ))}
              <Button
                type="button"
                className="min-h-12 w-full"
                disabled={!result.codes.includes(selectedCode)}
                onClick={() => accept([selectedCode])}
              >
                {t("useSelectedCode")}
              </Button>
            </fieldset>
          ) : (
            <>
              <ul className="space-y-2">
                {result.codes.map((code) => (
                  <li key={code} className="font-mono text-sm wrap-anywhere">
                    {code}
                  </li>
                ))}
              </ul>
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
            </>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            disabled={!onScanAgain}
            onClick={onScanAgain}
          >
            {t("scanAgain")}
          </Button>
        </div>
      )}
      {onReadWithAi && image && (
        <Button
          type="button"
          variant="outline"
          className="min-h-12 w-full"
          disabled={disabled}
          onClick={() => {
            const file = selected.current,
              selectedCrop = cropping ? crop : undefined;
            if (!onReviewChange) clear();
            onReadWithAi(file, selectedCrop);
          }}
        >
          {t("readLocationAi")}
        </Button>
      )}
    </div>
  );
}
