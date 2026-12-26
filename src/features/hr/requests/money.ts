/** What a money request holds before it is sent, and what it still lacks. */
import { splitEvenly } from "../../../../convex/model/hr/claims";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { amountText, baht, satangOf } from "../parts/money";
import { addMonths } from "../parts/months";
import type { UploadedFile } from "../parts/useUploads";
import type { Details, MoneyKind } from "./draft";
import type { MyRequest } from "./look";

export type Category = RefValue<typeof hrRefs.expenseCategories>[number];
export type AdvanceRules = NonNullable<RefValue<typeof hrRefs.advanceSettings>>;

export interface ExpenseLine {
  readonly key: string;
  readonly amount: string;
  readonly category: string;
  /** Only from another way of asking; it goes back as it came. */
  readonly description?: string | undefined;
  readonly files: readonly UploadedFile[];
}
export interface MoneyDraft {
  /** What the money was for, or why it is needed. */
  readonly reason: string;
  readonly date: string;
  readonly lines: readonly ExpenseLine[];
  /** The salary the money comes with; null is paid on its own. */
  readonly payMonth: string | null;
  readonly costCentre?: string | undefined;
  readonly amount: string;
  readonly installments: number;
  readonly firstMonth: string;
  readonly files: readonly UploadedFile[];
}

let made = 0;
export const newLine = (category = ""): ExpenseLine => ({
  key: `line-${(made += 1)}`,
  amount: "",
  category,
  files: [],
});

/** The first pay the advance can come off, the next one where that is allowed. */
export const firstMonths = (today: string, ahead: number): readonly string[] =>
  Array.from({ length: Math.max(0, ahead) + 1 }, (_, index) =>
    addMonths(today.slice(0, 7), index),
  );

export function emptyMoney(
  today: string,
  categories: readonly Category[],
  rules: AdvanceRules | null,
): MoneyDraft {
  const months = firstMonths(today, rules?.maxMonthsAhead ?? 0);
  return {
    reason: "",
    date: today,
    // One category is no choice, so it is not asked.
    lines: [newLine(categories.length === 1 ? categories[0]!._id : "")],
    payMonth: today.slice(0, 7),
    amount: "",
    installments: 1,
    firstMonth: months[1] ?? months[0]!,
    files: [],
  };
}

/** Entered work worth asking about before it is thrown away. */
export const hasMoneyWork = (draft: MoneyDraft): boolean =>
  draft.reason.trim() !== "" ||
  draft.amount.trim() !== "" ||
  draft.files.length > 0 ||
  draft.lines.length > 1 ||
  draft.lines.some(
    (line) => line.amount.trim() !== "" || line.files.length > 0,
  );

/** Every file of the request; the server counts them together. */
export const filesHeld = (draft: MoneyDraft): number =>
  draft.lines.reduce((sum, { files }) => sum + files.length, 0) +
  draft.files.length;

export const totalOf = (draft: MoneyDraft): number =>
  draft.lines.reduce((sum, { amount }) => sum + (satangOf(amount) ?? 0), 0);

/** What comes off each month: equal parts, the first ones a satang more. */
export const deductionsOf = (draft: MoneyDraft): readonly number[] => {
  const amount = satangOf(draft.amount);
  return amount === null ? [] : splitEvenly(amount, draft.installments);
};

/** What comes off, as it is said: about how much where the months differ. */
export function deductionWords(parts: readonly number[]) {
  const first = parts[0] ?? 0;
  const even = first === (parts.at(-1) ?? 0);
  return {
    key:
      parts.length < 2
        ? ("deductOnce" as const)
        : even
          ? ("deduct" as const)
          : ("deductAbout" as const),
    values: {
      amount: baht(even ? first : Math.round(first / 100) * 100 || first),
      count: parts.length,
    },
  };
}

/** The record sent to the server; complete only when nothing is missing. */
export function moneyDetails(kind: MoneyKind, draft: MoneyDraft): Details {
  if (kind === "ADVANCE")
    return {
      kind,
      amountSatang: satangOf(draft.amount) ?? 0,
      installments: draft.installments,
      firstPayMonth: draft.firstMonth,
    };
  return {
    kind,
    title: draft.reason.trim(),
    expenseDate: draft.date,
    lines: draft.lines.map((line) => ({
      categoryId: line.category,
      amountSatang: satangOf(line.amount) ?? 0,
      attachmentIds: line.files.map((file) => file.id),
      ...(line.description === undefined
        ? {}
        : { description: line.description }),
    })),
    totalSatang: totalOf(draft),
    ...(draft.costCentre === undefined ? {} : { costCentre: draft.costCentre }),
    ...(draft.payMonth === null
      ? { settlement: "SEPARATE" as const }
      : { settlement: "PAYROLL" as const, payMonth: draft.payMonth }),
  };
}

export type MoneyMissing =
  | "amount"
  | "lineLimit"
  | "category"
  | "receipt"
  | "date"
  | "title"
  | "advanceLimit"
  | "reason"
  | "file";

/** What to fill in next, in the order of the form. */
export function moneyMissing(
  kind: MoneyKind,
  draft: MoneyDraft,
  facts: {
    readonly today: string;
    readonly categories: readonly Category[];
    readonly rules: AdvanceRules | null;
    readonly reasonRequired: boolean;
    readonly fileRequired: boolean;
  },
): MoneyMissing | null {
  if (kind === "ADVANCE") {
    const amount = satangOf(draft.amount);
    const most = facts.rules?.maxAmountSatang;
    if (amount === null) return "amount";
    if (most !== undefined && amount > most) return "advanceLimit";
    if (facts.reasonRequired && draft.reason.trim() === "") return "reason";
    return (facts.fileRequired ||
      facts.rules?.approvalDocumentRequired === true) &&
      draft.files.length === 0
      ? "file"
      : null;
  }
  for (const line of draft.lines) {
    const amount = satangOf(line.amount);
    const category = facts.categories.find(({ _id }) => _id === line.category);
    if (amount === null) return "amount";
    if (category === undefined) return "category";
    if (
      category.maxPerLineSatang !== undefined &&
      amount > category.maxPerLineSatang
    )
      return "lineLimit";
    if (category.receiptRequired && line.files.length === 0) return "receipt";
  }
  if (draft.date === "" || draft.date > facts.today) return "date";
  if (draft.reason.trim() === "") return "title";
  return facts.fileRequired &&
    draft.lines.every((line) => line.files.length === 0)
    ? "receipt"
    : null;
}

/** The draft of a money request that was sent back. */
export function moneyDraftOf(
  item: MyRequest,
  today: string,
  rules: AdvanceRules | null,
): MoneyDraft {
  const names = new Map(
    (item.source === "REQUEST" ? (item.files ?? []) : []).map((file) => [
      file.id,
      file,
    ]),
  );
  const held = (ids: readonly string[]) =>
    ids.flatMap((id) => names.get(id) ?? []);
  const base = {
    ...emptyMoney(today, [], rules),
    reason: item.reason,
  };
  const month = today.slice(0, 7);
  if (item.source !== "REQUEST") return base;
  const { details } = item;
  if (details.kind === "ADVANCE")
    return {
      ...base,
      amount: amountText(details.amountSatang),
      installments: details.installments,
      // A month that went by can no longer be the first.
      firstMonth: firstMonths(today, rules?.maxMonthsAhead ?? 0).includes(
        details.firstPayMonth,
      )
        ? details.firstPayMonth
        : base.firstMonth,
      files: [...names.values()],
    };
  if (details.kind !== "EXPENSE") return base;
  return {
    ...base,
    reason: details.title,
    date: details.expenseDate,
    costCentre: details.costCentre,
    payMonth:
      details.settlement === "SEPARATE"
        ? null
        : details.payMonth === undefined || details.payMonth < month
          ? month
          : details.payMonth,
    lines: details.lines.map((line) => ({
      ...newLine(line.categoryId),
      amount: amountText(line.amountSatang),
      description: line.description,
      files: held(line.attachmentIds),
    })),
    files: [...names.values()].filter(
      ({ id }) =>
        !details.lines.some((line) => line.attachmentIds.includes(id as never)),
    ),
  };
}
