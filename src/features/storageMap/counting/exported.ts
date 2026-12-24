/** A count as rows for Excel. */
import type { CountPage } from "@/lib/convex/stockApi";

/** The count of this spot is not what the system has. */
export const lineDiffers = ({
  missing,
  found,
}: Pick<CountPage["lines"][number], "missing" | "found">) =>
  missing.length > 0 || found.length > 0;

const COLUMNS = [
  "spot",
  "listed",
  "counted",
  "missing",
  "found",
  "reason",
  "by",
  "at",
] as const;
type Column = (typeof COLUMNS)[number];

export function sheetOf(
  { blind, lines, more }: Pick<CountPage, "blind" | "lines" | "more">,
  texts: {
    readonly title: (column: Column) => string;
    readonly reason: (reason: string) => string;
    readonly moment: (at: number) => string;
  },
) {
  const rows = lines.map((line): Readonly<Record<Column, string | number>> => {
    const { listed, expected, missing, found } = line;
    const counted = line.status === "COUNTED";
    // Whoever counts must not read the number of the system in the file.
    const secret = blind && !counted;
    // One answer holds a limited number of differences; the others only have
    // their reason, or wait for one.
    const cut =
      more && !lineDiffers(line) && (line.reason !== undefined || !line.done);
    return {
      spot: line.place,
      listed: secret ? "" : (listed ?? expected?.length ?? ""),
      counted:
        counted && !cut && listed !== undefined
          ? listed - missing.length + found.length
          : "",
      missing: missing.map(({ code }) => code).join(" "),
      found: found.map(({ code }) => code).join(" "),
      reason: line.reason ? texts.reason(line.reason) : "",
      by: line.by?.name ?? "",
      at: line.countedAt === undefined ? "" : texts.moment(line.countedAt),
    };
  });
  return {
    headers: COLUMNS.map(texts.title),
    rows: rows.map((row) => COLUMNS.map((column) => row[column])),
  };
}
