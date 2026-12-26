"use client";

import type { ReactNode } from "react";

import { HrInlineError, HrQueryState } from "../HrShared";

/** A settings query's answer: loading, denied, refused with its code, or here. */
export function Loaded<Value extends { readonly ok: true }>({
  outcome,
  children,
}: {
  readonly outcome: unknown;
  readonly children: (value: Value) => ReactNode;
}) {
  const result = outcome as
    | undefined
    | { readonly ok: false; readonly requestId: string }
    | {
        readonly ok: true;
        readonly value: Value | { readonly ok: false; readonly code: string };
      };
  return (
    <HrQueryState outcome={result}>
      {() =>
        result?.ok !== true ? null : result.value.ok ? (
          children(result.value)
        ) : (
          <HrInlineError code={result.value.code} />
        )
      }
    </HrQueryState>
  );
}
