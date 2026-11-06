/** Scale annotation only: never changes scene/domain geometry. */
export function planScale({
  zoom,
  scale,
  screenUnit,
  availableWidth,
}: {
  readonly zoom: number;
  readonly scale: number;
  readonly screenUnit: number;
  /** Measured content-box width of the normal-flow ruler row. */
  readonly availableWidth: number | undefined;
}) {
  if (
    availableWidth === undefined ||
    ![zoom, scale, screenUnit, availableWidth].every(
      (v) => Number.isFinite(v) && v > 0,
    )
  )
    return null;
  // Two end-cap pixels and four clear pixels on either side. Text reserves its
  // own width above the line; it never stretches the represented distance.
  const lineAllowance = availableWidth - 10;
  if (lineAllowance <= 0) return null;
  const nominal = 5000 / 2 ** Math.ceil(Math.log2(zoom));
  const pixelsPerMm = (scale * zoom) / screenUnit;
  const nominalPixels = nominal * pixelsPerMm;
  if (
    ![nominal, pixelsPerMm, nominalPixels].every(
      (v) => Number.isFinite(v) && v > 0,
    )
  )
    return null;
  const first = Math.max(
    0,
    Math.ceil(Math.log2(nominalPixels / lineAllowance)),
  );
  // Bounded even for nonsensical geometry/measurements. No unmeasured, zero or
  // unfitting ruler is fabricated. A later valid resize can reveal it.
  for (let halves = first; halves <= 52; halves++) {
    const millimetres = nominal / 2 ** halves;
    const linePixels = millimetres * pixelsPerMm;
    if (
      !Number.isFinite(linePixels) ||
      linePixels <= 0 ||
      linePixels > lineAllowance
    )
      continue;
    // String preserves the selected Number's round-trip precision. The old
    // shared m() rounds to three decimals and can turn fractional steps into a
    // different distance or 0 m. Use mm below 1 mm to keep small steps readable.
    const distance = millimetres >= 1 ? millimetres / 1000 : millimetres;
    const unit = millimetres >= 1 ? "m" : "mm";
    if (!Number.isFinite(distance) || distance <= 0) continue;
    const label = `${distance} ${unit}`;
    // Conservative width for the existing 10px mono face; actual font and row
    // bounds are also checked in the browser. Never truncate or shrink text.
    if (label.length * 7 + 8 > availableWidth) continue;
    return { millimetres, linePixels, label };
  }
  return null;
}
