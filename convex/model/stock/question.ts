/**
 * The one question a customer gets in LINE about a delivery: when, and with
 * which words. Thai first, as in the notice of a chat. Pure.
 */
import { businessClock } from "../finishedGoods/dailyHistory";
import { addDays } from "../hr/calendar";
import { instantOf, type OnTheRoad } from "./road";

/** Time to put something right before the customer hears of it. */
export const TO_UNDO_MS = 60_000;
/** Nobody gets a question at night. */
const FROM = "08:00";
const UNTIL = "20:00";

/** The first moment from then on at which a customer can be asked. */
export function byDay(at: number, timezone: string): number {
  const { today, time } = businessClock(timezone, at);
  if (time >= FROM && time < UNTIL) return at;
  const day = time < FROM ? today : addDays(today, 1);
  return instantOf(timezone, day, FROM)!;
}

/**
 * When the customer is asked: once somebody said that it was delivered, or when
 * it should be there. Null: nobody knows when that is.
 */
export function asksAt(
  { deliveredAt, expectedAt }: OnTheRoad,
  timezone: string,
): number | null {
  const at = deliveredAt === null ? expectedAt : deliveredAt + TO_UNDO_MS;
  return at === null ? null : byDay(at, timezone);
}

/**
 * When it leaves, if it is their turn now. Its time can be over, because
 * somebody took back what arrived or typed a time that was: then there is a
 * minute to put that right too.
 */
export const leavesAt = (asksAt: number, now: number, timezone: string) =>
  asksAt >= now ? asksAt : byDay(now + TO_UNDO_MS, timezone);

/** LINE takes 160 characters beside a button. */
export const questionText = (sending: {
  readonly number: string;
  readonly pallets: number;
}) =>
  [
    `ส่งของ ${sending.number} จำนวน ${sending.pallets} พาเลท`,
    "ของถึงครบไหม ถ้าไม่ครบ พิมพ์บอกในแชทนี้ได้เลย",
    "Did everything arrive? If not, write it here.",
  ].join("\n");

/** LINE takes 20 characters. Also what the chat shows once it is pressed. */
export const QUESTION_BUTTON = "ถึงครบ · All arrived";

/** So long after it left. An older tap says nothing about today any more. */
export const TAP_COUNTS_MS = 30 * 24 * 60 * 60 * 1000;

/** What somebody hears who pressed it. */
export const TAP_ANSWERS = {
  THANKS:
    "ขอบคุณ บันทึกแล้วว่าของถึงครบ\nThank you. We noted that everything arrived.",
  /** They, or somebody here, said before what arrived. */
  KNOWN:
    "เรื่องนี้บันทึกไว้แล้ว ถ้ามีอะไรไม่ครบ พิมพ์บอกในแชทนี้ได้เลย\nThis is noted already. If something is missing, write it here.",
  /** The truck was taken back, nobody asks any more, or it is long ago. */
  NOT_NEEDED: "เรื่องนี้ไม่ต้องตอบแล้ว\nThis does not need an answer any more.",
} as const;
