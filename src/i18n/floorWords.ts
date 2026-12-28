import type { FloorLanguage } from "../../convex/model/stock/languages";

export type Words = { readonly [key: string]: string | Words };

/** Loaded only on a phone that uses them, or for the poster. */
export const FLOOR_WORDS: Readonly<
  Record<FloorLanguage, () => Promise<{ readonly default: Words }>>
> = {
  lo: () => import("./floor/lo.json"),
  my: () => import("./floor/my.json"),
  km: () => import("./floor/km.json"),
};

/** The words of a page, with those of another language where it has them. */
export function withWords(base: Words, over: Words): Words {
  const words: Record<string, string | Words> = { ...base };
  for (const [key, word] of Object.entries(over)) {
    const under = base[key];
    words[key] =
      typeof word === "string" || under === undefined
        ? word
        : typeof under === "string"
          ? under
          : withWords(under, word);
  }
  return words;
}
