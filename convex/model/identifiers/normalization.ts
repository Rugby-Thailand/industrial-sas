import { isRecord, isSafeInt, isString } from "../guards";
import { fail, ok, type Result } from "../result";

export const MAX_CODE_LENGTH = 64;

const CODE_FORBIDDEN = /\p{C}/u;

const ANY_WHITESPACE = /\s/u;

export type IdentifierError =
  | { readonly code: "EMPTY"; readonly raw: string }
  | {
      readonly code: "TOO_LONG";
      readonly raw: string;
      readonly limit: number;
      readonly actualLength: number;
    }
  | { readonly code: "CONTROL_CHARACTER"; readonly raw: string }
  | { readonly code: "WHITESPACE_NOT_ALLOWED"; readonly raw: string }
  | { readonly code: "NOT_DIGITS"; readonly raw: string }
  | {
      readonly code: "UNSUPPORTED_GTIN_LENGTH";
      readonly raw: string;
      readonly actualLength: number;
    }
  | { readonly code: "CHECK_DIGIT_INVALID"; readonly raw: string };

export type CaseFolding = "UPPERCASE" | "PRESERVE";

export function normalizeCode(
  raw: string,
  options: { readonly maxLength: number; readonly caseFolding: CaseFolding },
): Result<string, IdentifierError> {
  if (!isString(raw)) return fail({ code: "EMPTY", raw: describe(raw) });
  if (
    !isRecord(options) ||
    !isSafeInt(options.maxLength) ||
    options.maxLength < 1 ||
    (options.caseFolding !== "UPPERCASE" && options.caseFolding !== "PRESERVE")
  ) {
    return fail({
      code: "TOO_LONG",
      raw,
      limit: 0,
      actualLength: raw.length,
    });
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fail({ code: "EMPTY", raw });
  if (CODE_FORBIDDEN.test(trimmed)) {
    return fail({ code: "CONTROL_CHARACTER", raw });
  }
  if (ANY_WHITESPACE.test(trimmed)) {
    return fail({ code: "WHITESPACE_NOT_ALLOWED", raw });
  }
  const composed = trimmed.normalize("NFC");
  const folded =
    options.caseFolding === "UPPERCASE"
      ? composed.replace(/[a-z]/g, (character) => character.toUpperCase())
      : composed;
  if (folded.length > options.maxLength) {
    return fail({
      code: "TOO_LONG",
      raw,
      limit: options.maxLength,
      actualLength: folded.length,
    });
  }
  return ok(folded);
}

const describe = (value: unknown): string =>
  value === null ? "null" : typeof value;
