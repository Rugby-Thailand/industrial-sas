import type { Id } from "../../../convex/_generated/dataModel";

export interface ReviewCandidate {
  readonly customerId: Id<"customers">;
  readonly code: string;
  readonly name: string;
  readonly province?: string;
  readonly status: "ACTIVE" | "ARCHIVED";
}
/** A customer whose own part number is on one of the tickets. */
export interface ReviewPartMatch extends ReviewCandidate {
  readonly partNo: string;
  readonly factoryOrder: string;
}
interface Suggested {
  readonly matchKind: "AMBIGUOUS" | "ARCHIVED" | "SIMILAR" | "NONE";
  readonly candidates: readonly ReviewCandidate[];
  readonly partMatches: readonly ReviewPartMatch[];
}

/**
 * The customers to offer for one ticket name, and the one chosen to start
 * with. A start needs one answer: a part number two customers share, or one
 * that disagrees with the name, leaves the choice open.
 */
export function reviewSuggestions({
  matchKind,
  candidates,
  partMatches,
}: Suggested) {
  const active = candidates.filter(({ status }) => status === "ACTIVE");
  const offered: readonly ReviewCandidate[] = [
    ...partMatches,
    ...active.filter(
      ({ customerId }) =>
        !partMatches.some((match) => match.customerId === customerId),
    ),
  ];
  const byName =
    matchKind === "SIMILAR" && active.length === 1
      ? active[0]?.customerId
      : undefined;
  const byPart = partMatches[0]?.customerId;
  const start =
    partMatches.length > 1 || matchKind === "AMBIGUOUS"
      ? undefined
      : byName && byPart && byName !== byPart
        ? undefined
        : (byPart ?? byName);
  return { offered, start };
}
