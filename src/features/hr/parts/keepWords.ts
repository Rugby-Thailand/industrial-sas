/**
 * Thai has no spaces between words, and a browser may split a compound at the
 * end of a line (“ใช่” / “ไหม”). These stay whole. The split is marked with |.
 */
const WHOLE = ["ใช่|ไหม", "วัน|หยุด", "หัวหน้า|งาน", "ล่วง|หน้า"].map(
  (word) => [word.replace("|", ""), word.replace("|", "\u2060")] as const,
);

/** For drawing only: never store the result, and never use it as a name. */
export const keepWords = (text: string): string =>
  WHOLE.reduce((kept, [word, joined]) => kept.replaceAll(word, joined), text);
