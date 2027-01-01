type QueryAnswer<T> =
  | { readonly status: "pending" }
  | { readonly status: "error" }
  | {
      readonly status: "success";
      readonly data:
        { readonly ok: true; readonly value: T } | { readonly ok: false };
    };

/** Unwraps a `useQuery_experimental` outcome; `undefined` while pending or failed. */
export const queryValue = <T>(answer: QueryAnswer<T>): T | undefined =>
  answer.status === "success" && answer.data.ok ? answer.data.value : undefined;

/** True when a `useQuery_experimental` outcome errored or returned `ok: false`. */
export const queryFailed = <T>(answer: QueryAnswer<T>): boolean =>
  answer.status === "error" || (answer.status === "success" && !answer.data.ok);
