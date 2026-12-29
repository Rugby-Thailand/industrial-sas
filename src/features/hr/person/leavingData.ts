import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

import { answer } from "./personData";
import { useSteady } from "./useSteady";

interface Counted {
  readonly count: number;
  readonly more: boolean;
}
export interface TeamMember {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly userId?: string;
}
/** What somebody's leaving brings about, as `hr/leaving:preview` answers. */
export interface LeavingEffects {
  /** Why this last day cannot be saved. */
  readonly blocked?: string;
  readonly access: {
    /** Holds a role that ends by itself. */
    readonly ends: boolean;
    /** Roles somebody has to take away. */
    readonly stays: number;
    readonly until: string;
  } | null;
  readonly team: {
    readonly people: readonly TeamMember[];
    readonly more: boolean;
  };
  readonly requests: Counted;
  readonly answers: Counted;
  readonly shifts: Counted;
}

export const useLeavingEffects = (
  employeeId: string,
  lastDay: string | null,
): LeavingEffects | undefined =>
  answer<LeavingEffects>(
    useSteady(
      useQuery(
        hrRefs.leavingPreview,
        lastDay === null ? "skip" : { employeeId, lastDay },
      ),
      employeeId,
    ),
  );
