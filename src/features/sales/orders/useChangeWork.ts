"use client";

import { useQuery_experimental } from "@/lib/convex/react";
import { orderRefs, type ChangeWorkPlan, type OrderDetail } from "./orderApi";

export interface ChangeWork {
  /** `null` while it loads, or when it could not be read. */
  readonly plan: ChangeWorkPlan | null;
  readonly failed: boolean;
  /**
   * What somebody changed by hand, exactly as the page shows it: confirming
   * sends it back, so nothing else is ever overwritten.
   */
  readonly seen: {
    readonly jobsSeen?: {
      jobId: NonNullable<ChangeWorkPlan["jobs"][number]["jobId"]>;
      rev: number;
    }[];
    readonly shipmentsSeen?: {
      shipmentId: NonNullable<ChangeWorkPlan["stock"][number]["shipmentId"]>;
      rev: number;
    }[];
  };
}

/** What the change does to the jobs and boxes, before anybody confirms it. */
export function useChangeWork(
  /** The change that is looked at; `null` when there is none. */
  order: Pick<OrderDetail, "orderId"> | null,
  today: string | undefined,
  /** What stock lacks is made new. */
  makeMissing = false,
): ChangeWork {
  const answer = useQuery_experimental({
    query: orderRefs.work,
    args:
      order && today
        ? {
            orderId: order.orderId,
            today,
            ...(makeMissing ? { makeMissing } : {}),
          }
        : "skip",
  });
  const plan =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const jobsSeen = (plan?.jobs ?? []).flatMap(({ jobId, byHand }) =>
    jobId && byHand ? [{ jobId, rev: byHand.rev }] : [],
  );
  const shipmentsSeen = (plan?.stock ?? []).flatMap(({ shipmentId, byHand }) =>
    shipmentId && byHand ? [{ shipmentId, rev: byHand.rev }] : [],
  );
  return {
    plan,
    failed:
      answer.status === "error" ||
      (answer.status === "success" && !answer.data.ok),
    seen: {
      ...(jobsSeen.length > 0 ? { jobsSeen } : {}),
      ...(shipmentsSeen.length > 0 ? { shipmentsSeen } : {}),
    },
  };
}
