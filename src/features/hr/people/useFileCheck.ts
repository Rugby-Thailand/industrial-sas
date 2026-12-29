"use client";

import { useMemo } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useQueries } from "@/lib/convex/react";

import {
  isBareLineId,
  partsOf,
  type PeopleFile,
  type PersonLine,
  type RowProblem,
} from "./peopleFile";
import { columnOfField, type PersonColumn } from "./peopleWords";

type PartAnswer =
  | undefined
  | Error
  | { readonly ok: false }
  | {
      readonly ok: true;
      readonly value: {
        readonly errors: readonly {
          readonly row: number;
          readonly code: string;
          readonly field?: string;
          readonly value?: string;
        }[];
        readonly rows: readonly {
          readonly row: number;
          readonly code: string;
          readonly version: number;
          readonly profileVersion?: number;
          readonly action: "CREATE" | "UPDATE" | "SAME";
          readonly fields: readonly string[];
        }[];
      };
    };
export interface CheckedPerson extends PersonLine {
  readonly action: "CREATE" | "UPDATE" | "SAME";
  readonly fields: readonly PersonColumn[];
  /** The record this answer is about; saving refuses a newer one. */
  readonly seen: {
    readonly code: string;
    readonly version: number;
    readonly profileVersion?: number;
  };
}
export interface FileCheck {
  readonly checking: boolean;
  readonly denied: boolean;
  readonly people: readonly CheckedPerson[];
  readonly problems: readonly RowProblem[];
  /** New LINE IDs that Excel may have taken the first zero from. */
  readonly bareLineIds: readonly string[];
}

/**
 * What the server would do with every person of the file, asked in parts. The
 * answer is live: a department somebody adds meanwhile solves its rows here.
 */
export function useFileCheck(file: PeopleFile): FileCheck {
  const parts = useMemo(() => partsOf(file.columns, file.people), [file]);
  const requests = useMemo(
    () =>
      Object.fromEntries(
        parts.map(({ csv }, index) => [
          String(index),
          { query: hrRefs.previewPeopleFile, args: { csv } },
        ]),
      ),
    [parts],
  );
  const answers = useQueries(requests) as Readonly<Record<string, PartAnswer>>;
  const people: CheckedPerson[] = [];
  const problems: RowProblem[] = [...file.problems];
  // Read wrongly already, so the server got the row without that cell.
  const unread = new Map<number, (PersonColumn | undefined)[]>();
  for (const { row, column } of file.problems)
    unread.set(row, [...(unread.get(row) ?? []), column]);
  let checking = false;
  let denied = false;
  for (const [index, part] of parts.entries()) {
    const answer = answers[String(index)];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) checking = true;
    else if (!answer.ok) denied = true;
    else {
      for (const { row, action, fields, ...seen } of answer.value.rows) {
        const person = part.people[row - 2];
        if (person !== undefined && !unread.has(person.row))
          people.push({
            ...person,
            action,
            fields: fields.flatMap((field) => columnOfField(field) ?? []),
            seen: {
              code: seen.code,
              version: seen.version,
              ...(seen.profileVersion === undefined
                ? {}
                : { profileVersion: seen.profileVersion }),
            },
          });
      }
      for (const { row, code, field, value } of answer.value.errors) {
        const column = columnOfField(field);
        const person = part.people[row - 2];
        if (person && unread.get(person.row)?.includes(column)) continue;
        problems.push({
          row: person?.row ?? 1,
          code,
          column,
          value: value ?? (column && person?.cells[column]),
        });
      }
    }
  }
  return {
    checking,
    denied,
    people,
    problems: problems.sort((a, b) => a.row - b.row),
    bareLineIds: people.flatMap(({ action, fields, cells }) =>
      (action === "CREATE" || fields.includes("line_id")) &&
      isBareLineId(cells.line_id)
        ? [cells.line_id!]
        : [],
    ),
  };
}
