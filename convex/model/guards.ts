export const isString = (value: unknown): value is string =>
  typeof value === "string";

export const isSafeInt = (value: unknown): value is number =>
  Number.isSafeInteger(value);

/** Narrows to a non-null object, so `value.field` cannot throw. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const isArray = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value);
