/**
 * The 2D floor plan's frame, in millimetres: it covers the building base and
 * the floor at its offset, with padding and a label size scaled to the
 * drawing. Shared by FloorPlan's plan view and the read-only ZoneFillMap, so
 * both draw zones in the same place.
 */
export function planFrame({
  widthMm,
  depthMm,
  baseWidthMm,
  baseDepthMm,
  offsetXMm,
  offsetYMm,
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
}) {
  const drawingWidth = Math.max(widthMm + offsetXMm, baseWidthMm, 1);
  const drawingDepth = Math.max(depthMm + offsetYMm, baseDepthMm, 1);
  const padding = Math.max(drawingWidth, drawingDepth) * 0.09;
  return {
    drawingWidth,
    drawingDepth,
    padding,
    labelSize: Math.max(drawingWidth, drawingDepth) / 38,
    viewBox: `${-padding} ${-padding} ${drawingWidth + padding * 2} ${drawingDepth + padding * 2}`,
  };
}
