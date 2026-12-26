/** The state of the caller's clock, and what it offers now. */
import type { IsoDate } from "../model/hr/calendar";
import type { DayPlan } from "../model/hr/schedule";
import { definedFields, type AttendanceDay } from "./shared";

export type SelfState =
  | {
      readonly kind: "CLOCKED_IN";
      readonly openDay?: AttendanceDay | undefined;
      readonly day: AttendanceDay;
      readonly plan: DayPlan;
    }
  | {
      readonly kind: "UNRESOLVED_OPEN";
      readonly currentArrivalAllowed: boolean;
      readonly openDay: AttendanceDay;
      readonly date: IsoDate;
      readonly plan: DayPlan;
      readonly day: AttendanceDay | null;
    }
  | {
      readonly kind: "OUTSIDE_EMPLOYMENT";
      readonly date: IsoDate;
      readonly plan: DayPlan;
      readonly day: AttendanceDay | null;
      /**
       * True when `day` is a still-open clock-in whose business date HR has
       * since moved outside employment: it may not be clocked out.
       */
      readonly openClockIn: boolean;
    }
  | {
      readonly kind: "CLOCKED_OUT" | "NONWORKING" | "NOT_CLOCKED_IN";
      readonly openDay?: AttendanceDay | undefined;
      readonly date: IsoDate;
      readonly plan: DayPlan;
      readonly day: AttendanceDay | null;
    };

/** The next tap, and what stands in its way. The commands check it again. */
export function clockOffer(state: SelfState) {
  const onLeave =
    state.day?.approvedLeaveRequestId !== undefined &&
    state.day.clockInAt === undefined;
  const openDay = "openDay" in state ? state.openDay : undefined;
  return {
    nextAction:
      state.kind === "CLOCKED_IN"
        ? ("CLOCK_OUT" as const)
        : !onLeave &&
            ((state.kind === "UNRESOLVED_OPEN" &&
              state.currentArrivalAllowed) ||
              state.kind === "NOT_CLOCKED_IN" ||
              state.kind === "NONWORKING")
          ? ("CLOCK_IN" as const)
          : ("NONE" as const),
    ...definedFields({
      onLeave: onLeave || undefined,
      openDay:
        openDay === undefined
          ? undefined
          : {
              businessDate: openDay.businessDate,
              ...definedFields({ clockInAt: openDay.clockInAt }),
              pendingCorrection: openDay.pendingCorrectionId !== undefined,
            },
    }),
  };
}
