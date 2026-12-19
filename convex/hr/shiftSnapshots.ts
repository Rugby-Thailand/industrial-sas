/** Optional shift settings, and the copy of a shift one date keeps. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { IsoDate } from "../model/hr/calendar";
import { validateFixedTimes, type FixedTimes } from "../model/hr/roster";
import { periodOn, shiftOptionsError } from "../model/hr/shiftOptions";
import { storedOptions, type RosterRow } from "./plans";
import { shiftOptions, shiftPeriods } from "./schema/roster";
import { fail, type Refusal } from "./shared";

type Shift = Doc<"hrShifts">;
type Snapshot = NonNullable<RosterRow["shift"]>;

/** Left out means unchanged; null removes. Older clients send neither. */
export const shiftExtraArgs = {
  options: v.optional(v.union(v.null(), shiftOptions)),
  periods: v.optional(v.union(v.null(), shiftPeriods)),
};

export function shiftExtras(
  times: FixedTimes,
  args: {
    readonly options?: Shift["options"] | null | undefined;
    readonly periods?: Shift["periods"] | null | undefined;
  },
  before: Shift | null,
): Refusal | Pick<Shift, "options" | "periods"> {
  const options =
    args.options === undefined ? before?.options : (args.options ?? undefined);
  const periods =
    args.periods === undefined ? before?.periods : (args.periods ?? undefined);
  const error = shiftOptionsError(
    times,
    options,
    periods,
    (period) => validateFixedTimes(period).ok,
  );
  if (error !== null) return fail(error.code, error.field);
  return {
    options: storedOptions(options).options,
    periods,
  } as Pick<Shift, "options" | "periods">;
}

export const shiftExtrasView = (shift: Shift) => ({
  ...(shift.options === undefined ? {} : { options: shift.options }),
  ...(shift.periods === undefined ? {} : { periods: shift.periods }),
});

/**
 * What an assignment keeps of a shift on one date, or null when the shift
 * has periods and none of them covers the date.
 */
export function shiftSnapshot(shift: Shift, date: IsoDate): Snapshot | null {
  const period =
    shift.periods === undefined ? shift : periodOn(shift.periods, date);
  if (period === null) return null;
  const options =
    shift.periods === undefined
      ? shift.options
      : { ...shift.options, breaks: (period as { breaks?: never }).breaks };
  return {
    shiftId: shift._id,
    code: shift.code,
    name: shift.name,
    color: shift.color,
    version: shift.version,
    startTime: period.startTime,
    endTime: period.endTime,
    endsNextDay: period.endsNextDay,
    breakMinutes: period.breakMinutes,
    ...storedOptions(options),
  };
}
