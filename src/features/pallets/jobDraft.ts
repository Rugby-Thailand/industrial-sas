import type { PackJob } from "@/lib/convex/stockApi";

/**
 * What the form holds. `null` is a number or a choice that is still missing.
 * Only of the day it is an answer, where the form lets somebody give it: the
 * customer has not said when. A day that is still missing is "".
 */
export interface JobDraft<Day extends string | null = string> {
  readonly number: string;
  readonly customerId: string;
  readonly productId: string | null;
  readonly ordered: number | null;
  readonly perPallet: number | null;
  readonly deliveryOn: Day;
}
/** The office can say that there is no day yet. A sheet always has one. */
export type OfficeDraft = JobDraft<string | null>;

export const EMPTY_JOB: JobDraft = {
  number: "",
  customerId: "",
  productId: null,
  ordered: null,
  perPallet: null,
  deliveryOn: "",
};

export const draftOf = (job: PackJob): OfficeDraft => ({
  number: job.number,
  customerId: job.customer.id,
  productId: job.product.productId,
  ordered: job.ordered,
  perPallet: job.perPallet,
  deliveryOn: job.deliveryOn,
});

export const sameDraft = (a: OfficeDraft, b: OfficeDraft) =>
  (Object.keys(a) as (keyof JobDraft)[]).every(
    (field) => a[field] === b[field],
  );

/** The fields of `was` that are something else now, to put them back. */
export const changedFrom = (
  was: OfficeDraft,
  now: OfficeDraft,
): Partial<FilledJob<string | null>> =>
  Object.fromEntries(
    Object.entries(was).filter(
      ([field, value]) =>
        (value !== null || field === "deliveryOn") &&
        value !== now[field as keyof JobDraft],
    ),
  );

export type FilledJob<Day extends string | null = string> = {
  readonly [Field in Exclude<keyof JobDraft, "deliveryOn">]: NonNullable<
    JobDraft[Field]
  >;
} & { readonly deliveryOn: Day };
/**
 * The first field that is still empty, or the whole job. A job from a photo
 * may leave its product to the office.
 */
export function filled<Day extends string | null>(
  draft: JobDraft<Day>,
  productMayWait = false,
): { readonly missing: keyof JobDraft } | { readonly job: FilledJob<Day> } {
  for (const field of Object.keys(draft) as (keyof JobDraft)[]) {
    if (field === "productId" && productMayWait) continue;
    if (field === "deliveryOn" && draft[field] === null) continue;
    if (draft[field] === null || draft[field] === "") return { missing: field };
  }
  return { job: { ...draft, number: draft.number.trim() } as FilledJob<Day> };
}
