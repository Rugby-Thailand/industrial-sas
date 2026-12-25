/** Batch summaries show what is left, with what is no longer here beside it. */
export function shippedText(
  label: string,
  row: { shippedQuantity?: number | undefined },
  unit: string,
) {
  return row.shippedQuantity
    ? ` · ${label}: ${row.shippedQuantity} ${unit}`
    : "";
}
