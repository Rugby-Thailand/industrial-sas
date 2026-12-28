/**
 * Languages of the floor pages beside Thai and English. They have the words of
 * the simple way only: packing, stickers, storing and loading. All are off
 * until a business switches them on, as no speaker has read the words yet.
 */
export const FLOOR_LANGUAGES = ["lo", "my", "km"] as const;
export type FloorLanguage = (typeof FLOOR_LANGUAGES)[number];
/** Which of them a business switched on. */
export type ChosenLanguages = Readonly<Partial<Record<FloorLanguage, boolean>>>;

export const isFloorLanguage = (value: unknown): value is FloorLanguage =>
  FLOOR_LANGUAGES.some((language) => language === value);

export const languagesOn = (
  chosen: ChosenLanguages | undefined,
): readonly FloorLanguage[] =>
  FLOOR_LANGUAGES.filter((language) => chosen?.[language] === true);

/** Each in its own language and script. */
export const LANGUAGE_WORDS: Readonly<Record<FloorLanguage, string>> = {
  lo: "ລາວ",
  my: "မြန်မာ",
  km: "ខ្មែរ",
};
