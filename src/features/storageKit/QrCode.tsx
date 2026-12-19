"use client";

import { lazy, Suspense } from "react";

import { cn } from "@/lib/utils";

// The encoder loads with the first code shown, not with the screens that can
// show one (the catalogue and Job scan reach this through shared parts).
const QRCodeSVG = lazy(() =>
  import("qrcode.react").then((module) => ({ default: module.QRCodeSVG })),
);

/** Keep QR contrast and its quiet zone independent of the current app theme. */
export function QrCode({
  value,
  label,
  size = 208,
  padding = 16,
  level = "L",
  className,
}: {
  readonly value: string;
  readonly label: string;
  readonly size?: number;
  readonly padding?: number;
  readonly className?: string;
  readonly level?: "L" | "M" | "Q" | "H";
}) {
  return (
    <div
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-lg bg-white",
        className,
      )}
      style={{ padding }}
    >
      <Suspense
        fallback={
          // Holds the code's exact box, so drawing it shifts nothing.
          <div
            role="img"
            aria-label={label}
            aria-busy="true"
            className="block"
            style={{ width: size, height: size }}
            data-testid="qr-code-loading"
          />
        }
      >
        <QRCodeSVG
          level={level}
          value={value}
          size={size}
          title={label}
          aria-label={label}
          role="img"
          className="block"
        />
      </Suspense>
    </div>
  );
}
