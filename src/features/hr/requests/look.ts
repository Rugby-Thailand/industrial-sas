import { CircleCheck, Clock, Undo2, X, type LucideIcon } from "lucide-react";

import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { ROUTES } from "@/lib/navigation";

export { KIND_ICON } from "../parts/requestKinds";

type MyRequests = Extract<
  RefValue<typeof hrRefs.myRequests>,
  { readonly ok: true }
>;
export type MyRequest = MyRequests["items"][number];
export type RequestKind = MyRequest["kind"];
export type RequestStatus = MyRequest["status"];

export const STATUS_LOOK: Readonly<
  Record<RequestStatus, { readonly icon: LucideIcon; readonly ink: string }>
> = {
  PENDING: { icon: Clock, ink: "text-pending" },
  RETURNED: { icon: Undo2, ink: "text-warning" },
  REJECTED: { icon: X, ink: "text-danger" },
  APPROVED: { icon: CircleCheck, ink: "text-success" },
  WITHDRAWN: { icon: X, ink: "text-muted" },
  CANCELLATION_REQUESTED: { icon: Clock, ink: "text-pending" },
  CANCELLED: { icon: X, ink: "text-muted" },
};

/** Waiting for an answer, or for the person to correct it. */
export const isOpen = ({ status }: Pick<MyRequest, "status">): boolean =>
  status === "PENDING" ||
  status === "RETURNED" ||
  status === "CANCELLATION_REQUESTED";

/** Sent back, so whoever sent it may correct it and send it again. */
export const takesCorrection = ({
  status,
}: Pick<MyRequest, "status">): boolean => status === "RETURNED";
export const correctHref = (item: Pick<MyRequest, "id">): string =>
  `${ROUTES.hrRequests}?edit=${encodeURIComponent(item.id)}`;

/** The time fix form with its day filled in. */
export const fixHref = (date: string): string =>
  `${ROUTES.hrRequests}?kind=fix&date=${date}`;
export const SENT_HREF = `${ROUTES.hrRequests}?view=sent`;
/** The page of one request; null for a kind that shows all in the list. */
export const requestHref = (
  item: Pick<MyRequest, "source" | "id">,
): string | null =>
  item.source === "LEAVE"
    ? `${ROUTES.hrLeave}/${encodeURIComponent(item.id)}`
    : item.source === "CORRECTION"
      ? `${ROUTES.hrRequests}/${encodeURIComponent(item.id)}`
      : null;

/** A field in the form is a line to write on, not a box. */
export const FIELD_LINE =
  "rounded-none border-0 border-b border-input bg-transparent px-1 disabled:bg-transparent";
