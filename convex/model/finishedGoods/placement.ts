/** Measured sizes are whole millimetres. */
interface MeasuredSize {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}
const MAX_DIMENSION_MM = 100_000;
export function validDimension(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_DIMENSION_MM
  );
}
export function measured(input: {
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
}): input is MeasuredSize {
  return (
    validDimension(input.lengthMm) &&
    validDimension(input.widthMm) &&
    validDimension(input.heightMm)
  );
}
