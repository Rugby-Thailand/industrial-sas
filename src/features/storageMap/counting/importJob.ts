/**
 * An import that is under way. It is kept in the browser, so it goes on after
 * a reload. Each part keeps the id of its request: a part that is sent again
 * is not made twice.
 */
import {
  importParts,
  type ImportRow,
} from "../../../../convex/model/stock/importRows";

/** A row as the server takes it, after it was checked. */
export type ImportLine = Omit<ImportRow, "lot" | "place" | "expiresOn"> & {
  readonly lot?: string;
  readonly expiresOn?: string;
  readonly place?: string;
};
export interface ImportJob {
  readonly id: string;
  readonly parts: readonly (readonly ImportLine[])[];
  /** Parts that are added. */
  readonly done: number;
  /** Goes up when a part is changed, which makes it another request. */
  readonly attempt: number;
}

export const newJob = (id: string, rows: readonly ImportLine[]): ImportJob => ({
  id,
  parts: importParts(rows),
  done: 0,
  attempt: 0,
});

export const requestOf = ({ id, done, attempt }: ImportJob) =>
  `import-${id}-${done}-${attempt}`;

const palletsIn = (parts: ImportJob["parts"]) =>
  parts.flat().reduce((sum, { pallets }) => sum + pallets, 0);
export const progressOf = ({ parts, done }: ImportJob) => {
  const added = parts.slice(0, done);
  return {
    done: palletsIn(added),
    total: palletsIn(parts),
    /** Added pallets that still need a place. */
    waiting: palletsIn(
      added.map((part) => part.filter(({ place }) => place === undefined)),
    ),
    finished: done >= parts.length,
  };
};

/** The rest without a row the server refused. Parts that are done stay. */
export function withoutLine(job: ImportJob, line: number): ImportJob {
  const parts = job.parts.flatMap((part, i) => {
    if (i < job.done) return [part];
    const kept = part.filter((row) => row.line !== line);
    return kept.length ? [kept] : [];
  });
  return { ...job, parts, attempt: job.attempt + 1 };
}

/** What is not added yet of a row; null when nothing of it is left. */
export function restOf(job: ImportJob, line: number): ImportLine | null {
  const left = job.parts
    .slice(job.done)
    .flat()
    .filter((row) => row.line === line);
  const pallets = left.reduce((sum, row) => sum + row.pallets, 0);
  return left[0] ? { ...left[0], pallets } : null;
}

const isLine = (value: unknown): value is ImportLine => {
  const row = value as Partial<ImportLine> | null;
  return (
    typeof row?.line === "number" &&
    typeof row.product === "string" &&
    typeof row.pieces === "number" &&
    typeof row.pallets === "number"
  );
};
/** What the browser kept, or null when it is not an import. */
export function decodeJob(value: unknown): ImportJob | null {
  const job = value as Partial<ImportJob> | null;
  return typeof job?.id === "string" &&
    typeof job.done === "number" &&
    typeof job.attempt === "number" &&
    Array.isArray(job.parts) &&
    job.parts.every((part) => Array.isArray(part) && part.every(isLine))
    ? (job as ImportJob)
    : null;
}
