import type { Id } from "../../../convex/_generated/dataModel";
import type { api } from "../../../convex/_generated/api";
import {
  PROBLEM_LIMITS,
  distinctJobs,
  isPieces,
  startOf,
  type ProblemKind,
} from "../../../convex/model/customers/problems";
import type { RefValue } from "@/lib/convex/clientRef";

/** What AI found in a picture or in pasted words, and how sure it is. */
export type ProblemFound = Extract<
  RefValue<typeof api.customers.problemAi.propose>,
  { readonly ok: true }
>["value"];

export interface ProblemCustomer {
  readonly customerId: Id<"customers">;
  readonly name: string;
}
interface Values {
  readonly customer: ProblemCustomer | null;
  readonly kind: ProblemKind | null;
  readonly words: string;
  readonly quantity: string;
  /** As typed, split by commas. */
  readonly jobs: string;
  readonly products: readonly {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly name: string;
  }[];
  /** Empty: today. */
  readonly receivedOn: string;
  /** Photos that are saved with the problem already. */
  readonly files: readonly Id<"customerDocuments">[];
  /** Photos of the chat that a new problem does not take along. */
  readonly leftOut: readonly Id<"customerLineMessages">[];
}
export type ProblemField = keyof Values;
export interface ProblemDraft extends Values {
  /** TYPED: a person's own. UNSURE: read by AI, and somebody has to look. */
  readonly marks: Partial<Record<ProblemField, "TYPED" | "UNSURE">>;
  /** There were more words than are kept. */
  readonly cut: boolean;
}

/** As many of the words as can be saved, and whether that is not all. */
export const keptWords = (words: string) => ({
  words: startOf(words, PROBLEM_LIMITS.words),
  cut: words.length > PROBLEM_LIMITS.words,
});

export const EMPTY_PROBLEM: ProblemDraft = {
  customer: null,
  kind: null,
  words: "",
  quantity: "",
  jobs: "",
  products: [],
  receivedOn: "",
  files: [],
  leftOut: [],
  marks: {},
  cut: false,
};

const isEmpty = (value: Values[ProblemField]) =>
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** What a person enters. The products are the customer's, so they go too. */
export function typed(
  draft: ProblemDraft,
  change: Partial<Values>,
): ProblemDraft {
  const moved =
    change.customer !== undefined &&
    change.customer?.customerId !== draft.customer?.customerId;
  const marks = { ...draft.marks };
  for (const field of Object.keys(change) as ProblemField[])
    marks[field] = "TYPED";
  if (moved) delete marks.products;
  return {
    ...draft,
    ...(moved ? { products: [] } : {}),
    ...change,
    ...(change.words === undefined ? {} : keptWords(change.words)),
    marks,
  };
}

/**
 * The draft with what AI found, in the fields nobody filled. Words of a second
 * picture go under those of the first, as a chat is often two screenshots.
 * `askedFor`: the customer it was asked about.
 */
export function filledIn(
  draft: ProblemDraft,
  found: ProblemFound,
  askedFor: string | undefined,
): ProblemDraft {
  const marks = { ...draft.marks };
  const values: { -readonly [Field in ProblemField]?: Values[Field] } = {};
  const put = <Field extends ProblemField>(
    field: Field,
    value: Values[Field],
    sure: boolean,
  ) => {
    values[field] = value;
    if (sure) delete marks[field];
    else marks[field] = "UNSURE";
  };
  const free = (field: ProblemField) =>
    marks[field] !== "TYPED" && isEmpty(draft[field]);

  const { customer, kind, quantity, jobs, products, words } = found;
  if (customer && free("customer"))
    put(
      "customer",
      { customerId: customer.customerId, name: customer.name },
      customer.sure,
    );
  if (kind && free("kind")) put("kind", kind.value, kind.sure);
  if (quantity && free("quantity"))
    put("quantity", String(quantity.value), quantity.sure);
  // Both were looked up for one customer, who may have been changed since.
  const sameCustomer =
    (values.customer ?? draft.customer)?.customerId ===
    (customer?.customerId ?? askedFor);
  if (jobs && sameCustomer && free("jobs"))
    put("jobs", jobs.value.join(", "), jobs.sure);
  if (products && sameCustomer && free("products"))
    put("products", products.value, products.sure);
  let { cut } = draft;
  if (
    words &&
    marks.words !== "TYPED" &&
    !draft.words.includes(words.value.trim())
  ) {
    const kept = keptWords(
      [draft.words, words.value.trim()].filter(Boolean).join("\n"),
    );
    cut = kept.cut;
    put("words", kept.words, words.sure && marks.words !== "UNSURE");
  }
  return Object.keys(values).length
    ? { ...draft, ...values, marks, cut }
    : draft;
}

export const jobsOf = (draft: ProblemDraft) =>
  distinctJobs(draft.jobs.split(/[\n,]/));

/** The pieces; undefined when nothing is entered, null when it is no number. */
export function piecesOf({ quantity }: ProblemDraft) {
  const text = quantity.replaceAll(",", "").trim();
  if (text === "") return undefined;
  return isPieces(Number(text)) ? Number(text) : null;
}

/** Whether there is anything to save that is not saved yet. */
export const sameProblem = (one: ProblemDraft, other: ProblemDraft) =>
  JSON.stringify({ ...one, marks: {}, cut: false }) ===
  JSON.stringify({ ...other, marks: {}, cut: false });
