/**
 * Thai has no spaces between words, and a browser may split a compound at the
 * end of a line (“ใช่” / “ไหม”). These stay whole. The split is marked with |.
 */
const WHOLE = ["ใช่|ไหม", "วัน|หยุด", "หัวหน้า|งาน", "ล่วง|หน้า"].map(
  (word) => [word.replaceAll("|", ""), word.replaceAll("|", "\u2060")] as const,
);

/** For drawing only: never store the result, and never use it as a name. */
export const keepWords = (text: string): string =>
  WHOLE.reduce((kept, [word, joined]) => kept.replaceAll(word, joined), text);

/**
 * A date or an amount stays on one line: `15 – 26 ม.ค. 2569`, `36 ชม.`. A browser
 * may break after a dash whatever follows, hence the word joiner. For drawing
 * only, as above.
 */
export const keepDates = (text: string): string =>
  text
    .replaceAll(" – ", "\u00a0–\u2060\u00a0")
    .replace(/(\d) (?=\p{L})/gu, "$1\u00a0")
    .replace(/(\d\u00a0[\p{L}\p{M}.]+) (?=\d{4}(?!\d))/gu, "$1\u00a0");
