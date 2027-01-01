"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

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

const A4 = { page: "210mm 297mm", margin: "10mm 11mm" };

/**
 * On every page after the first: the number of the paper and its page, in the
 * margin. A browser without page margin boxes (Safari) prints without them.
 */
function PageMarks({ paper }: { readonly paper: PaperProps["paper"] }) {
  const version = paper.versionNo > 1 ? `  ฉบับที่ ${paper.versionNo}` : "";
  // Nothing of a number may end the text or the style.
  const number = paper.number.replace(/[^\p{L}\p{N} ._/-]/gu, "");
  return (
    <style>{`@page { @top-right { content: "${number}${version}  " counter(page) "/" counter(pages); font-size: 9px } } @page :first { @top-right { content: none } }`}</style>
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
    <PrintSheet onDone={onDone} ready={ready} {...A4}>
      <PageMarks paper={paper.paper} />
      <QuotationPaper {...paper} printed />
    </PrintSheet>
  );
}

/**
 * The paper on A4 for as long as this is up, for every way to print: a button
 * that calls `window.print()`, and the browser's own menu. An iPhone goes on
 * drawing its pages after `print()` came back, so nothing may take it away.
 */
export function PaperForPrinter(paper: PaperProps) {
  return createPortal(
    <div data-print-root="" className="hidden print:block">
      <style>{`@page { size: ${A4.page}; margin: ${A4.margin} }`}</style>
      <PageMarks paper={paper.paper} />
      <QuotationPaper {...paper} printed />
    </div>,
    document.body,
  );
}
