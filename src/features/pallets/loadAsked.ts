/** What the server asks once before it puts a pallet on a truck. */
export type Asked = "SAME_COLOUR" | "OTHER_DAY" | "ON_A_PLAN";
export const isAsked = (code: string): code is Asked =>
  code === "SAME_COLOUR" || code === "OTHER_DAY" || code === "ON_A_PLAN";
