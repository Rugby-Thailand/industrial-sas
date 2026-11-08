"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { CheckCircle2, ChevronDown, Crop, ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { classifyTicketBarcode } from "./jobScan/ticketDraft";
import { BarcodeCropControls, BarcodeCropOverlay } from "./BarcodeCropControls";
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
  primaryAction = false,
  compactHelp = false,
  inlineHelp = false,
  reviewPresentation = "default",
}: {
  target: BarcodeImageTarget;
  disabled: boolean;
  onSelect: () => void;
  onCodes: (codes: string[]) => void;
  onReadWithAi?: ((file?: File, crop?: BarcodeCrop) => void) | undefined;
  /** Offer the picker as a left-aligned icon action instead of a full-width button. */
  compact?: boolean;
  /** Existing camera action laid out alongside the image source, after selected-image review. */
  sourceControl?: ReactNode | ((reviewingImage: boolean) => ReactNode);
  /** Promote the working image fallback without changing acquisition behavior. */
  primaryAction?: boolean;
  /** Inline file-format disclosure; other acquisition callers retain full guidance. */
  compactHelp?: boolean;
  /** Ticket-only opt-in: share the source row, retaining full expanded guidance. */
  inlineHelp?: boolean;
  /** Presentation only: a successful decode is not location validation. */
  reviewPresentation?: "default" | "grouped";
}) {
  const t = useTranslations("JobScan");
  const cropControlsId = useId();
  const optionsId = useId();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsPanel = useRef<HTMLDivElement>(null);
  const resultPanel = useRef<HTMLDivElement>(null);
  const focusResult = useRef(false);
  const cropFrame = useRef<HTMLDivElement>(null);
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
    setOptionsOpen(false);
    focusResult.current = false;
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
  useEffect(() => {
    if (!result || !focusResult.current) return;
    focusResult.current = false;
    // Only replace focus that would be hidden by the successful-read toolbar.
    // A foreground photo preview keeps its own focus and Back ownership.
    if (!fullPreview) resultPanel.current?.focus();
  }, [result, fullPreview]);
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
      if (found.codes.length) {
        focusResult.current =
          document.activeElement === input.current ||
          Boolean(optionsPanel.current?.contains(document.activeElement));
        setResult(found);
      } else setError(t("barcodeImageNotFound"));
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
  const sourceAction =
    typeof sourceControl === "function"
      ? sourceControl(Boolean(image))
      : sourceControl;
  const helpInSourceRow = inlineHelp && compactHelp && !compact;
  const sources = (
    <div
      className={cn(
        "space-y-2",
        helpInSourceRow && "flex flex-wrap items-start gap-2 space-y-0",
        reviewPresentation === "grouped" &&
          image &&
          "rounded-lg border border-border p-3",
      )}
    >
      <div
        className={
          helpInSourceRow
            ? "contents"
            : sourceAction
              ? "grid grid-cols-2 gap-2"
              : ""
        }
      >
        <div
          className={
            helpInSourceRow ? "min-w-0 grow basis-28 empty:hidden" : "contents"
          }
        >
          {sourceAction}
        </div>
        <div className={helpInSourceRow ? "min-w-0 grow basis-28" : "contents"}>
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
              variant={primaryAction && !image ? "default" : "outline"}
              className={cn(
                "min-h-12 w-full",
                helpInSourceRow && "h-auto px-2 py-1 whitespace-normal",
              )}
              style={
                helpInSourceRow
                  ? { minHeight: "var(--spacing-touch)" }
                  : undefined
              }
              disabled={disabled || reading}
              onClick={() => input.current?.click()}
            >
              <ImagePlus className="size-4" aria-hidden="true" />
              {t("chooseBarcodeImage")}
            </Button>
          )}
        </div>
      </div>
      {compactHelp ? (
        <details
          className={cn(
            "text-sm text-muted",
            helpInSourceRow && "min-w-0 grow basis-28 open:basis-full",
          )}
        >
          <summary
            className={cn(
              "flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded focus-ring [&::-webkit-details-marker]:hidden",
              helpInSourceRow && "px-2",
            )}
          >
            {t(helpInSourceRow ? "barcodeImageInfo" : "barcodeImageLocalRead")}
            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
          </summary>
          <div className="space-y-1 pb-2">
            {helpInSourceRow && <p>{t("barcodeImageLocalRead")}</p>}
            <p>{t("barcodeImageFormats")}</p>
          </div>
        </details>
      ) : (
        <p className="text-sm text-muted">{t("barcodeImagePrivacy")}</p>
      )}
    </div>
  );
  const aiAction = onReadWithAi && image && (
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
      {t("readSelectedImageAi")}
    </Button>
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
          {cropping && (
            <p className="text-sm text-muted">{t("barcodeCropHint")}</p>
          )}
          <div
            ref={cropFrame}
            className="relative w-fit max-w-full overflow-hidden rounded"
          >
            <button
              type="button"
              onClick={() => setFullPreview(true)}
              className="block w-fit"
              aria-label={t("barcodeImageView")}
            >
              <Image
                src={image}
                alt={t("barcodeImagePreview")}
                width={800}
                height={1000}
                unoptimized
                className={
                  cropping
                    ? "max-h-80 w-auto max-w-full rounded object-contain"
                    : "max-h-64 w-auto max-w-full rounded object-contain"
                }
              />
            </button>
            {cropping && (
              <BarcodeCropOverlay
                frame={cropFrame}
                crop={crop}
                disabled={disabled || reading}
                onChange={(value) => {
                  setCrop(value);
                  setResult(undefined);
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
        <div
          ref={resultPanel}
          role="region"
          aria-label={t("barcodeImageRead")}
          tabIndex={-1}
          className={cn(
            "space-y-3 rounded focus-ring",
            reviewPresentation === "grouped" &&
              !result.reviewRequired &&
              "rounded-lg border border-border bg-success-surface p-3",
          )}
        >
          {result.reviewRequired ? (
            <Notice
              tone="warning"
              title={t("barcodeImageReview")}
              body={t("barcodeImageReviewHint")}
            />
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm">
              {reviewPresentation === "grouped" && (
                <CheckCircle2
                  aria-hidden="true"
                  className="size-4 shrink-0 text-success"
                />
              )}
              {t("barcodeImageRead")}
            </p>
          )}
          <ul className="space-y-2">
            {result.codes.map((code) => (
              <li
                key={code}
                className="font-mono text-base font-semibold break-all"
              >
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
                  : target === "LOCATION"
                    ? "barcodeImageUseLocation"
                    : "barcodeImageUse",
                { count: result.codes.length },
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            onClick={clear}
          >
            {t("barcodeImageClear")}
          </Button>
        </div>
      )}
      {result && (
        <Button
          type="button"
          variant="ghost"
          className="min-h-12 w-full justify-between text-link"
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={() => setOptionsOpen((open) => !open)}
        >
          {t("barcodeImageOptions")}
          <ChevronDown
            aria-hidden="true"
            className={optionsOpen ? "size-4 rotate-180" : "size-4"}
          />
        </Button>
      )}
      <div
        ref={optionsPanel}
        id={optionsId}
        hidden={Boolean(result) && !optionsOpen}
        className="space-y-3"
      >
        {image && (
          <div
            className={cn(
              "space-y-3",
              reviewPresentation === "grouped" &&
                cropping &&
                "rounded-lg border border-border bg-raised p-3",
            )}
          >
            {!reading && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={cropping ? "active" : "outline"}
                  aria-expanded={cropping}
                  aria-controls={cropControlsId}
                  className="min-h-12 border border-primary"
                  disabled={disabled}
                  onClick={() => {
                    setCropping(!cropping);
                    setResult(undefined);
                  }}
                >
                  <Crop aria-hidden="true" className="size-4" />
                  {t(cropping ? "cancelBarcodeCrop" : "cropBarcodeImage")}
                </Button>
                <Button
                  type="button"
                  variant={result ? "outline" : "default"}
                  className="min-h-12 min-w-0 flex-1 whitespace-normal"
                  disabled={disabled}
                  onClick={() => {
                    if (selected.current)
                      void select(
                        selected.current,
                        cropping ? crop : undefined,
                      );
                  }}
                >
                  {t(cropping ? "readBarcodeCrop" : "readBarcodeImage")}
                </Button>
              </div>
            )}
            {cropping && (
              <details id={cropControlsId}>
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between rounded text-sm focus-ring [&::-webkit-details-marker]:hidden">
                  {t("fineCropAdjustment")}
                  <ChevronDown aria-hidden="true" className="size-4" />
                </summary>
                <BarcodeCropControls
                  crop={crop}
                  disabled={disabled || reading}
                  onChange={(value) => {
                    setCrop(value);
                    setResult(undefined);
                  }}
                />
              </details>
            )}
          </div>
        )}
        {reviewPresentation === "grouped" && aiAction}
        {sources}
        {reviewPresentation === "default" && aiAction}
      </div>
    </div>
  );
}
