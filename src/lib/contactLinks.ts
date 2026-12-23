/** "ต่อ", "ext", "x" or "#" standing alone right before a digit run. */
const EXTENSION_BEFORE = /(?:^|[\s/(:,-])(?:ต่อ|ext\.?|x|#)\s*$/iu;

/**
 * Digits with spaces, dashes, dots or brackets, on one line. The minutes of a
 * time ("17:00 02-123-4567") do not start a number.
 */
const NUMBER_RUN = /(?<!\d|\d:|\d:\d)\+?\d[\d \t\u00a0().-]*\d/gu;

/** The hour in "9:00" or "24h", or a time such as "8.30-17.30น.". */
const TRAILING_TIME =
  /[ \t\u00a0]+\d{1,2}(?:\.\d{2})?(?:[ \t\u00a0]*-[ \t\u00a0]*\d{1,2}(?:\.\d{2})?)?$/u;

const MIN_DIGITS = 7;
/** A full Thai number: an area code and seven digits, or a mobile number. */
const FULL_DIGITS = 9;
const digitCount = (text: string) => text.replace(/\D/gu, "").length;

/** Where a second full number starts in "02-123-4567 081-234-5678". */
function secondNumber(run: string): number | undefined {
  const starts = [...run.matchAll(/[ \t\u00a0]+(?=\(?\d)/gu)]
    .map(({ index }) => index)
    .filter(
      (at) =>
        digitCount(run.slice(0, at)) >= MIN_DIGITS &&
        digitCount(run.slice(at)) >= MIN_DIGITS,
    );
  return (
    starts.find((at) => /^\s*\(?0/u.test(run.slice(at))) ??
    starts.find((at) => digitCount(run.slice(0, at)) >= FULL_DIGITS) ??
    starts[0]
  );
}

/** The first number in a run, without a bracketed note, a time or a second number. */
function firstNumber(run: string, after: string): string {
  let number = run;
  const cut = (at: number | undefined) => {
    if (
      at !== undefined &&
      at >= 0 &&
      digitCount(number.slice(0, at)) >= MIN_DIGITS
    )
      number = number.slice(0, at);
  };
  // A bracket after a full number holds an extension or hours: "(89)", "(24h)".
  const bracket = [...run.matchAll(/\(/gu)].find(
    ({ index }) => digitCount(run.slice(0, index)) >= MIN_DIGITS,
  );
  if (bracket) cut(bracket.index);
  else if (/^(?::\d|\p{L})/u.test(after)) cut(run.search(TRAILING_TIME));
  cut(secondNumber(number));
  return number;
}

/**
 * Dial the first run that reads as a phone number (at least seven digits,
 * with spaces, dashes, dots or brackets). Labels ("PBX", "ติดต่อ",
 * "24h hotline:"), extensions ("ต่อ 89", "ext 89", "(89)"), opening hours and
 * a second number are shown, not dialled. Returns undefined when no such run
 * exists.
 */
export function telHref(phone: string): string | undefined {
  for (const run of phone.matchAll(NUMBER_RUN)) {
    // A run introduced by a standalone extension marker is an extension.
    if (EXTENSION_BEFORE.test(phone.slice(0, run.index))) continue;
    const number = firstNumber(
      run[0],
      phone.slice(run.index + run[0].length),
    ).replace(/[^\d+]/gu, "");
    if (digitCount(number) >= MIN_DIGITS) return `tel:${number}`;
  }
  return undefined;
}

/** One address: a local part, then a domain of two or more labels. */
const EMAIL =
  /^([^\s@<>(),;:"]+)@([\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+)$/u;

/**
 * A mailto: link that keeps the literal "@" and encodes each side of it.
 * Returns undefined for text that is not one address, such as a LINE handle.
 */
export function mailtoHref(email: string): string | undefined {
  const [, local, domain] = EMAIL.exec(email.trim()) ?? [];
  return local === undefined || domain === undefined
    ? undefined
    : `mailto:${encodeURIComponent(local)}@${encodeURIComponent(domain)}`;
}
