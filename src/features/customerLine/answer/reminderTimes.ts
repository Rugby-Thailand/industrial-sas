import {
  businessClock,
  businessDayStart,
} from "../../../../convex/model/finishedGoods/dailyHistory";
import { addDays, type IsoDate } from "../../../../convex/model/hr/calendar";

const MINUTE = 60_000;
/** “Today 16:00” is offered until this long before it. */
const SOON = 15 * MINUTE;

/** An instant from what a day and a time field say, in the company's zone. */
export function instantOf(
  timezone: string,
  date: string,
  time: string,
): number | null {
  const [hours, minutes] = time.split(":").map(Number);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d/.test(time)) return null;
  return (
    businessDayStart(timezone, date as IsoDate) +
    (hours! * 60 + minutes!) * MINUTE
  );
}

/** The two times that are one tap away. */
export function usualTimes(timezone: string, now: number) {
  const today = businessClock(timezone, now).today as IsoDate;
  const afternoon = instantOf(timezone, today, "16:00")!;
  return {
    today: afternoon - now > SOON ? afternoon : null,
    tomorrow: instantOf(timezone, addDays(today, 1), "09:00")!,
  };
}
