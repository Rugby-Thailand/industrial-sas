"use client";
import { useCallback, useEffect, useRef, useState } from "react";
/** Fit the scene to the actual space left by floors, panels and the inspector. */
export function useFloorMapViewport(hasScaleRow = false) {
  const svg = useRef<SVGSVGElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const scaleElement = useRef<HTMLDivElement | null>(null);
  const [scaleWidth, setScaleWidth] = useState<number>();
  const scaleRow = useCallback((node: HTMLDivElement | null) => {
    scaleElement.current = node;
    setScaleWidth(undefined);
  }, []);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [footerHeight, setFooterHeight] = useState(0);
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries.find(
        (entry) => entry.target === element,
      )?.contentRect;
      if (box && box.width > 0 && box.height > 0)
        setSize((current) =>
          current?.width === box.width && current.height === box.height
            ? current
            : { width: box.width, height: box.height },
        );
      const footerBox = entries.find(
        (entry) => entry.target === footer.current,
      )?.contentRect;
      if (footerBox) setFooterHeight(footerBox.height);
      const rowBox = entries.find(
        (entry) => entry.target === scaleElement.current,
      )?.contentRect;
      if (rowBox)
        setScaleWidth(
          Number.isFinite(rowBox.width) && rowBox.width > 0
            ? rowBox.width
            : undefined,
        );
    });
    observer.observe(element);
    if (footer.current) observer.observe(footer.current);
    if (hasScaleRow && scaleElement.current)
      observer.observe(scaleElement.current);
    return () => observer.disconnect();
  }, [hasScaleRow]);
  return {
    svg,
    footer,
    footerHeight,
    scaleRow,
    scaleWidth,
    size,
    aspect: size ? size.height / size.width : undefined,
  };
}
