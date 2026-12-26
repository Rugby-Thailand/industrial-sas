import type { HrWriteState } from "../useHrWrite";

/**
 * Some refusals are worded for one's own attendance. About somebody else's
 * letter the same codes need other words.
 */
const ABOUT_A_LETTER: Readonly<Record<string, string>> = {
  SELF_REVIEW: "WARNING_SELF",
  HR_OUTSIDE_EMPLOYMENT: "WARNING_OUTSIDE_EMPLOYMENT",
};

export const forLetter = <Value>(
  state: HrWriteState<Value>,
): HrWriteState<Value> =>
  state.kind === "REFUSED"
    ? { ...state, code: ABOUT_A_LETTER[state.code] ?? state.code }
    : state;
