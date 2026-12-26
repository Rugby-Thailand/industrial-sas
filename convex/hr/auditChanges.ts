/** How the changes of one HR write are kept in the history. */
import type { AuditChange } from "./shared";

/** One entry stays small enough to read; a write of many people takes more. */
const CHANGES_PER_ENTRY = 40;

const short = ({ field, from, to }: AuditChange) => ({
  field: field.slice(0, 80),
  ...(from === undefined ? {} : { from: from.slice(0, 300) }),
  ...(to === undefined ? {} : { to: to.slice(0, 300) }),
});

/** The changes entry by entry: every one is kept, and none makes one entry. */
export function changeEntries(changes: readonly AuditChange[] = []) {
  const entries = [];
  for (let at = 0; at < changes.length; at += CHANGES_PER_ENTRY)
    entries.push({
      changes: changes.slice(at, at + CHANGES_PER_ENTRY).map(short),
    });
  return entries.length === 0 ? [{}] : entries;
}
