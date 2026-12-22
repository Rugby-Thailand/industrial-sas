/** Legal forms and honorifics that would give every company the same initial. */
const NAME_NOISE =
  /^(?:บริษัท|บจก\.?|บมจ\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|หจก\.?|ร้าน|คุณ)\s*|\s*(?:จำกัด|\(มหาชน\)|co\.?,?|ltd\.?|pcl\.?|inc\.?|limited)\s*$/giu;

/** One or two letters that stand for a person or company, Thai included. */
export function initialsOf(name: string) {
  // A nickname or branch in brackets is not part of the name.
  let core = name.replace(/\([^)]*\)/gu, " ").trim() || name.trim();
  const whole = core;
  for (let before = ""; before !== core;) {
    before = core;
    core = core.replace(NAME_NOISE, "").trim();
  }
  if (!core) core = whole;
  const words = core
    .split(/\s+/u)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word));
  if (words.length >= 2 && /^[A-Za-z0-9]/.test(words[0] ?? ""))
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  // Thai and single words: the first consonant or letter.
  const first = core.match(/[\p{L}\p{N}]/u)?.[0] ?? "?";
  // A leading Thai vowel such as เ is not an initial; use the consonant.
  if (/[\u0E00-\u0E7F]/u.test(first)) return core.match(/[ก-ฮ]/u)?.[0] ?? first;
  return first.toUpperCase();
}
