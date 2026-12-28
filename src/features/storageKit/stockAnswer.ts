import { ConvexError } from "convex/values";
import {
  readAuthorizationRefusal,
  type AuthorizationRefusal,
} from "@/lib/authorization/refusalMessage";

type Values = Readonly<Record<string, string | number>>;
export interface StockRefusal {
  readonly code: string;
  readonly field?: string | undefined;
  readonly values?: Values | undefined;
}
export interface StockDone {
  readonly documentId: string;
  /** For Undo. Missing when nothing of the stock changed. */
  readonly historyId?: string | undefined;
  /** The revision after this change. Only jobs on pallets have it. */
  readonly rev?: number | undefined;
  /** Of the settings after this change. Only saving them has it. */
  readonly version?: number | undefined;
  /** What left, for its delivery note. Only a shipment that was sent has it. */
  readonly dispatchId?: string | undefined;
  /** New pallets that wait for a place, after goods came in. */
  readonly palletIds?: readonly string[] | undefined;
  /** More than one change can do was asked for: this many are still to do. */
  readonly left?: number | undefined;
  /** Fetched straight onto the truck, as 1: the waiting area took no more. */
  readonly straight?: number | undefined;
  /** So many more fit on this truck. */
  readonly room?: number | undefined;
  /** A count left these pallets alone, as they changed since. */
  readonly skipped?: number | undefined;
  /** Pallets that a count found, and that now need a place. */
  readonly waiting?: number | undefined;
}
/** The answer of every stock command, see `stockCommand` on the server. */
type Answer =
  | ({ readonly written: true } & StockDone)
  | { readonly written: false; readonly error: StockRefusal };

/**
 * Waits for the server. What it said when it rolled everything back is an
 * answer like any other, not a lost connection: a retry is a new request.
 */
export async function answerOf(sent: Promise<unknown>): Promise<unknown> {
  try {
    return await sent;
  } catch (error) {
    const data: unknown = error instanceof ConvexError ? error.data : null;
    if (!data || typeof data !== "object" || !("code" in data)) throw error;
    return { ok: true, value: { written: false, error: data } };
  }
}

/** What it did, or why it did not. `denied` is a refusal of rights. */
export function readStockAnswer(outcome: unknown): {
  readonly done?: StockDone;
  readonly refused?: StockRefusal;
  readonly denied?: AuthorizationRefusal;
} {
  const denied = readAuthorizationRefusal(outcome);
  if (denied) return { denied, refused: { code: denied.reason } };
  const answer = (outcome as { readonly value?: Answer }).value;
  return answer?.written
    ? { done: answer }
    : { refused: answer?.error ?? { code: "UNKNOWN" } };
}
