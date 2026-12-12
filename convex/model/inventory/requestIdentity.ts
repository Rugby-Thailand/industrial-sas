import { isArray, isRecord, isString } from "../guards";
import { fail, ok, type Result } from "../result";

export type RequestIdentityError =
  | { readonly code: "REQUEST_ID_NOT_A_STRING"; readonly received: string }
  | { readonly code: "REQUEST_ID_MALFORMED"; readonly received: string }
  | {
      readonly code: "REQUEST_ID_WRONG_VERSION";
      readonly received: string;
      readonly version: string;
      readonly expected: string;
    }
  | {
      readonly code: "REQUEST_ID_WRONG_VARIANT";
      readonly received: string;
      readonly variant: string;
    }
  | { readonly code: "OPERATION_MALFORMED"; readonly received: string }
  | { readonly code: "NAMESPACE_COMPONENT_INVALID"; readonly component: string }
  | {
      readonly code: "ARGUMENT_NOT_CANONICALIZABLE";
      readonly path: string;
      readonly received: string;
    }
  | {
      readonly code: "ARGUMENT_TOO_DEEP";
      readonly path: string;
      readonly limit: number;
    };

function describe(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (isString(value)) {
    return value.length > 80 ? `${value.slice(0, 80)}…` : value;
  }
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "non-finite";
  if (typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  if (isArray(value)) return "array";
  return typeof value;
}

export const MAX_CANONICAL_DEPTH = 8;

export function canonicalArgumentText(
  value: unknown,
): Result<string, RequestIdentityError> {
  return renderCanonical(value, "$", 0);
}

function renderCanonical(
  value: unknown,
  path: string,
  depth: number,
): Result<string, RequestIdentityError> {
  if (depth > MAX_CANONICAL_DEPTH) {
    return fail({
      code: "ARGUMENT_TOO_DEEP",
      path,
      limit: MAX_CANONICAL_DEPTH,
    });
  }
  if (value === null) return ok("z");
  if (typeof value === "boolean") return ok(value ? "t" : "f");
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return fail({
        code: "ARGUMENT_NOT_CANONICALIZABLE",
        path,
        received: describe(value),
      });
    }
    const normalized = value === 0 ? 0 : value;
    const text = String(normalized);
    return ok(`n${text.length}:${text}`);
  }
  if (isString(value)) return ok(`s${value.length}:${value}`);
  if (isArray(value)) {
    const parts: string[] = [];
    for (const [index, element] of value.entries()) {
      const rendered = renderCanonical(
        element === undefined ? null : element,
        `${path}[${index}]`,
        depth + 1,
      );
      if (!rendered.ok) return rendered;
      parts.push(rendered.value);
    }
    return ok(`a${parts.length}:${parts.join("")}`);
  }
  if (isRecord(value)) {
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== null && prototype !== Object.prototype) {
      return fail({
        code: "ARGUMENT_NOT_CANONICALIZABLE",
        path,
        received: describe(value),
      });
    }
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    const parts: string[] = [];
    for (const key of keys) {
      const rendered = renderCanonical(value[key], `${path}.${key}`, depth + 1);
      if (!rendered.ok) return rendered;
      parts.push(`k${key.length}:${key}${rendered.value}`);
    }
    return ok(`o${parts.length}:${parts.join("")}`);
  }
  return fail({
    code: "ARGUMENT_NOT_CANONICALIZABLE",
    path,
    received: describe(value),
  });
}
