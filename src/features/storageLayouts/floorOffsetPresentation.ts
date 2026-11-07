/** Selects explanatory copy only; movement and validation use their existing rules. */
export function floorOffsetFillsBase({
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
  return (
    [widthMm, depthMm, baseWidthMm, baseDepthMm].every(
      (value) => Number.isFinite(value) && value > 0,
    ) &&
    widthMm === baseWidthMm &&
    depthMm === baseDepthMm &&
    offsetXMm === 0 &&
    offsetYMm === 0
  );
}
