/** Registers no functions. */
import type { Doc, Id } from "../_generated/dataModel";
import { numberKey } from "../model/stock/packJobs";

type Job = Doc<"stockPackJobs">;

/** What an import may change; the number only tells which job it is. */
export const IMPORTED_FIELDS = [
  "customerId",
  "productId",
  "ordered",
  "perPallet",
  "deliveryOn",
] as const;
export type ImportedField = (typeof IMPORTED_FIELDS)[number] | "number";

/** The job's values that are not what the last import said. */
export function differencesOf(job: Job) {
  const said = job.imported;
  if (!said || job.closedBecause === "CANCELLED") return [];
  return (["number", ...IMPORTED_FIELDS] as const).flatMap((field) => {
    const value = said[field];
    const same =
      value === undefined ||
      (field === "number"
        ? numberKey(String(value)) === numberKey(job.number)
        : value === job[field]);
    return same ? [] : [{ field, value: value! }];
  });
}

/** A value of a job as people read it: a customer or product by its name. */
export const valueReader =
  (
    customer: (id: Id<"customers">) => Promise<{ readonly name: string }>,
    product: (id: string) => Promise<{ readonly name: string }>,
  ) =>
  async (field: ImportedField, value: string | number) => ({
    field,
    value,
    label:
      field === "customerId"
        ? (await customer(value as Id<"customers">)).name
        : field === "productId"
          ? (await product(value as string)).name
          : null,
  });
