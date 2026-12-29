/** A time report as one file, joined from the parts the server answers. */
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import type { hrRefs } from "@/lib/convex/hrApi";

export const FILE_KINDS = ["SUMMARY", "TIME", "OVERTIME", "LEAVE"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

type Args = FunctionArgs<typeof hrRefs.downloadTime>;
type Answer = FunctionReturnType<typeof hrRefs.downloadTime>;
export type FileFilter = Omit<
  Args,
  "requestId" | "report" | "unit" | "cursor" | "runId" | "clockRefresh"
>;

/** People the server puts into one part (`PART_EMPLOYEES`). */
const PEOPLE_A_PART = 20;
/** More than any company needs; a list without an end is a fault. */
const MAX_PARTS = 1000;

export class TimeFileError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface TimeFile {
  readonly csv: string;
  readonly rows: number;
}
export interface Progress {
  /** People looked at so far, at most. */
  readonly people: number;
  readonly rows: number;
}

/**
 * Asks for one part after another. A part that fails, or an answer that would
 * go round in circles, gives no file at all: half a file looks like a whole one.
 */
export async function readTimeFile({
  send,
  kind,
  filter,
  onProgress,
  stopped,
}: {
  readonly send: (args: Args) => Promise<Answer>;
  readonly kind: FileKind;
  readonly filter: FileFilter;
  readonly onProgress: (progress: Progress) => void;
  readonly stopped: () => boolean;
}): Promise<TimeFile | null> {
  const seen = new Set<string>();
  let csv = "";
  let rows = 0;
  let cursor: string | null = null;
  for (let part = 1; part <= MAX_PARTS; part += 1) {
    const answer: Answer = await send({
      ...filter,
      requestId: crypto.randomUUID(),
      report: kind,
      // Hours as 7:05, which a spreadsheet reads as time and can add up.
      unit: "HOURS",
      ...(cursor === null ? {} : { cursor }),
    });
    if (stopped()) return null;
    if (!answer.ok) throw new TimeFileError("PERMISSION_DENIED");
    if (!answer.value.written) throw new TimeFileError(answer.value.error.code);
    csv += answer.value.csv ?? "";
    rows += answer.value.rows ?? 0;
    cursor = answer.value.nextCursor ?? null;
    if (cursor === null) return { csv, rows };
    if (seen.has(cursor)) break;
    seen.add(cursor);
    onProgress({ people: part * PEOPLE_A_PART, rows });
  }
  throw new TimeFileError("UNKNOWN");
}

export const fileName = (
  kind: FileKind,
  { from, to }: Pick<FileFilter, "from" | "to">,
): string =>
  `${{ SUMMARY: "time-summary", TIME: "time-days", OVERTIME: "overtime", LEAVE: "leave" }[kind]}-${from}_${to}.csv`;
