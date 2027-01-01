"use client";

import { lazy, Suspense, useEffect, useRef } from "react";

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
  onDrawn,
}: {
  readonly value: string;
  readonly label: string;
  readonly size?: number;
  readonly padding?: number;
  readonly className?: string;
  readonly level?: "L" | "M" | "Q" | "H";
  /** The code is there, not only its room: a printer can start. */
  readonly onDrawn?: () => void;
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
        {onDrawn ? <Drawn onDrawn={onDrawn} /> : null}
      </Suspense>
    </div>
  );
}

/** Beside the code in its Suspense, so it is there when the code is. */
function Drawn({ onDrawn }: { readonly onDrawn: () => void }) {
  const tell = useRef(onDrawn);
  useEffect(() => tell.current(), []);
  return null;
}
