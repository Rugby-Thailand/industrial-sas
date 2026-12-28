/**
 * The words of the floor in Lao, Burmese and Khmer. A new word of the floor
 * pages may be missing here: it is Thai until somebody adds it.
 */
import {
  parse,
  TYPE,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";
import { describe, expect, it } from "vitest";

import { FLOOR_LANGUAGES } from "../../convex/model/stock/languages";
import { FLOOR_WORDS, withWords, type Words } from "./floorWords";
import { messagesFor } from "./messages";

const flat = (words: Words, path = ""): [string, string][] =>
  Object.entries(words).flatMap(([key, word]) =>
    typeof word === "string"
      ? [[path + key, word] as [string, string]]
      : flat(word, `${path}${key}.`),
  );
/** Every value a text asks for, and the choices of a `select`. */
function asks(elements: readonly MessageFormatElement[]): string[] {
  return elements.flatMap((one) => {
    if (one.type === TYPE.literal || one.type === TYPE.pound) return [];
    if (one.type === TYPE.tag) return [`<${one.value}>`, ...asks(one.children)];
    if (one.type === TYPE.select)
      return [
        one.value,
        ...Object.entries(one.options).flatMap(([name, { value }]) => [
          `${one.value}=${name}`,
          ...asks(value),
        ]),
      ];
    if (one.type === TYPE.plural)
      return [
        one.value,
        ...Object.entries(one.options).flatMap(([name, { value }]) => [
          // English and Thai do not have the same forms, but the same numbers.
          ...(name.startsWith("=") ? [`${one.value}${name}`] : []),
          ...asks(value),
        ]),
      ];
    return [one.value];
  });
}
const values = (text: string) => [...new Set(asks(parse(text)))].sort();

/** The text without its values. */
const said = (elements: readonly MessageFormatElement[]): string =>
  elements
    .map((one) => {
      if (one.type === TYPE.literal) return one.value;
      if (one.type === TYPE.tag) return said(one.children);
      if (one.type === TYPE.select || one.type === TYPE.plural)
        return Object.values(one.options)
          .map(({ value }) => said(value))
          .join(" ");
      return " ";
    })
    .join("");

const LETTERS = { lo: /[຀-໿]/, my: /[က-႟]/, km: /[ក-៿]/ };
const thai = new Map(flat(messagesFor("th") as unknown as Words));
const words = Object.fromEntries(
  await Promise.all(
    FLOOR_LANGUAGES.map(async (one) => [
      one,
      flat((await FLOOR_WORDS[one]()).default),
    ]),
  ),
) as Record<(typeof FLOOR_LANGUAGES)[number], [string, string][]>;

describe.each(FLOOR_LANGUAGES)("the words of the floor in %s", (language) => {
  it("are of texts that there are, and ask for the same values", () => {
    expect(words[language].length).toBeGreaterThan(400);
    for (const [key, word] of words[language]) {
      const own = thai.get(key);
      expect(own, key).toBeDefined();
      expect(values(word), key).toEqual(values(own!));
    }
  });

  it("are in that language", () => {
    for (const [key, word] of words[language]) {
      expect(word.trim(), key).toBe(word);
      const foreign = said(parse(word))
        .replace(/QR|Die Cut/g, "")
        .match(/\p{L}+/gu)
        ?.filter((part) => !LETTERS[language].test(part));
      expect(foreign ?? [], key).toEqual([]);
    }
  });

  it("are the same texts as in the other languages", () => {
    const keys = (one: [string, string][]) => one.map(([key]) => key).sort();
    expect(keys(words[language])).toEqual(keys(words.lo));
  });
});

it("keeps the Thai word where there is none", () => {
  const base = { a: "ก", b: { c: "ข", d: "ค" }, e: "ง" };
  expect(withWords(base, { b: { c: "x" } })).toEqual({
    ...base,
    b: { c: "x", d: "ค" },
  });
});

it("takes a text the build has prepared, which is a list, as one", () => {
  const list = (word: string) => [["count", "n"], word] as unknown as string;
  expect(
    withWords({ a: list("งาน"), b: "ก" }, { a: list("ວຽກ"), b: list("ກ") }),
  ).toEqual({ a: list("ວຽກ"), b: list("ກ") });
});
