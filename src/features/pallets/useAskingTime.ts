"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useBusinessClock } from "@/hooks/useBusinessClock";

/**
 * Changes as an hour of the business begins, and once more a minute later for
 * a phone whose clock runs ahead. Given to a query, it makes a page that is
 * open at 16:59 ask again at 17:00; the server decides what that means.
 * Undefined until the timezone is known.
 */
export function useAskingTime() {
  const { organization } = useWorkspace();
  const clock = useBusinessClock(organization?.timezone);
  if (!clock) return undefined;
  const [hour, minute] = clock.time.split(":");
  return `${clock.today} ${hour}${minute === "00" ? "" : "+"}`;
}
