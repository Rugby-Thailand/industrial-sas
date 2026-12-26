"use client";

import { useQuery_experimental } from "convex/react";
import { useMemo, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { EntryCounts, StandsInForTime } from "@/components/shell/entryCounts";
import { clientRef } from "@/lib/convex/clientRef";
import { HR_CODES } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import { UNREAD_BADGE_CAP } from "../../../convex/model/home/quickMenu";

const countRef = clientRef(api.hr.inbox.count);
const NONE = {};

/**
 * How many decisions wait for the person, read once for the menu, the phone's
 * bar and whoever else asks `EntryCounts`. Nothing is shown when nothing
 * waits, and when the server could not tell. The same answer says whether they
 * look after somebody else's team today (`StandsInForTime`).
 */
export function ApprovalsCount({ children }: { readonly children: ReactNode }) {
  const hr = useHrAccess();
  const asks =
    hr.status === "READY" &&
    hr.timezoneSupported &&
    hr.permissions.includes(HR_CODES.self);
  const today = asks ? hr.today : undefined;
  const answer = useQuery_experimental({
    query: countRef,
    args: today === undefined ? "skip" : { today },
  });
  const value =
    today !== undefined &&
    answer.status === "success" &&
    answer.data.ok &&
    answer.data.value.ok
      ? answer.data.value
      : undefined;
  const waiting = value?.waiting ?? 0;
  const count =
    waiting === "MANY" ? UNREAD_BADGE_CAP : waiting === "UNKNOWN" ? 0 : waiting;
  const counts = useMemo(
    () => (count > 0 ? { "hr.approvals": count } : NONE),
    [count],
  );
  // The query is pending too while the day itself is not known yet.
  const standsIn =
    asks && answer.status === "pending"
      ? undefined
      : value?.standsInForTime === true;
  return (
    <EntryCounts.Provider value={counts}>
      <StandsInForTime.Provider value={standsIn}>
        {children}
      </StandsInForTime.Provider>
    </EntryCounts.Provider>
  );
}
