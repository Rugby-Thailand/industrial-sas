/**
 * One's own unsaved changes to a list another administrator may change at
 * the same time. They are kept apart from the list and laid over it as it is
 * now, so a save never puts back what somebody else took away. Pure.
 */
import { CELL_BY_CODE } from "../../../convex/model/authorization/featureRegistry";

export interface OwnChanges {
  /** The list when the change began, to tell what others did since. */
  readonly start: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

const without = (list: readonly string[], other: readonly string[]) => {
  const gone = new Set(other);
  return list.filter((one) => !gone.has(one));
};

/** What came and went between two lists. */
export const difference = (
  before: readonly string[],
  after: readonly string[],
) => ({ added: without(after, before), removed: without(before, after) });

/** The changes after somebody turned the list as it is now into `chosen`. */
export const changedTo = (
  own: OwnChanges | null,
  now: readonly string[],
  chosen: readonly string[],
): OwnChanges => ({ start: own?.start ?? now, ...difference(now, chosen) });

/** The list as it is now, with one's own changes over it. */
export const laidOver = (
  own: OwnChanges | null,
  now: readonly string[],
): string[] =>
  own === null
    ? [...now]
    : [...without(now, own.removed), ...without(own.added, now)];

/**
 * The same for the codes of a role, where a code can need another one, its
 * Read: taking Read away takes what needs it, and giving a code gives it.
 */
export function codesLaidOver(
  own: OwnChanges | null,
  now: readonly string[],
): string[] {
  const codes = laidOver(own, now);
  if (own === null) return codes;
  const held = new Set(codes);
  for (const code of codes) {
    const read = CELL_BY_CODE.get(code)?.readCode;
    if (read === undefined || held.has(read)) continue;
    if (own.removed.includes(read)) held.delete(code);
    else held.add(read);
  }
  return [...held];
}
