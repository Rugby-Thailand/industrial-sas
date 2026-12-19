import { inclusiveDayCount, isIsoDate } from "../../model/hr/calendar";
import { fail, type Refusal } from "../shared";

export function rangeRefusal(
  from: string,
  to: string,
  maxDays: number,
): Refusal | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return fail("DATE_INVALID", "from");
  const days = inclusiveDayCount(from, to);
  return days < 1 || days > maxDays ? fail("DATE_RANGE_INVALID", "to") : null;
}
