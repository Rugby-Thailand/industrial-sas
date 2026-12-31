"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";

import { PrintSheet } from "@/components/system/PrintSheet";
import { cn } from "@/lib/utils";
import { QuotationPaper } from "./QuotationPaper";
import styles from "./QuotationPaper.module.css";

const WIDTH = 680;
type PaperProps = Omit<ComponentProps<typeof QuotationPaper>, "printed">;

/** The paper as wide as there is room for, or at its full size to read it. */
export function PaperView({
  fullSize = false,
  className,
  ...paper
}: PaperProps & {
  readonly fullSize?: boolean;
  readonly className?: string;
}) {
  const desk = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(WIDTH);
  useLayoutEffect(() => {
    const element = desk.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      setRoom(
        element.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Without a size, as in a test, it stays as drawn.
  const zoom = fullSize || room <= 0 ? 1 : Math.min(1, room / WIDTH);
  return (
    <div ref={desk} className={cn(styles.desk, "p-2.5 sm:p-5", className)}>
      <div className={styles.sheet} style={{ zoom }}>
        <QuotationPaper {...paper} />
      </div>
    </div>
  );
}

/** Opens the print window with the paper on A4. Take it away on `onDone`. */
export function PaperPrint({
  onDone,
  ready = true,
  ...paper
}: PaperProps & {
  readonly onDone: () => void;
  /** `false` while its QR code is still being drawn. */
  readonly ready?: boolean;
}) {
  return (
    <PrintSheet
      onDone={onDone}
      ready={ready}
      page="210mm 297mm"
      margin="10mm 11mm"
    >
      <QuotationPaper {...paper} printed />
    </PrintSheet>
  );
}
