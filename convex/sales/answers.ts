/**
 * What a customer may answer, and what it does. The same for Customer contact,
 * who writes it down (`sending.answer`), and for the customer's own page
 * (`customerPage.answer`).
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import {
  QUOTATION_LIMITS as LIMITS,
  type EventKind,
  type QuotationStatus,
} from "../model/sales/quotations";
import { readLines } from "./content";
import {
  defined,
  refuse,
  wholeNumber,
  words,
  type Change,
  type Quotation,
  type Refusal,
  type Version,
} from "./shared";

export type Answer = NonNullable<Quotation["answer"]>;
type Said = Pick<Answer, "kind" | "name" | "poNumber" | "message" | "wishes">;
type Typed = {
  readonly [Key in keyof Said]: Said[Key] | undefined;
} & Pick<Said, "kind">;

const ANSWERED = {
  YES: ["ACCEPTED", "ANSWERED_YES"],
  NO: ["LOST", "ANSWERED_NO"],
  CHANGE: ["CHANGE_ASKED", "ANSWERED_CHANGE"],
} as const satisfies Record<string, readonly [QuotationStatus, EventKind]>;

/** A name or a number is one line: the history puts them on lines of their own. */
const oneLine = (value: string | undefined) =>
  words(value?.replace(/[\s\p{Cc}]+/gu, " "), LIMITS.short);

/** Words with their lines, and nothing else that does not show. */
const plainText = (value: string | undefined) =>
  value
    ?.replace(/\r\n?/g, "\n")
    .replaceAll("\t", " ")
    .replace(/[^\P{Cc}\n]/gu, "");

export async function checkAnswer(
  ctx: TenantFunctionContext,
  version: Pick<Version, "_id">,
  typed: Typed,
  /** A new price after the last day needs no words: the day says enough. */
  { mayBeEmpty = false }: { readonly mayBeEmpty?: boolean } = {},
): Promise<Result<Said, Refusal>> {
  const { kind } = typed;
  const name = oneLine(typed.name);
  if (name === null) return refuse("FIELD_INVALID", "name");
  const poNumber = oneLine(typed.poNumber);
  if (poNumber === null) return refuse("FIELD_INVALID", "poNumber");
  const message = words(plainText(typed.message), LIMITS.text);
  if (message === null) return refuse("FIELD_INVALID", "message");
  const wishes = typed.wishes?.length ? typed.wishes : undefined;
  if (wishes && (kind !== "CHANGE" || wishes.length > LIMITS.lines))
    return refuse("FIELD_INVALID", "wishes");
  if (kind === "CHANGE" && !wishes && !message && !mayBeEmpty)
    return refuse("FIELD_INVALID", "message");
  if (wishes) {
    const lines = (await readLines(ctx, version._id)).length;
    const places = new Set(wishes.map(({ position }) => position));
    for (const [index, { position, eachSatang, quantity }] of wishes.entries())
      if (
        places.size !== wishes.length ||
        !wholeNumber(position, 0, lines - 1) ||
        // It wishes for nothing, and our own page would show a price of 0.
        (eachSatang === undefined && quantity === undefined) ||
        (eachSatang !== undefined &&
          !wholeNumber(eachSatang, 1, LIMITS.eachSatang)) ||
        (quantity !== undefined &&
          (!wholeNumber(quantity.units, 1, LIMITS.quantityUnits) ||
            !wholeNumber(quantity.scale, 0, LIMITS.quantityScale)))
      )
        return refuse("FIELD_INVALID", `wishes.${index}`);
  }
  return ok(defined({ kind, name, poNumber, message, wishes }));
}

/** Writes the history, and gives what the quotation gets. */
export async function takeAnswer(
  quotation: Pick<Quotation, "_id" | "versionNo">,
  said: Said,
  log: Change["log"],
  by: Pick<Answer, "byUserId" | "byLink" | "at">,
) {
  const [status, event] = ANSWERED[said.kind];
  await log(quotation, event, {
    text:
      [said.name, said.poNumber, said.message].filter(Boolean).join("\n") ||
      undefined,
  });
  return {
    status,
    answer: { ...said, ...by, versionNo: quotation.versionNo } satisfies Answer,
  };
}

const plain = ({ kind, name, poNumber, message, wishes }: Said) =>
  JSON.stringify([
    kind,
    name ?? null,
    poNumber ?? null,
    message ?? null,
    (wishes ?? []).map(({ position, quantity, eachSatang }) => [
      position,
      quantity ? [quantity.units, quantity.scale] : null,
      eachSatang ?? null,
    ]),
  ]);
/** The same words for the same version: a second tap. */
export const isSameAnswer = (
  before: Answer | undefined,
  versionNo: number,
  said: Said,
) => before?.versionNo === versionNo && plain(before) === plain(said);
