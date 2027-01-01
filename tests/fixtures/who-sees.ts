import { expect } from "vitest";

/** Every key and every number in an answer, however deep. */
export function contents(answer: unknown) {
  const keys = new Set<string>();
  const numbers = new Set<number>();
  const walk = (value: unknown) => {
    if (typeof value === "number") numbers.add(value);
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object")
      for (const [key, part] of Object.entries(value)) {
        keys.add(key);
        walk(part);
      }
  };
  walk(answer);
  return { keys, numbers, text: JSON.stringify(answer) };
}

/** None of these names and numbers is anywhere in the answer. */
export function expectWithout(
  answer: unknown,
  keys: readonly string[],
  numbers: readonly number[],
) {
  const found = contents(answer);
  expect(keys.filter((key) => found.keys.has(key))).toEqual([]);
  expect(numbers.filter((number) => found.numbers.has(number))).toEqual([]);
  return found;
}
