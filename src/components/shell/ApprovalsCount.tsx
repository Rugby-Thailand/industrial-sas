"use client";

import { useQuery_experimental } from "convex/react";
import { useMemo, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { EntryCounts } from "@/components/shell/entryCounts";
import { clientRef } from "@/lib/convex/clientRef";
import { HR_CODES } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import { UNREAD_BADGE_CAP } from "../../../convex/model/home/quickMenu";

const countRef = clientRef(api.hr.inbox.count);
const NONE = {};

/**
 * How many decisions wait for the person, read once for the menu, the phone's
 * bar and whoever else asks `EntryCounts`. Nothing is shown when nothing
 * waits, and when the server could not tell.
 */
export function ApprovalsCount({ children }: { readonly children: ReactNode }) {
  const hr = useHrAccess();
  const today =
    hr.status === "READY" &&
    hr.timezoneSupported &&
    hr.permissions.includes(HR_CODES.self)
      ? hr.today
      : undefined;
  const answer = useQuery_experimental({
    query: countRef,
    args: today === undefined ? "skip" : { today },
  });
  const waiting =
    today !== undefined &&
    answer.status === "success" &&
    answer.data.ok &&
    answer.data.value.ok
      ? answer.data.value.waiting
      : 0;
  const count =
    waiting === "MANY" ? UNREAD_BADGE_CAP : waiting === "UNKNOWN" ? 0 : waiting;
  const counts = useMemo(
    () => (count > 0 ? { "hr.approvals": count } : NONE),
    [count],
  );
  return <EntryCounts.Provider value={counts}>{children}</EntryCounts.Provider>;
}
