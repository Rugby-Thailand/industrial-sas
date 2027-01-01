import type { getFunctionName } from "convex/server";

type Reference = Parameters<typeof getFunctionName>[0];

/** For `vi.mock("@/lib/convex/react")`: a read without an answer still loads.
 * On its own, as a mock that loads the screens would wait for itself. */
export const answerRead = (
  answers: Record<string, unknown>,
  nameOf: (reference: Reference) => string,
  { query, args }: { readonly query: Reference; readonly args: unknown },
) => {
  const name = nameOf(query);
  return args === "skip" || !(name in answers)
    ? { status: "pending" }
    : { status: "success", data: { ok: true, value: answers[name] } };
};
