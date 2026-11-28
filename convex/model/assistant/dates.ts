import { addDays, isIsoDate, isoWeekday, type IsoDate } from "../hr/calendar";
import { scanDates } from "../search/dates";

const WEEKDAYS = [
  "จันทร์|monday",
  "อังคาร|tuesday",
  "พุธ|wednesday",
  "พฤหัส(?:บดี)?|thursday",
  "ศุกร์|friday",
  "เสาร์|saturday",
  "อาทิตย์|sunday",
];
const DAY_NAME = WEEKDAYS.join("|");
const WEEKDAY = `(?:(this|last|next)\\s+)?(?:วัน)?(${DAY_NAME})(?![a-z])(?:\\s*(นี้|ที่แล้ว|ก่อน|หน้า))?`;
const SHORT_DATE = /^(\d{1,2})\/(\d{1,2})(?![\d/])/;
const RANGE_JOIN = /^\s*(?:จนถึง|ถึง|[-]|(?:to|until|through)\b)\s*/;

type DateValues = readonly IsoDate[];

interface GroundedDate {
  readonly length: number;
  readonly days: 1 | 2;
  /** Different possibilities for a single day, or one complete range. */
  readonly choices: readonly DateValues[];
  readonly range: boolean;
}

function weekdayOptions(
  match: RegExpExecArray,
  today: IsoDate,
  future: boolean,
): DateValues {
  const weekday =
    WEEKDAYS.findIndex((names) =>
      new RegExp(`^(?:${names})$`).test(match[2]!),
    ) + 1;
  const todayWeekday = isoWeekday(today);
  const english = match[1];
  const thai = match[3];
  if (english === "next" || thai === "หน้า")
    return [addDays(today, weekday - todayWeekday + 7)];
  if (english === "last" || thai === "ก่อน" || thai === "ที่แล้ว")
    return [addDays(today, weekday - todayWeekday - 7)];
  const sameWeek = weekday - todayWeekday;
  const nearest = future ? (sameWeek + 7) % 7 : -((7 - sameWeek) % 7);
  return english === "this" || thai === "นี้"
    ? [addDays(today, sameWeek)]
    : [addDays(today, nearest), addDays(today, nearest + (future ? 7 : -7))];
}

function shortDate(
  day: string,
  month: string,
  today: IsoDate,
  future: boolean,
): DateValues {
  const year = Number(today.slice(0, 4));
  for (let step = 0; step <= 8; step += 1) {
    const date = `${year + (future ? step : -step)}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (isIsoDate(date) && (future ? date >= today : date <= today))
      return [date];
  }
  return [];
}

function readHead(
  source: string,
  today: IsoDate,
  future: boolean,
): GroundedDate | undefined {
  const weekday = new RegExp(`^${WEEKDAY}`).exec(source);
  const short = SHORT_DATE.exec(source);
  // Search's existing month/date parser treats a missing year as the latest
  // occurrence. Shift ONLY inferred leave dates to the next occurrence.
  const scan = scanDates(source, today);
  const mention = scan.mentions[0];
  if (mention !== undefined && source.startsWith(mention.text)) {
    if (mention.kind === "DATE" || mention.kind === "RANGE") {
      const range = mention.kind === "RANGE";
      const first = range ? mention.from : mention.date;
      const last = range ? mention.to : mention.date;
      let dates: DateValues = range ? [first, last] : [first];
      if (future && mention.inferredYear && first < today) {
        dates = [];
        for (let step = 1; step <= 8; step += 1) {
          const moved = (range ? [first, last] : [first]).map(
            (date) => String(Number(date.slice(0, 4)) + step) + date.slice(4),
          );
          if (moved[0]! >= today && moved.every(isIsoDate)) {
            dates = moved;
            break;
          }
        }
      }
      return {
        length: mention.text.length,
        days: range ? 2 : 1,
        choices: dates.length ? [dates] : [],
        range,
      };
    }
    return { length: mention.text.length, days: 1, choices: [], range: false };
  }

  if (short) {
    const dates = shortDate(short[1]!, short[2]!, today, future);
    return {
      length: short[0].length,
      days: 1,
      choices: dates.length ? [dates] : [],
      range: false,
    };
  }
  if (weekday) {
    return {
      length: weekday[0].length,
      days: 1,
      choices: weekdayOptions(weekday, today, future).map((date) => [date]),
      range: false,
    };
  }
  return undefined;
}

/** A date must start immediately after a recognized task role marker. */
export function assistantDate(
  source: string,
  today: IsoDate,
  future: boolean,
): GroundedDate | undefined {
  const first = readHead(source, today, future);
  if (!first || first.range) return first;
  const joiner = RANGE_JOIN.exec(source.slice(first.length));
  if (!joiner) return first;
  const last = readHead(
    source.slice(first.length + joiner[0].length),
    today,
    future,
  );
  if (!last) return first;
  const choices = first.choices.flatMap(([from]) =>
    last.choices.flatMap(([to]) =>
      from !== undefined && to !== undefined && from <= to ? [[from, to]] : [],
    ),
  );
  return {
    length: first.length + joiner[0].length + last.length,
    days: 2,
    choices: choices.slice(0, 3),
    range: true,
  };
}

/** Count every date-shaped expression, including ones outside a task role. */
export function allDateCount(source: string, today: IsoDate | null): number {
  const scan = scanDates(source, today);
  const ranges = new Set(
    scan.mentions
      .filter((mention) => mention.kind === "RANGE")
      .map((mention) => mention.text),
  );
  const spans = [
    ...scan.spans,
    ...Array.from(
      source.matchAll(/(?<![\d/])\d{1,2}\/\d{1,2}(?![\d/])/g),
      (match) => [match.index, match.index + match[0].length] as const,
    ),
    ...Array.from(
      source.matchAll(new RegExp(`(?<![a-z])${WEEKDAY}`, "g")),
      (match) => [match.index, match.index + match[0].length] as const,
    ),
  ].sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  // Named month ranges can be a single span, so count each endpoint.
  let count = 0;
  let end = -1;
  for (const [start, stop] of spans) {
    if (start < end) continue;
    const text = source.slice(start, stop);
    count += ranges.has(text.trim()) ? 2 : 1;
    end = stop;
  }
  return count;
}
