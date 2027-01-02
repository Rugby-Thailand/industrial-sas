/**
 * What customers say went wrong, and what a month of it looks like. Pure.
 */
import { fail, ok, type Result } from "../result";
import { isDate, requiredText } from "./records";

export const PROBLEM_KINDS = [
  "MISSING",
  "TOO_MANY",
  "BAD_QUALITY",
  "WRONG_PRODUCT",
  "OTHER",
] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

/** What was done about it. */
export const PROBLEM_FIXES = [
  "SENT_AGAIN",
  "TOOK_BACK",
  "MONEY_BACK",
  "EXPLAINED",
  "OTHER",
] as const;
export type ProblemFix = (typeof PROBLEM_FIXES)[number];

export const PROBLEM_STATUSES = ["OPEN", "DONE"] as const;

export const PROBLEM_LIMITS = {
  words: 2_000,
  jobs: 20,
  jobNumber: 60,
  products: 20,
  /** Photos, also those that stay in a chat. */
  files: 10,
  /** Messages of a chat that one problem comes from. */
  messages: 20,
  quantity: 1_000_000,
  /** Characters of the words a list shows. */
  preview: 160,
} as const;

type FieldError = { code: "FIELD_INVALID"; field: string };
const invalid = (field: string) =>
  fail<FieldError>({ code: "FIELD_INVALID", field });

export interface ProblemInput {
  readonly receivedOn: string;
  readonly kind: ProblemKind;
  /** What the customer said, in their words. */
  readonly words: string;
  readonly quantity?: number | undefined;
  /** Job numbers as written on the ticket. */
  readonly jobs: readonly string[];
}

export const isPieces = (quantity: number) =>
  Number.isSafeInteger(quantity) &&
  quantity >= 1 &&
  quantity <= PROBLEM_LIMITS.quantity;

export const distinctJobs = (jobs: readonly string[]) => [
  ...new Set(jobs.map((job) => job.trim()).filter(Boolean)),
];

/** The day it is where the day starts first: nobody hears of it later. */
const latestDay = (now: number) =>
  new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);

export function validateProblem(
  input: ProblemInput,
  now: number,
): Result<ProblemInput, FieldError> {
  if (!isDate(input.receivedOn) || input.receivedOn > latestDay(now))
    return invalid("receivedOn");
  const words = requiredText(input.words, PROBLEM_LIMITS.words);
  if (!words) return invalid("words");
  if (input.quantity !== undefined && !isPieces(input.quantity))
    return invalid("quantity");
  const jobs = distinctJobs(input.jobs);
  if (
    jobs.length > PROBLEM_LIMITS.jobs ||
    jobs.some((job) => job.length > PROBLEM_LIMITS.jobNumber)
  )
    return invalid("jobs");
  return ok({
    receivedOn: input.receivedOn,
    kind: input.kind,
    words,
    quantity: input.quantity,
    jobs,
  });
}

/** One of the shortcuts is enough; "something else" has to say what. */
export function validateFix(input: {
  readonly what: ProblemFix;
  readonly words?: string | undefined;
}): Result<{ what: ProblemFix; words?: string }, FieldError> {
  const words = input.words?.trim();
  if (words ? words.length > PROBLEM_LIMITS.words : input.what === "OTHER")
    return invalid("words");
  return ok({ what: input.what, ...(words ? { words } : {}) });
}

/** At most so many characters, never cut before a Thai vowel or tone mark. */
export function startOf(text: string, most: number): string {
  let end = most;
  // Such a mark belongs to the letter before it; the second half of an emoji
  // belongs to the first.
  while (end > 0 && /^[\p{M}\u{dc00}-\u{dfff}]/u.test(text.slice(end, end + 2)))
    end -= 1;
  return text.slice(0, end);
}

/** The start of the words, for a list. */
export function preview(words: string): string {
  const line = words.replace(/\s+/gu, " ").trim();
  return line.length <= PROBLEM_LIMITS.preview
    ? line
    : `${startOf(line, PROBLEM_LIMITS.preview).trimEnd()}…`;
}

export const isMonth = (month: string) =>
  /^\d{4}-\d{2}$/.test(month) && isDate(`${month}-01`);

/** Every day of it, as text sorts: no month has a 32nd. */
export const monthRange = (month: string) => ({
  first: `${month}-01`,
  last: `${month}-31`,
});

export interface MonthRow {
  readonly kind: ProblemKind;
  readonly quantity?: number | undefined;
  readonly customerId: string;
  readonly productIds: readonly string[];
}
export interface MonthGroup<Key extends string = string> {
  readonly key: Key;
  readonly problems: number;
  readonly pieces: number;
}

/** The most problems first, then the most pieces. */
const byProblems = (a: MonthGroup, b: MonthGroup) =>
  b.problems - a.problems ||
  b.pieces - a.pieces ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

function grouped<Key extends string>(
  rows: readonly MonthRow[],
  keysOf: (row: MonthRow) => readonly Key[],
): readonly MonthGroup<Key>[] {
  const groups = new Map<Key, { problems: number; pieces: number }>();
  for (const row of rows)
    for (const key of new Set(keysOf(row))) {
      const group = groups.get(key) ?? { problems: 0, pieces: 0 };
      group.problems += 1;
      group.pieces += row.quantity ?? 0;
      groups.set(key, group);
    }
  return [...groups]
    .map(([key, group]) => ({ key, ...group }))
    .sort(byProblems);
}

/**
 * Counts of one month. A problem about two products counts once for each, so
 * the products do not add up to the month.
 */
export const summarizeMonth = (rows: readonly MonthRow[]) => ({
  problems: rows.length,
  pieces: rows.reduce((sum, { quantity }) => sum + (quantity ?? 0), 0),
  /** Nobody said how many: `pieces` is without them. */
  withoutPieces: rows.filter(({ quantity }) => quantity === undefined).length,
  kinds: grouped(rows, ({ kind }) => [kind]),
  customers: grouped(rows, ({ customerId }) => [customerId]),
  products: grouped(rows, ({ productIds }) => productIds),
  noProduct: rows.filter(({ productIds }) => productIds.length === 0).length,
});
