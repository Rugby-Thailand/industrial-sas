/**
 * The usual public holidays of Thailand, as suggestions for a company's own
 * list. Checked on 2026-12-29 against the Bank of Thailand's notifications:
 * No. 31/2568 (year 2026) and No. 37/2569 (year 2027).
 *
 * Holidays by the moon have a date only for years an official source has
 * named. For any other year the date is null and people are asked for it:
 * add a year here when its notification is out, never by calculating it.
 */
import { addDays, isIsoDate, isoWeekday, type IsoDate } from "./calendar";

/** Labour Protection Act, section 29: at least 13 a year with Labour Day. */
export const LEAST_HOLIDAYS = 13;

export interface PublicHoliday {
  readonly key: string;
  readonly th: string;
  readonly en: string;
  /** `MM-DD`; for a holiday by the moon only roughly, to sort by. */
  readonly day: string;
  /** By the moon: the known dates by year. */
  readonly moon?: Readonly<Record<number, IsoDate>>;
  /** Words that name it, where its date cannot be trusted to. */
  readonly words?: RegExp;
  /** Most companies work on it, so nobody finds it chosen for them. */
  readonly unusual?: true;
}

const ASANHA = { 2026: "2026-07-29", 2027: "2027-07-18" } as const;

export const PUBLIC_HOLIDAYS: readonly PublicHoliday[] = [
  { key: "newYear", day: "01-01", th: "วันขึ้นปีใหม่", en: "New Year's Day" },
  {
    key: "makha",
    day: "02-25",
    moon: { 2026: "2026-03-03", 2027: "2027-02-21" },
    words: /มาฆ|ma[gk]ha/iu,
    th: "วันมาฆบูชา",
    en: "Makha Bucha Day",
  },
  { key: "chakri", day: "04-06", th: "วันจักรี", en: "Chakri Day" },
  { key: "songkran1", day: "04-13", th: "วันสงกรานต์", en: "Songkran" },
  { key: "songkran2", day: "04-14", th: "วันสงกรานต์", en: "Songkran" },
  { key: "songkran3", day: "04-15", th: "วันสงกรานต์", en: "Songkran" },
  { key: "labour", day: "05-01", th: "วันแรงงานแห่งชาติ", en: "Labour Day" },
  { key: "coronation", day: "05-04", th: "วันฉัตรมงคล", en: "Coronation Day" },
  {
    key: "visakha",
    day: "05-20",
    moon: { 2026: "2026-05-31", 2027: "2027-05-20" },
    words: /วิสาข|visakha/iu,
    th: "วันวิสาขบูชา",
    en: "Visakha Bucha Day",
  },
  {
    key: "queen",
    day: "06-03",
    th: "วันเฉลิมพระชนมพรรษาพระบรมราชินี",
    en: "Queen Suthida's Birthday",
  },
  {
    key: "asanha",
    day: "07-18",
    moon: ASANHA,
    words: /อาสาฬห|asa(?:r?n|l)ha/iu,
    th: "วันอาสาฬหบูชา",
    en: "Asanha Bucha Day",
  },
  {
    // The day after Asanha Bucha: the first waning day of the eighth month
    // (Prime Minister's Office announcement of 24 May 2019, 2.9 and 2.10).
    key: "khaoPhansa",
    day: "07-19",
    moon: Object.fromEntries(
      Object.entries(ASANHA).map(([year, date]) => [year, addDays(date, 1)]),
    ),
    words: /เข้าพรรษา|khao ?phansa|buddhist lent/iu,
    unusual: true,
    th: "วันเข้าพรรษา",
    en: "Khao Phansa Day",
  },
  {
    key: "king",
    day: "07-28",
    th: "วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว",
    en: "King Vajiralongkorn's Birthday",
  },
  { key: "mother", day: "08-12", th: "วันแม่แห่งชาติ", en: "Mother's Day" },
  {
    key: "nawamin",
    day: "10-13",
    th: "วันนวมินทรมหาราช",
    en: "King Bhumibol Memorial Day",
  },
  {
    key: "chulalongkorn",
    day: "10-23",
    th: "วันปิยมหาราช",
    en: "King Chulalongkorn Day",
  },
  { key: "father", day: "12-05", th: "วันพ่อแห่งชาติ", en: "Father's Day" },
  {
    key: "constitution",
    day: "12-10",
    th: "วันรัฐธรรมนูญ",
    en: "Constitution Day",
  },
  { key: "yearEnd", day: "12-31", th: "วันสิ้นปี", en: "New Year's Eve" },
];

/** The day itself, or null where nobody has confirmed it for this year. */
export const publicDate = (
  holiday: PublicHoliday,
  year: number,
): IsoDate | null =>
  holiday.moon === undefined
    ? `${year}-${holiday.day}`
    : (holiday.moon[year] ?? null);

export const onWeekend = (date: IsoDate): boolean => isoWeekday(date) > 5;

/**
 * The next working day that is no holiday yet, which stands in for a holiday
 * on a weekend. Null when that is in another year.
 */
export function substituteDay(
  date: IsoDate,
  taken: ReadonlySet<IsoDate> = new Set(),
): IsoDate | null {
  let next = addDays(date, 1);
  while (onWeekend(next) || taken.has(next)) next = addDays(next, 1);
  return isIsoDate(next) && next.slice(0, 4) === date.slice(0, 4) ? next : null;
}

/** Labour Day is in the list, on its day or on the one standing in for it. */
export function keepsLabourDay(
  dates: ReadonlySet<IsoDate>,
  year: string,
): boolean {
  const day = `${year}-05-01`;
  return dates.has(day) || (onWeekend(day) && dates.has(substituteDay(day)!));
}
