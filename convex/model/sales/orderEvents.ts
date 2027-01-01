/** What the history of an order says, and who reads which line. Pure. */
import { questionSeen, type QuestionKind, type SeesOrder } from "./orders";

export const ORDER_EVENT_KINDS = [
  "CREATED",
  "CHANGED",
  "ASKED",
  "ANSWERED",
  "REOPENED",
  "CONFIRMED",
  "AGREED",
  "REFUSED",
  "STARTED_BEFORE_AGREED",
  "DEPOSIT_CAME",
  /** Written down by mistake. */
  "DEPOSIT_TAKEN_BACK",
  /** Less came than agreed, and somebody asked if the work may start. */
  "LESS_DEPOSIT_ASKED",
  "LESS_DEPOSIT_ALLOWED",
  "LESS_DEPOSIT_REFUSED",
  "STARTED_BEFORE_DEPOSIT",
  "JOBS_MADE",
  /** With a change of the order, or when its rest was closed. */
  "JOBS_CHANGED",
  "NEW_VERSION",
  "CHANGE_STARTED",
  "CHANGE_GIVEN_UP",
  /** The change is agreed, and the order runs by it now. */
  "CHANGE_APPLIED",
  "REST_CLOSED",
  /** Everything arrived, or nothing is left to come. */
  "CLOSED",
  /** It was closed, and something came back. */
  "OPENED_AGAIN",
  "DROPPED",
  "FILE_ADDED",
  "FILE_REMOVED",
  /** Boxes that were here were booked for a delivery, or kept. */
  "STOCK_USED",
  /** Some of what waits goes on a day. */
  "SENDS",
  /** A truck took more than was sent, so less of it is asked. */
  "SEND_LESS",
  "SEND_TAKEN_BACK",
  /** The reminder: the customer was asked, or the boxes stay longer. */
  "ASKED_CUSTOMER",
  "KEPT_LONGER",
] as const;
export type OrderEventKind = (typeof ORDER_EVENT_KINDS)[number];

/** Not for the Planner, whatever they say. */
const SECRET_EVENTS: ReadonlySet<OrderEventKind> = new Set([
  "FILE_ADDED",
  "FILE_REMOVED",
  "DEPOSIT_CAME",
  "DEPOSIT_TAKEN_BACK",
  "LESS_DEPOSIT_ASKED",
  "LESS_DEPOSIT_ALLOWED",
  "LESS_DEPOSIT_REFUSED",
]);
/** Seen as a line of the history, and with the words somebody wrote. */
export function orderEventSeen(
  event: {
    readonly kind: OrderEventKind;
    readonly question?: QuestionKind | undefined;
  },
  sees: SeesOrder,
) {
  // A file of theirs shows prices, and its name may say one.
  const secret = SECRET_EVENTS.has(event.kind);
  return {
    line:
      (sees.money || !secret) &&
      (event.question === undefined || questionSeen(event.question, sees)),
    words: sees.money,
  };
}
