/** What the customer said, as somebody is writing it down. */
import type { Decimal } from "../../../convex/model/procurement/money";

export interface Wish {
  readonly quantity?: Decimal | undefined;
  readonly eachSatang?: number | undefined;
}

export interface SaidDraft {
  /** The version they answered: words about another one are not these. */
  readonly versionNo: number;
  readonly name: string;
  readonly poNumber: string;
  readonly message: string;
  /** By the position of the line. */
  readonly wishes: Readonly<Record<number, Wish>>;
  /** "They want something else" is open. */
  readonly changes: boolean;
}

export const nothingSaid = (versionNo: number): SaidDraft => ({
  versionNo,
  name: "",
  poNumber: "",
  message: "",
  wishes: {},
  changes: false,
});

/** Whether words or numbers are typed that would be lost. */
export const isSaid = ({ name, poNumber, message, wishes }: SaidDraft) =>
  [name, poNumber, message].some((text) => text.trim() !== "") ||
  Object.values(wishes).some(
    ({ quantity, eachSatang }) => quantity || eachSatang !== undefined,
  );
