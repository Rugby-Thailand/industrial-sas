import type { PackJob } from "@/lib/convex/stockApi";

/** What the form holds. `null` is a number or a choice that is still missing. */
export interface JobDraft {
  readonly number: string;
  readonly customerId: string;
  readonly productId: string | null;
  readonly ordered: number | null;
  readonly perPallet: number | null;
  readonly deliveryOn: string;
}

export const EMPTY_JOB: JobDraft = {
  number: "",
  customerId: "",
  productId: null,
  ordered: null,
  perPallet: null,
  deliveryOn: "",
};

export const draftOf = (job: PackJob): JobDraft => ({
  number: job.number,
  customerId: job.customer.id,
  productId: job.product.productId,
  ordered: job.ordered,
  perPallet: job.perPallet,
  deliveryOn: job.deliveryOn,
});

export const sameDraft = (a: JobDraft, b: JobDraft) =>
  (Object.keys(a) as (keyof JobDraft)[]).every(
    (field) => a[field] === b[field],
  );

/** The fields of `was` that are something else now, to put them back. */
export const changedFrom = (was: JobDraft, now: JobDraft): Partial<FilledJob> =>
  Object.fromEntries(
    Object.entries(was).filter(
      ([field, value]) =>
        value !== null && value !== now[field as keyof JobDraft],
    ),
  );

export type FilledJob = {
  readonly [Field in keyof JobDraft]: NonNullable<JobDraft[Field]>;
};
/**
 * The first field that is still empty, or the whole job. A job from a photo
 * may leave its product to the office.
 */
export function filled(
  draft: JobDraft,
  productMayWait = false,
): { readonly missing: keyof JobDraft } | { readonly job: FilledJob } {
  for (const field of Object.keys(draft) as (keyof JobDraft)[]) {
    if (field === "productId" && productMayWait) continue;
    if (draft[field] === null || draft[field] === "") return { missing: field };
  }
  return { job: { ...draft, number: draft.number.trim() } as FilledJob };
}
