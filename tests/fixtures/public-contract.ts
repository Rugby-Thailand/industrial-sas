/**
 * Snapshot the exported validators of registered Convex functions, keyed by
 * `dir/module:export`, so tests can assert on a function's public shape.
 */

export type ExportedValidator =
  | { readonly type: "any" | "null" | "number" | "bigint" | "boolean" }
  | { readonly type: "string" | "bytes" }
  | { readonly type: "literal"; readonly value: unknown }
  | { readonly type: "id"; readonly tableName: string }
  | { readonly type: "array"; readonly value: ExportedValidator }
  | {
      readonly type: "record";
      readonly keys: ExportedValidator;
      readonly values: { readonly fieldType: ExportedValidator };
    }
  | { readonly type: "union"; readonly value: readonly ExportedValidator[] }
  | {
      readonly type: "object";
      readonly value: Readonly<
        Record<
          string,
          { readonly fieldType: ExportedValidator; readonly optional: boolean }
        >
      >;
    };

export interface FunctionContract {
  readonly kind: "query" | "mutation" | "action";
  readonly visibility: "public" | "internal";
  readonly args: ExportedValidator;
  readonly returns: ExportedValidator;
}

export type ContractSnapshot = Readonly<Record<string, FunctionContract>>;

interface RegisteredFunctionLike {
  readonly isQuery?: boolean;
  readonly isMutation?: boolean;
  readonly isAction?: boolean;
  readonly isPublic?: boolean;
  readonly isInternal?: boolean;
  readonly exportArgs: () => string;
  readonly exportReturns: () => string;
}

function isRegistered(value: unknown): value is RegisteredFunctionLike {
  if (typeof value !== "function" && typeof value !== "object") return false;
  if (value === null) return false;
  const candidate = value as Partial<RegisteredFunctionLike>;
  return (
    (candidate.isQuery === true ||
      candidate.isMutation === true ||
      candidate.isAction === true) &&
    typeof candidate.exportArgs === "function"
  );
}

/** Build a snapshot from `{ "dir/module": moduleExports }`. */
export function snapshotOf(
  modules: Readonly<Record<string, Record<string, unknown>>>,
): ContractSnapshot {
  const entries: [string, FunctionContract][] = [];
  for (const [modulePath, exports] of Object.entries(modules)) {
    for (const [exportName, value] of Object.entries(exports)) {
      if (!isRegistered(value)) continue;
      entries.push([
        `${modulePath}:${exportName}`,
        {
          kind: value.isQuery
            ? "query"
            : value.isMutation
              ? "mutation"
              : "action",
          visibility: value.isPublic ? "public" : "internal",
          args: JSON.parse(value.exportArgs()) as ExportedValidator,
          // Convex exports `null` when no `returns` validator was declared.
          returns: (JSON.parse(
            value.exportReturns(),
          ) as ExportedValidator | null) ?? {
            type: "any",
          },
        },
      ]);
    }
  }
  entries.sort(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(entries);
}
