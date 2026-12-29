/** The employee CSV: one column list for import, update and export. Pure. */

/** Read-only on import: leaving and returning go through the lifecycle. */
const STATUS_COLUMN = "status";
export const EMPLOYMENT_COLUMNS = [
  "employee_code",
  "display_name",
  "site_code",
  "start_date",
  "end_date",
  "employment_type",
  "probation_end_date",
  "branch_no",
  "department",
  "position",
  "level",
  "supervisor_code",
  STATUS_COLUMN,
] as const;
/** CSV column → profile field. */
export const PROFILE_COLUMNS = {
  title: "title",
  first_name: "firstName",
  last_name: "lastName",
  first_name_en: "firstNameEn",
  last_name_en: "lastNameEn",
  nickname: "nickname",
  gender: "gender",
  birth_date: "birthDate",
  national_id: "nationalId",
  nationality: "nationality",
  religion: "religion",
  marital_status: "maritalStatus",
  email: "email",
  phone: "phone",
  line_id: "lineId",
  address: "address",
  province: "province",
  postal_code: "postalCode",
  emergency_name: "emergencyName",
  emergency_relationship: "emergencyRelationship",
  emergency_phone: "emergencyPhone",
} as const;
const COLUMNS: ReadonlySet<string> = new Set([
  ...EMPLOYMENT_COLUMNS,
  ...Object.keys(PROFILE_COLUMNS),
]);
/** One file part; larger companies send several. */
export const MAX_EMPLOYEE_ROWS = 50;
const MAX_CSV_LENGTH = 200_000;

export interface EmployeeCsvRow {
  /** Line in the file, counting the header as 1 and quoted lines once. */
  readonly row: number;
  /** Filled cells only: an empty cell keeps the stored value. */
  readonly cells: Readonly<Record<string, string>>;
}
export interface CsvError {
  readonly row: number;
  readonly code: string;
  readonly field?: string | undefined;
  /** What is stored already, where the message has to name it. */
  readonly value?: string | undefined;
}

/** RFC 4180 records; null when a quote is left open. */
export function csvRecords(text: string, separator = ","): string[][] | null {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      record.push(cell);
      cell = "";
    } else if (char === "\n") {
      records.push([...record, cell]);
      record = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (quoted) return null;
  if (cell !== "" || record.length > 0) records.push([...record, cell]);
  return records;
}

/** Undo the apostrophe our exports put before a formula-like value. */
export const plain = (value: string) =>
  value.trim().replace(/^'(?=[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/, "");

export function parseEmployeeCsv(text: string): {
  /** The file's header, whether or not a row fills the column. */
  readonly columns: readonly string[];
  readonly rows: readonly EmployeeCsvRow[];
  readonly errors: readonly CsvError[];
} {
  const whole = (code: string, field?: string) => ({
    columns: [],
    rows: [],
    errors: [{ row: 1, code, ...(field === undefined ? {} : { field }) }],
  });
  if (text.length > MAX_CSV_LENGTH) return whole("CSV_TOO_LARGE");
  const records = csvRecords(text);
  if (records === null) return whole("CSV_QUOTE_OPEN");
  const header = (records[0] ?? []).map((name) => name.trim().toLowerCase());
  if (!header.includes("employee_code"))
    return whole("CSV_COLUMN_MISSING", "employee_code");
  for (const [index, name] of header.entries()) {
    if (!COLUMNS.has(name)) return whole("CSV_COLUMN_UNKNOWN", name);
    if (header.indexOf(name) !== index) return whole("CSV_COLUMN_TWICE", name);
  }
  const body = records
    .map((cells, index) => ({ cells, row: index + 1 }))
    .slice(1)
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (body.length === 0) return whole("CSV_EMPTY");
  if (body.length > MAX_EMPLOYEE_ROWS) return whole("CSV_ROW_LIMIT");
  const rows: EmployeeCsvRow[] = [];
  const errors: CsvError[] = [];
  const seen = new Set<string>();
  for (const { cells, row } of body) {
    if (cells.length !== header.length) {
      errors.push({ row, code: "CSV_CELL_COUNT" });
      continue;
    }
    const filled: Record<string, string> = {};
    for (const [index, name] of header.entries()) {
      const value = plain(cells[index]!);
      if (value !== "" && name !== STATUS_COLUMN) filled[name] = value;
    }
    const code = filled.employee_code?.toUpperCase();
    if (code === undefined) {
      errors.push({
        row,
        code: "EMPLOYEE_CODE_INVALID",
        field: "employee_code",
      });
      continue;
    }
    if (seen.has(code)) {
      errors.push({ row, code: "CSV_CODE_TWICE", field: "employee_code" });
      continue;
    }
    seen.add(code);
    rows.push({ row, cells: { ...filled, employee_code: code } });
  }
  return { columns: header, rows, errors };
}
