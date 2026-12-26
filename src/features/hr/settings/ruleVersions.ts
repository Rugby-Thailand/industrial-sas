import {
  rulesOn,
  type WorkRuleConfig,
} from "../../../../convex/model/hr/workRuleConfig";

/** One dated record of rules, as `workRules.list` returns it. */
export interface RuleVersion {
  readonly id: string;
  readonly effectiveFrom: string;
  readonly status: "ACTIVE" | "VOID";
  readonly rules: WorkRuleConfig;
  readonly reason?: string;
  readonly version: number;
}

/**
 * What one settings page owns in the shared record. The page changes only
 * this and sends everything else back as it was.
 */
export interface RuleField<Draft> {
  readonly name: "late" | "overtime" | "reminders";
  /** Its values, or what a company that has none would start with. */
  readonly read: (rules: WorkRuleConfig | null) => Draft;
  /** Null while there is no record to add these values to. */
  readonly write: (
    rules: WorkRuleConfig | null,
    draft: Draft,
  ) => WorkRuleConfig | null;
}

export function firstOfNextMonth(today: string): string {
  const [year, month] = today.split("-").map(Number) as [number, number];
  return month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/** The same record always gives the same text, whatever its key order. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
export const sameValue = (a: unknown, b: unknown) =>
  canonical(a) === canonical(b);

/** Records in use, oldest first. */
export const inUse = (versions: readonly RuleVersion[]) =>
  versions
    .filter((version) => version.status === "ACTIVE")
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));

/**
 * The first later record that says something else, so a change made now
 * stops there.
 */
export function nextDifferent<Draft>(
  versions: readonly RuleVersion[],
  from: string,
  field: RuleField<Draft>,
  draft: Draft,
): RuleVersion | undefined {
  return inUse(versions).find(
    (version) =>
      version.effectiveFrom > from &&
      !sameValue(field.read(version.rules), draft),
  );
}

/**
 * What takes one page's change out of a coming record: the whole record when
 * nothing else changes on that day, else the record with the values before
 * it. Null where the record needs this page's values to exist.
 */
export function undoOf<Draft>(
  versions: readonly RuleVersion[],
  version: RuleVersion,
  field: RuleField<Draft>,
):
  | { readonly kind: "VOID" }
  | { readonly kind: "SAVE"; readonly rules: WorkRuleConfig }
  | null {
  const before = rulesOn(
    versions.filter((item) => item.id !== version.id),
    version.effectiveFrom,
  );
  if (before === null && field.name === "late")
    return Object.keys(version.rules).length === 1 ? { kind: "VOID" } : null;
  const rules = field.write(version.rules, field.read(before));
  if (rules === null) return null;
  return before !== null && sameValue(rules, before)
    ? { kind: "VOID" }
    : { kind: "SAVE", rules };
}
