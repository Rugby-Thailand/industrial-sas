import {
  isPhoto,
  saysSomething,
} from "../../../../convex/model/customerLine/chats";
import { PROBLEM_LIMITS } from "../../../../convex/model/customers/problems";
import type { ChatMessage, MessagePage } from "../lineApi";

/**
 * The messages of one open chat, the oldest first. Two pages of it are live:
 * the newest one, and the oldest one that was read. What lies between them is
 * as it was when it was read.
 */
export interface Known {
  readonly rows: readonly ChatMessage[];
  /** Reads the page before these. Null: this is where the chat starts. */
  readonly next: string | null;
  /** The answers these rows were made of. */
  readonly newest: MessagePage | null;
  readonly older: {
    readonly cursor: string;
    readonly answer: MessagePage;
  } | null;
}
export const NOTHING: Known = {
  rows: [],
  next: null,
  newest: null,
  older: null,
};

const ids = (rows: readonly ChatMessage[]) =>
  new Set(rows.map(({ _id }) => _id));
const oldestFirst = (answer: MessagePage) => [...answer.page].reverse();

/** The newest page as it is now: what is not in it any more is gone. */
export function withNewest(known: Known, answer: MessagePage): Known {
  const fresh = oldestFirst(answer);
  const inFresh = ids(fresh);
  const starts = {
    rows: fresh,
    next: answer.continueCursor,
    newest: answer,
    older: null,
  };
  if (known.newest === null || answer.continueCursor === null) return starts;
  // So much came at once that the pages do not touch: read on from here.
  if (!known.rows.some(({ _id }) => inFresh.has(_id))) return starts;
  const { _id: first, at: from } = fresh[0]!;
  // Of the same moment as the first one, only what stood before it.
  const place = known.rows.findIndex(({ _id }) => _id === first);
  const before = known.rows.filter(
    ({ _id, at }, index) =>
      !inFresh.has(_id) && (at < from || (at === from && index < place)),
  );
  return { ...known, rows: [...before, ...fresh], newest: answer };
}

/** A page before the others, for the first time or as it is now. */
export function withOlder(
  known: Known,
  cursor: string,
  answer: MessagePage,
): Known {
  const was =
    known.older?.cursor === cursor ? ids(known.older.answer.page) : null;
  // Of another chat, or of before so much came at once.
  if (was === null && known.next !== cursor) return known;
  const inNewest = ids(known.newest?.page ?? []);
  const rest = known.rows.filter(
    ({ _id }) => inNewest.has(_id) || !was?.has(_id),
  );
  const inRest = ids(rest);
  return {
    ...known,
    rows: [
      ...oldestFirst(answer).filter(({ _id }) => !inRest.has(_id)),
      ...rest,
    ],
    next: answer.continueCursor,
    older: { cursor, answer },
  };
}

/**
 * What to call two people with one name: “Wipa (1)” and “Wipa (2)”. Everybody
 * else keeps the name that LINE gave.
 */
export function numbersOf(
  rows: readonly ChatMessage[],
): ReadonlyMap<string, number> {
  const people = new Map<string, Set<string>>();
  for (const { by, personId } of rows)
    if (by !== null && personId !== undefined)
      people.set(by, (people.get(by) ?? new Set<string>()).add(personId));
  return new Map(
    [...people.values()]
      .filter((same) => same.size > 1)
      .flatMap((same) =>
        [...same].sort().map((personId, index) => [personId, index + 1]),
      ),
  );
}

/** Messages this close together read as one. */
const TOGETHER_MS = 5 * 60_000;
/** Null: nobody knows, and two of them may be two people. */
const writerOf = ({ mine, personId, by }: ChatMessage) =>
  mine ? "me" : (personId ?? by);
/** Whether the second goes on where the first stopped: the same person. */
export const goesOn = (
  first: ChatMessage | undefined,
  second: ChatMessage | undefined,
): boolean =>
  first !== undefined &&
  second !== undefined &&
  first.from === second.from &&
  second.from !== "APP" &&
  writerOf(first) !== null &&
  writerOf(first) === writerOf(second) &&
  second.at - first.at < TOGETHER_MS;

/** A line about a delivery, between the messages. */
const isNote = ({ kind }: ChatMessage) => kind === "NOTE";
/**
 * Nobody wrote it. A note can go away again, and a question moves to when it
 * leaves, so neither is news or a place in the chat to hold on to.
 */
export const isByApp = ({ from }: Pick<ChatMessage, "from">) => from === "APP";
/** The last that somebody wrote. */
export const newestOf = <Row extends Pick<ChatMessage, "from">>(
  rows: readonly Row[],
) => rows.filter((row) => !isByApp(row)).at(-1);

/** Whether a problem can be saved from it. */
export const mayBeProblem = ({ from, deleted, kind }: ChatMessage) =>
  from === "CUSTOMER" && !deleted && saysSomething(kind);

/** The photo of a customer's message, if there is or will be one. */
export function photoOnItsWay({
  kind,
  files: [file],
}: ChatMessage): "READY" | "LOADING" | undefined {
  return file &&
    isPhoto(kind, file.type) &&
    (file.state === "READY" || file.state === "LOADING")
    ? file.state
    : undefined;
}

/**
 * What a problem takes along: the message, and what the same person wrote
 * right before and after it, as people send words and photos in a row. Of
 * more than one problem can have, those nearest to it.
 */
export function takenAlong(
  all: readonly ChatMessage[],
  messageId: string,
): readonly ChatMessage[] {
  const rows = all.filter((row) => !isNote(row));
  const at = rows.findIndex(({ _id }) => _id === messageId);
  if (at < 0) return [];
  let from = at;
  while (goesOn(rows[from - 1], rows[from])) from -= 1;
  let to = at;
  while (goesOn(rows[to], rows[to + 1])) to += 1;
  const nearest = rows
    .slice(from, to + 1)
    .map((message, place) => ({ message, away: Math.abs(from + place - at) }))
    .filter(({ message }) => mayBeProblem(message))
    .sort((a, b) => a.away - b.away);
  const taken = new Set<string>();
  let photos = 0;
  for (const { message } of nearest) {
    if (taken.size === PROBLEM_LIMITS.messages) break;
    if (photoOnItsWay(message) && (photos += 1) > PROBLEM_LIMITS.files)
      continue;
    taken.add(message._id);
  }
  return rows.filter(({ _id }) => taken.has(_id));
}

/** The days of a chat: which messages, from the first to before the last. */
export function daysOf(
  rows: readonly ChatMessage[],
  dayOf: (at: number) => string,
) {
  const days: { readonly day: string; readonly from: number; to: number }[] =
    [];
  for (const [index, { at }] of rows.entries()) {
    const day = dayOf(at);
    const last = days.at(-1);
    if (last?.day === day) last.to = index + 1;
    else days.push({ day, from: index, to: index + 1 });
  }
  return days;
}

export type TextPart =
  { readonly text: string } | { readonly text: string; readonly href: string };

// The characters an address may have. Thai letters that follow are words.
const LINK = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi;
const AFTER_LINK = /[.,;:!?'")\]]+$/;
/** The words of a message, with what can be opened safely. */
export function textParts(text: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  let done = 0;
  for (const match of text.matchAll(LINK)) {
    const shown = match[0].replace(AFTER_LINK, "");
    if (!URL.canParse(shown)) continue;
    const { protocol, href, username, password } = new URL(shown);
    // `https://bank.com@other.com` opens the other one.
    if (!/^https?:$/.test(protocol) || username || password) continue;
    if (match.index > done) parts.push({ text: text.slice(done, match.index) });
    parts.push({ text: shown, href });
    done = match.index + shown.length;
  }
  if (done < text.length) parts.push({ text: text.slice(done) });
  return parts;
}
