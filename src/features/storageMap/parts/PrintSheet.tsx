"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * Something for paper. It opens the print window as soon as it is there and
 * says when that closes; take it away then. On the screen it is not seen.
 * While it is up, only this is printed (`data-print-root` in globals.css).
 */
export function PrintSheet({
  children,
  onDone,
  ready = true,
  className,
}: {
  readonly children: ReactNode;
  readonly onDone: () => void;
  /** More is still being drawn: the print window waits for it. */
  readonly ready?: boolean;
  readonly className?: string;
}) {
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    const finished = () => done.current();
    if (!ready) return;
    window.addEventListener("afterprint", finished);
    // QR codes and fonts are drawn a moment after the page.
    let open = true;
    void document.fonts.ready.then(() =>
      requestAnimationFrame(() => {
        if (open) window.print();
      }),
    );
    return () => {
      open = false;
      window.removeEventListener("afterprint", finished);
    };
  }, [ready]);
  return createPortal(
    <div
      data-print-root=""
      className={cn("hidden text-sm leading-5 print:block", className)}
    >
      {children}
    </div>,
    document.body,
  );
}
