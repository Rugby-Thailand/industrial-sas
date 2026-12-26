/** How many files one record holds, and the refusal of one more. */
export interface FileLimit {
  readonly most: number;
  readonly code: "ATTACHMENT_LIMIT" | "EXPENSE_FILES_LIMIT";
}
export const RECORD_FILES: FileLimit = { most: 10, code: "ATTACHMENT_LIMIT" };
/** A receipt for each of the 20 lines, and a second page for some. */
export const EXPENSE_FILES: FileLimit = {
  most: 30,
  code: "EXPENSE_FILES_LIMIT",
};
export const fileLimit = (kind: string): FileLimit =>
  kind === "EXPENSE" ? EXPENSE_FILES : RECORD_FILES;
