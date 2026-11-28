"use client";

import { Printer, QrCode as QrIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { QrCode } from "@/features/storageKit/QrCode";
import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";

/** One printable label: the spot itself or one of its exact positions. */
type Label = {
  readonly key: string;
  readonly code: string;
  readonly name: string;
  readonly qrValue: string;
};

/** Every label a floor needs: each spot, then its named exact positions. */
export function floorLabels(zones: readonly StorageZoneRow[]): Label[] {
  return zones.flatMap((zone) => [
    {
      key: zone.locationId,
      code: zone.code,
      name: zone.label,
      qrValue: zone.qrValue,
    },
    ...zone.positions
      .filter((position) => !position.isDefault)
      .map((position) => ({
        key: position.locationId,
        code: position.code,
        name: position.label,
        qrValue: position.qrValue,
      })),
  ]);
}

/**
 * A spot's QR on demand (UX-124): cards no longer carry inline codes. The
 * shared Dialog owns Back, so native Back closes it before leaving the page.
 */
export function SpotQrButton({
  code,
  name,
  qrValue,
}: {
  readonly code: string;
  readonly name: string;
  readonly qrValue: string;
}) {
  const t = useTranslations("StorageLayouts");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 min-w-11 px-0 sm:px-3"
          aria-label={t("layoutActions.labels.showQr", { code })}
        >
          <QrIcon aria-hidden="true" className="size-4" />
          <span aria-hidden="true" className="hidden sm:inline">
            QR
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent size="sm" closeLabel={t("closeDialog")}>
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription className="font-mono">{code}</DialogDescription>
        </DialogHeader>
        <QrCode
          value={qrValue}
          label={t("qrForZone", { code })}
          className="mx-auto"
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The print window's only stylesheet: every layout and typography rule the
 * labels need, keyed on data attributes. The copy carries no app classes
 * (Tailwind is not loaded there), so nothing depends on them.
 */
const PRINT_CSS = `
@page { margin: 10mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Thai", sans-serif; font-size: 10pt; line-height: 1.3; }
[data-label-sheet] { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; max-height: none; overflow: visible; }
[data-label] { margin: 0; break-inside: avoid; border: 1px solid #999; border-radius: 2mm; padding: 3mm; text-align: center; }
[data-label] > div { display: inline-grid; place-items: center; background: #fff; padding: 2mm; }
[data-label] svg { display: block; width: 40mm; height: 40mm; }
figcaption { margin-top: 2mm; }
[data-label-code] { display: block; font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-size: 10pt; font-weight: 600; overflow-wrap: anywhere; }
[data-label-name] { display: block; font-size: 9pt; margin-top: 1mm; overflow-wrap: anywhere; color: #333; }
`;

/**
 * Copies the rendered label sheet into a print-only window, built with DOM
 * APIs (no HTML strings), so nothing else on the page prints and the app's
 * state is untouched. Returns false when the browser blocked the window.
 */
function printSheet(sheet: HTMLElement, title: string): boolean {
  const target = window.open("", "_blank");
  if (!target) return false;
  target.opener = null;
  const page = target.document;
  page.title = title;
  const style = page.createElement("style");
  style.textContent = PRINT_CSS;
  page.head.append(style);
  const copy = page.importNode(sheet, true) as HTMLElement;
  // Print styles come only from PRINT_CSS: drop app classes and inline
  // styles (padding from the on-screen QR frame) from the copy.
  for (const element of [copy, ...copy.querySelectorAll("*")]) {
    element.removeAttribute("class");
    if (element.tagName !== "svg" && !element.closest("svg"))
      element.removeAttribute("style");
  }
  page.body.append(copy);
  target.focus();
  target.print();
  return true;
}

/**
 * Batch QR labels for one floor (UX-124): open, review, Print. Read-only:
 * no write is made, and the dialog's Back entry closes it like any other.
 */
export function PrintFloorLabels({
  floorNumber,
  zones,
  iconOnly = false,
}: {
  readonly floorNumber: number;
  readonly zones: readonly StorageZoneRow[];
  /** A map-toolbar action: icon with tooltip and the same accessible name. */
  readonly iconOnly?: boolean;
}) {
  const t = useTranslations("StorageLayouts");
  const sheet = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState(false);
  const labels = floorLabels(zones);
  if (labels.length === 0) return null;
  const title = t("layoutActions.labels.title", { floor: floorNumber });
  return (
    <Dialog onOpenChange={() => setBlocked(false)}>
      <DialogTrigger asChild>
        {iconOnly ? (
          <IconButton
            label={t("layoutActions.labels.printFloor", {
              floor: floorNumber,
            })}
            tooltip={t("layoutActions.labels.printShort")}
          >
            <Printer aria-hidden="true" className="size-4" />
          </IconButton>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="shrink-0 px-3"
            aria-label={t("layoutActions.labels.printFloor", {
              floor: floorNumber,
            })}
          >
            <Printer aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">
              {t("layoutActions.labels.printShort")}
            </span>
          </Button>
        )}
      </DialogTrigger>
      <DialogContent size="lg" closeLabel={t("closeDialog")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t("layoutActions.labels.description", { count: labels.length })}
          </DialogDescription>
        </DialogHeader>
        <div
          ref={sheet}
          data-label-sheet
          data-testid="floor-label-sheet"
          className="grid max-h-[55dvh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3"
        >
          {labels.map((label) => (
            <figure
              key={label.key}
              data-label
              className="rounded-lg border border-border p-2 text-center"
            >
              <QrCode
                value={label.qrValue}
                label={t("qrForZone", { code: label.code })}
                size={112}
                padding={6}
                level="M"
                className="max-w-full grid-cols-1 [&>svg]:h-auto [&>svg]:max-w-full"
              />
              <figcaption>
                <span
                  data-label-code
                  className="mt-1 block font-mono text-xs font-semibold break-all"
                >
                  {label.code}
                </span>
                {label.name === label.code ? null : (
                  <span
                    data-label-name
                    className="block text-xs break-words text-muted"
                  >
                    {label.name}
                  </span>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
        {blocked ? (
          <Notice
            tone="warning"
            role="alert"
            title={t("layoutActions.labels.popupBlocked")}
          />
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              if (sheet.current) setBlocked(!printSheet(sheet.current, title));
            }}
          >
            <Printer aria-hidden="true" className="size-4" />
            {t("layoutActions.labels.print")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
