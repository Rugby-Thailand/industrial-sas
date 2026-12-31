import type { StatusTone } from "@/components/ui/statusTones";
import type {
  QuotationStatus,
  Rights,
  Step,
  WaitsFor,
} from "../../../convex/model/sales/quotations";

export interface QuotationTag {
  readonly tone: StatusTone;
  /** In `Sales.status`. */
  readonly key:
    | "new"
    | "toCost"
    | "question"
    | "toPrice"
    | "toApprove"
    | "toSend"
    | "sent"
    | "changeAsked"
    | "accepted"
    | "ordered"
    | "lost"
    | "dropped"
    | "lineFailed"
    | "youAsked"
    | "costSent"
    | "with";
  /** Whose name the word needs. */
  readonly step?: Step;
}

const MINE: Readonly<Partial<Record<QuotationStatus, QuotationTag>>> = {
  REQUEST: { tone: "neutral", key: "new" },
  COSTING: { tone: "accent", key: "toCost" },
  QUESTION: { tone: "warning", key: "question" },
  PRICING: { tone: "success", key: "toPrice" },
  READY: { tone: "success", key: "toSend" },
};
const EVERYBODY: Readonly<Partial<Record<QuotationStatus, QuotationTag>>> = {
  /** Only who may see profit gets this one; others read PRICING. */
  TO_APPROVE: { tone: "warning", key: "toApprove" },
  SENT: { tone: "accent", key: "sent" },
  CHANGE_ASKED: { tone: "warning", key: "changeAsked" },
  ACCEPTED: { tone: "success", key: "accepted" },
  ORDERED: { tone: "success", key: "ordered" },
  LOST: { tone: "neutral", key: "lost" },
  DROPPED: { tone: "neutral", key: "dropped" },
};

/** One word for where a quotation is, as this person sees it. */
export function quotationTag(
  { status, waitsFor }: { status: QuotationStatus; waitsFor: WaitsFor },
  rights: Rights,
): QuotationTag {
  const mine = (rights as ReadonlySet<string>).has(waitsFor);
  // The Cost maker is done, whatever the others do with it.
  if (!mine && rights.size === 1 && rights.has("COST"))
    return status === "QUESTION"
      ? { tone: "warning", key: "youAsked" }
      : { tone: "success", key: "costSent" };
  // It went by LINE only, and LINE did not deliver it.
  if (status === "SENT" && waitsFor === "CONTACT")
    return { tone: "warning", key: "lineFailed" };
  const everybody = EVERYBODY[status];
  if (everybody) return everybody;
  return mine
    ? MINE[status]!
    : { tone: "neutral", key: "with", step: waitsFor as Step };
}
