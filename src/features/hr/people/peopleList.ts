/** The files the page gives: the list of people, and an empty one to fill. */
import { toCsv } from "@/lib/csv";

import { csvRecords } from "../../../../convex/model/hr/employeeCsv";
import { EXAMPLE_CODE } from "./peopleFile";
import {
  CHOICE_WORDS,
  columnOf,
  headerOf,
  templateColumns,
  type FileLocale,
  type PersonColumn,
} from "./peopleWords";

/** Excel shortens a plain 13-digit number and loses its end. */
const idWithLines = (value: string) =>
  value.replace(/^(\d)(\d{4})(\d{5})(\d\d)(\d)$/, "$1-$2-$3-$4-$5");

/** The server's file in the words of the reader. */
export function peopleListText(csv: string, locale: FileLocale): string {
  const [header = [], ...rows] = csvRecords(csv) ?? [];
  const columns = header.map(columnOf);
  return toCsv(
    header.map((name, index) => {
      const column = columns[index];
      return column === undefined ? name : headerOf(column, locale);
    }),
    rows.map((cells) =>
      cells.map((value, index) => {
        const column = columns[index];
        if (column === undefined) return value;
        if (column === "national_id") return idWithLines(value);
        return CHOICE_WORDS[column]?.[value]?.[locale] ?? value;
      }),
    ),
  );
}

/** Column names and one example, which is never saved. */
export function templateText(
  locale: FileLocale,
  personal: boolean,
  known: { readonly site: string; readonly today: string },
): string {
  const thai = locale === "th";
  const example: Partial<Record<PersonColumn, string>> = {
    employee_code: EXAMPLE_CODE,
    display_name: thai ? "สมชาย ใจดี" : "Somchai Jaidee",
    site_code: known.site,
    start_date: known.today,
    employment_type: CHOICE_WORDS.employment_type!.PERMANENT![locale],
    department: thai ? "คลังสินค้า" : "Warehouse",
    position: thai ? "พนักงานทั่วไป" : "Staff",
    ...(personal
      ? {
          title: thai ? "นาย" : "Mr.",
          first_name: thai ? "สมชาย" : "Somchai",
          last_name: thai ? "ใจดี" : "Jaidee",
          gender: CHOICE_WORDS.gender!.MALE![locale],
          birth_date: "1990-05-31",
          phone: "081-234-5678",
        }
      : {}),
  };
  const columns = templateColumns(personal);
  return toCsv(
    columns.map((column) => headerOf(column, locale)),
    [columns.map((column) => example[column] ?? "")],
  );
}
