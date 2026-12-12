/**
 * Reads the delivery and manufacturing dates printed on a job ticket
 * (FM-PD-02). The AI reader copies the printed text without interpreting it,
 * so this is the one place that turns it into a business date.
 *
 * Accepted: ISO `YYYY-MM-DD` (Gregorian) and day/month/year with one
 * consistent separator (`/`, `-` or `.`). Thai numerals are converted and
 * spaces removed first. A four-digit year over 2400 is Buddhist (minus 543).
 * A two-digit year is whichever of 20YY or 25YY − 543 falls within five years
 * of the scan's Bangkok year. Day and month are never swapped. Anything else
 * (month names, times, ranges) is unreadable rather than guessed.
 */
import { businessDateOf, isIsoDate, type IsoDate } from "../hr/calendar";

export type TicketDateStatus = "OK" | "UNREADABLE" | "MISSING";
export type TicketDateUnreadableReason = "FORMAT" | "NOT_A_DATE" | "YEAR";
export type ParsedTicketDate =
  | { readonly date: IsoDate }
  | { readonly unreadable: TicketDateUnreadableReason }
  | { readonly missing: true };

const BANGKOK_OFFSET_MINUTES = 420;
const BUDDHIST_ERA_OFFSET = 543;
const TWO_DIGIT_YEAR_WINDOW = 5;
const THAI_DIGIT = /[๐-๙]/g;
const SPACE = /[\s​-‍﻿]/g;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MONTH_YEAR = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/;

function calendarDate(
  year: number,
  month: string,
  day: string,
): ParsedTicketDate {
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isIsoDate(date) ? { date } : { unreadable: "NOT_A_DATE" };
}

/** Parses printed ticket date text against the time the ticket was scanned. */
export function parseTicketDate(
  text: string | null | undefined,
  scannedAt: number,
): ParsedTicketDate {
  const compact = (text ?? "")
    .replace(THAI_DIGIT, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(SPACE, "");
  if (!compact) return { missing: true };

  const iso = ISO_DATE.exec(compact);
  if (iso) {
    const year = Number(iso[1]);
    // ISO dates are Gregorian; a Buddhist year written this way is not guessed.
    return year > 2400
      ? { unreadable: "YEAR" }
      : calendarDate(year, iso[2]!, iso[3]!);
  }

  const dmy = DAY_MONTH_YEAR.exec(compact);
  if (!dmy) return { unreadable: "FORMAT" };
  const [day, month, printedYear] = [dmy[1]!, dmy[3]!, dmy[4]!];
  const yearNumber = Number(printedYear);
  if (printedYear.length === 4)
    return calendarDate(
      yearNumber > 2400 ? yearNumber - BUDDHIST_ERA_OFFSET : yearNumber,
      month,
      day,
    );

  const scanYear = Number(
    businessDateOf(scannedAt, BANGKOK_OFFSET_MINUTES).slice(0, 4),
  );
  const year = [
    2000 + yearNumber,
    2500 + yearNumber - BUDDHIST_ERA_OFFSET,
  ].find(
    (candidate) => Math.abs(candidate - scanYear) <= TWO_DIGIT_YEAR_WINDOW,
  );
  return year === undefined
    ? { unreadable: "YEAR" }
    : calendarDate(year, month, day);
}

export const ticketDateStatus = (parsed: ParsedTicketDate): TicketDateStatus =>
  "date" in parsed ? "OK" : "missing" in parsed ? "MISSING" : "UNREADABLE";
