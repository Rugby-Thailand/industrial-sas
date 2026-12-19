import { isEmployedOn } from "../../model/hr/schedule";
import { datesInRange } from "../../model/hr/calendar";
import { rangeMinutes } from "../../model/hr/requestRules";
import { overlappingRequests } from "../requestSettings";
import { employmentOf, fail, periodLockReader } from "../shared";
import { rangeRefusal } from "./range";
import type { RequestKindHandler } from "./types";

const MAX_DAYS = 31;

/** Working from home or outside; clock-in rules read the approved request. */
export const offsite: RequestKindHandler<"OFFSITE"> = {
  validate: async (ctx, { employee, details, currentRequestId }) => {
    const { from, to, hours } = details;
    const range = rangeRefusal(from, to, MAX_DAYS);
    if (range) return range;
    if (hours !== undefined) {
      if (from !== to) return fail("HOURS_SINGLE_DATE", "hours");
      if (rangeMinutes(hours) === null) return fail("HOURS_INVALID", "hours");
    }
    const location = details.location?.trim();
    if (location !== undefined && location.length > 300)
      return fail("LOCATION_INVALID", "location");
    if (details.place === "OFFSITE" && !location)
      return fail("LOCATION_REQUIRED", "location");
    const dates = datesInRange(from, to);
    const lockOf = periodLockReader(ctx, employee.warehouseId, dates);
    for (const date of dates) {
      if (!isEmployedOn(employmentOf(employee), date))
        return fail("HR_OUTSIDE_EMPLOYMENT", "from");
      const locked = await lockOf(date);
      if (locked !== null) return fail(locked, "from");
    }
    if (
      (
        await overlappingRequests(
          ctx,
          employee._id,
          "OFFSITE",
          from,
          to,
          MAX_DAYS,
          currentRequestId,
        )
      ).length > 0
    )
      return fail("REQUEST_OVERLAP", "from");
    const { location: _raw, ...rest } = details;
    void _raw;
    return {
      details: { ...rest, ...(location ? { location } : {}) },
      fromDate: from,
      toDate: to,
    };
  },
  onApproved: async () => null,
  onCancelled: async (ctx, request, employee) => {
    const dates = datesInRange(request.fromDate, request.toDate);
    const lockOf = periodLockReader(ctx, employee.warehouseId, dates);
    for (const date of dates) {
      const locked = await lockOf(date);
      if (locked !== null) return fail(locked);
    }
    return null;
  },
};
