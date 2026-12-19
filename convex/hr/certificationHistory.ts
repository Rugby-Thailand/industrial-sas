/** Certifications of a day that a later decision replaced. */
import type { Doc } from "../_generated/dataModel";

/** Re-certifications of one day stop here; history is never pruned. */
export const MAX_CERTIFICATION_HISTORY = 50;

export const historyFull = (day: Doc<"hrAttendanceDays">) =>
  day.certification !== undefined &&
  (day.certificationHistory?.length ?? 0) >= MAX_CERTIFICATION_HISTORY;

/** Keep the certification a new decision replaces, so no history is lost. */
export function retainedCertification(day: Doc<"hrAttendanceDays">) {
  const previous = day.certification;
  if (previous === undefined) return {};
  return {
    certificationHistory: [
      ...(day.certificationHistory ?? []),
      {
        disposition: previous.disposition,
        ...(previous.startAt === undefined
          ? {}
          : { startAt: previous.startAt }),
        ...(previous.endAt === undefined ? {} : { endAt: previous.endAt }),
        reason: previous.reason,
        decidedByUserId: previous.decidedByUserId,
        decidedAt: previous.decidedAt,
      },
    ],
  };
}
