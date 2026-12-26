import type { hrRefs } from "@/lib/convex/hrApi";

import type { TimeGroup } from "../../../../convex/model/hr/timeStatus";
import type { HrPageRow } from "../HrPagedList";

export type TeamPerson = HrPageRow<typeof hrRefs.teamPage>;
export type TeamDay = TeamPerson["days"][number];
export type TeamPart = TimeGroup | "REST";
/** Who and when a decision is about. */
export interface TeamLine {
  readonly person: TeamPerson;
  readonly day: TeamDay;
}
