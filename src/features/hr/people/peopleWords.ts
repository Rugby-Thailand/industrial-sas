/**
 * The words in the people file: the names of its columns and the choices in
 * them. A file made in one language is read in the other, so both are here
 * and not in the messages of the page.
 */
import {
  EMPLOYMENT_COLUMNS,
  PROFILE_COLUMNS,
} from "../../../../convex/model/hr/employeeCsv";

export type PersonColumn =
  (typeof EMPLOYMENT_COLUMNS)[number] | keyof typeof PROFILE_COLUMNS;
type Words = {
  readonly en: string;
  readonly th: string;
  /** Other names people give it. */
  readonly also?: readonly string[];
};
export type FileLocale = "en" | "th";

export const COLUMN_WORDS: Readonly<Record<PersonColumn, Words>> = {
  employee_code: {
    en: "Employee code",
    th: "รหัสพนักงาน",
    also: ["code", "employee id", "รหัส"],
  },
  display_name: {
    en: "Display name",
    th: "ชื่อที่แสดง",
    also: [
      "name",
      "full name",
      "ชื่อ-นามสกุล",
      "ชื่อ - นามสกุล",
      "ชื่อ นามสกุล",
    ],
  },
  site_code: { en: "Workplace", th: "สถานที่ทำงาน", also: ["site"] },
  start_date: {
    en: "Employment start",
    th: "วันเริ่มงาน",
    also: ["start date", "วันที่เริ่มงาน"],
  },
  end_date: {
    en: "Employment end",
    th: "วันสิ้นสุดการจ้าง",
    also: ["end date"],
  },
  employment_type: { en: "Employment type", th: "ประเภทการจ้าง" },
  probation_end_date: { en: "Probation end date", th: "วันสิ้นสุดการทดลองงาน" },
  branch_no: { en: "Branch number", th: "เลขที่สาขา" },
  department: { en: "Department", th: "แผนก" },
  position: { en: "Position", th: "ตำแหน่ง" },
  level: { en: "Level", th: "ระดับ" },
  supervisor_code: { en: "Supervisor code", th: "รหัสหัวหน้างาน" },
  status: { en: "Status", th: "สถานะ" },
  title: { en: "Title", th: "คำนำหน้า" },
  first_name: { en: "First name", th: "ชื่อจริง" },
  last_name: { en: "Last name", th: "นามสกุล" },
  first_name_en: { en: "First name (English)", th: "ชื่อจริง (อังกฤษ)" },
  last_name_en: { en: "Last name (English)", th: "นามสกุล (อังกฤษ)" },
  nickname: { en: "Nickname", th: "ชื่อเล่น" },
  gender: { en: "Gender", th: "เพศ" },
  birth_date: { en: "Date of birth", th: "วันเกิด", also: ["birth date"] },
  national_id: {
    en: "National ID",
    th: "เลขบัตรประชาชน",
    also: ["เลขประจำตัวประชาชน"],
  },
  nationality: { en: "Nationality", th: "สัญชาติ" },
  religion: { en: "Religion", th: "ศาสนา" },
  marital_status: { en: "Marital status", th: "สถานภาพสมรส" },
  email: { en: "Email", th: "อีเมล" },
  phone: {
    en: "Phone",
    th: "หมายเลขโทรศัพท์",
    also: ["เบอร์โทร", "เบอร์โทรศัพท์", "โทรศัพท์"],
  },
  line_id: { en: "LINE ID", th: "ไอดีไลน์" },
  address: { en: "Address", th: "ที่อยู่" },
  province: { en: "Province", th: "จังหวัด" },
  postal_code: { en: "Postal code", th: "รหัสไปรษณีย์" },
  emergency_name: { en: "Emergency contact", th: "ผู้ติดต่อกรณีฉุกเฉิน" },
  emergency_relationship: {
    en: "Emergency relationship",
    th: "ความสัมพันธ์กับผู้ติดต่อ",
  },
  emergency_phone: { en: "Emergency phone", th: "เบอร์ผู้ติดต่อกรณีฉุกเฉิน" },
};

/** Columns with a few choices: what the server calls each, and its words. */
export const CHOICE_WORDS: Readonly<
  Partial<Record<PersonColumn, Readonly<Record<string, Words>>>>
> = {
  employment_type: {
    PERMANENT: { en: "Permanent", th: "พนักงานประจำ", also: ["ประจำ"] },
    FIXED_TERM: {
      en: "Fixed-term",
      th: "สัญญาจ้างมีกำหนดระยะเวลา",
      also: ["fixed term", "สัญญาจ้าง"],
    },
  },
  status: {
    ACTIVE: { en: "Active", th: "ทำงานอยู่" },
    PROBATION: { en: "Probation", th: "ทดลองงาน" },
    INACTIVE: { en: "Inactive", th: "ไม่ใช้งาน" },
    RESIGNED: { en: "Resigned", th: "ลาออก" },
    TERMINATED: { en: "Terminated", th: "เลิกจ้าง" },
  },
  gender: {
    MALE: { en: "Male", th: "ชาย" },
    FEMALE: { en: "Female", th: "หญิง" },
    OTHER: { en: "Other", th: "อื่นๆ" },
  },
  marital_status: {
    SINGLE: { en: "Single", th: "โสด" },
    MARRIED: { en: "Married", th: "สมรส", also: ["แต่งงานแล้ว"] },
    DIVORCED: { en: "Divorced", th: "หย่าร้าง", also: ["หย่า"] },
    WIDOWED: { en: "Widowed", th: "หม้าย" },
  },
};

/** One spelling: no marks for "required", single spaces, small letters. */
const same = (text: string) =>
  text
    .replace(/[*:]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const lookup = <Key extends string>(words: Readonly<Record<Key, Words>>) =>
  new Map(
    (Object.entries(words) as [Key, Words][]).flatMap(
      ([key, { en, th, also = [] }]) =>
        [key, en, th, ...also].map((word) => [same(word), key] as const),
    ),
  );

const COLUMNS = lookup(COLUMN_WORDS);
export const columnOf = (header: string) => COLUMNS.get(same(header));

const CHOICES = new Map(
  Object.entries(CHOICE_WORDS).map(([column, words]) => [
    column,
    lookup(words),
  ]),
);
/** The server's name for a choice; anything else stays as it is written. */
export const choiceOf = (column: PersonColumn, text: string) =>
  CHOICES.get(column)?.get(same(text)) ?? text;

const PERSONAL = Object.keys(PROFILE_COLUMNS) as PersonColumn[];
/** The columns of a new file, without the status: that is only read. */
export const templateColumns = (personal: boolean): readonly PersonColumn[] => [
  ...EMPLOYMENT_COLUMNS.filter((column) => column !== "status"),
  ...(personal ? PERSONAL : []),
];
export const headerOf = (column: PersonColumn, locale: FileLocale) =>
  COLUMN_WORDS[column][locale];

const FIELD_COLUMNS: ReadonlyMap<string, PersonColumn> = new Map([
  ["code", "employee_code"],
  ["displayName", "display_name"],
  ["warehouseId", "site_code"],
  ["employmentStartDate", "start_date"],
  ["employmentEndDate", "end_date"],
  ["employmentType", "employment_type"],
  ["probationEndDate", "probation_end_date"],
  ["branchId", "branch_no"],
  ["departmentId", "department"],
  ["positionId", "position"],
  ["levelId", "level"],
  ["supervisorUserId", "supervisor_code"],
  ...Object.entries(PROFILE_COLUMNS).map(
    ([column, field]) => [field, column as PersonColumn] as const,
  ),
]);
/** The column a server message is about; it names a column or a field. */
export const columnOfField = (field: string | undefined) =>
  field === undefined
    ? undefined
    : field in COLUMN_WORDS
      ? (field as PersonColumn)
      : FIELD_COLUMNS.get(field);
