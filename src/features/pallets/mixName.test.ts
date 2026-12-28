import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Each text that names the machine of the `MIX` sign. */
const mixTexts = (value: unknown, key = ""): string[] => {
  if (typeof value === "string") {
    const chosen = value.matchAll(/MIX \{([^{}]*)\}/g);
    return key === "MIX" ? [value] : [...chosen].map(([, text]) => text!);
  }
  return Object.entries(value ?? {}).flatMap(([name, inner]) =>
    mixTexts(inner, name),
  );
};

it.each([
  ["th", "กระดาษผสมโฟม"],
  ["en", "mixed paper"],
])("gives the MIX machine one name in %s", (locale, name) => {
  const texts = readdirSync(`messages/${locale}`).flatMap((file) =>
    mixTexts(
      JSON.parse(readFileSync(`messages/${locale}/${file}`, "utf8")) as unknown,
    ),
  );
  expect(texts.length).toBeGreaterThan(3);
  expect(texts.filter((text) => !text.toLowerCase().includes(name))).toEqual(
    [],
  );
});
