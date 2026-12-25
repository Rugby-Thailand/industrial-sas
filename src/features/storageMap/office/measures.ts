import type { LayoutPlan } from "@/lib/convex/stockApi";

type Measure = LayoutPlan["measures"][number];
export interface SizeEdit {
  /** Metres; `null` cannot be read yet. */
  readonly value: number | null;
  /** The plan's size counts again, not one somebody measured. */
  readonly plan: boolean;
}
export type SizeEdits = Readonly<Record<string, SizeEdit>>;
export interface SizeValue {
  readonly measureId: string;
  readonly value: number | null;
}

/** What a tape measure can say, in metres. The server has the same limits. */
export const SIZE = { min: 0.05, max: 500 };
export const isSize = (value: number | null): value is number =>
  value !== null && value >= SIZE.min && value <= SIZE.max;

export const sizeNow = (measure: Measure, edit: SizeEdit | undefined) =>
  edit ? edit.value : (measure.measured ?? measure.value);

/**
 * What to send. A size that was typed is measured, even when it is the plan's
 * own: somebody checked it. `unclear`: some text is not a size.
 */
export function changedSizes(
  measures: readonly Measure[],
  edits: SizeEdits,
): { readonly values: readonly SizeValue[]; readonly unclear: boolean } {
  const values: SizeValue[] = [];
  let unclear = false;
  for (const { id, measured } of measures) {
    const edit = edits[id];
    if (!edit) continue;
    if (edit.plan) {
      if (measured !== undefined) values.push({ measureId: id, value: null });
    } else if (!isSize(edit.value)) unclear = true;
    else if (edit.value !== measured)
      values.push({ measureId: id, value: edit.value });
  }
  return { values, unclear };
}
