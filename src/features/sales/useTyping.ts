"use client";

import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";

/** A problem with a number that has a limit, and the most it allows. */
interface Limit<Problem> {
  readonly code: Problem;
  readonly most: string;
}
export type Found<Problem> = Problem | Limit<Problem> | null;

/** The next field of the same form, so Enter walks through the numbers. */
function toNext(from: HTMLInputElement) {
  const form = from.closest("[data-fields]");
  if (!form) return;
  const fields = [
    ...form.querySelectorAll<HTMLElement>("input, textarea"),
  ].filter((field) => !field.matches(":disabled, [type=file]"));
  fields[fields.indexOf(from) + 1]?.focus();
}

/**
 * Numbers that recalculate each other while somebody types. The one being
 * typed keeps the text as it is; a text that cannot be a value stays with its
 * problem, and the last good value counts. Escape puts back what was there.
 */
export function useTyping<Problem extends string>() {
  const [typing, setTyping] = useState<{
    readonly id: string;
    readonly text: string;
    readonly problem: Limit<Problem> | { readonly code: Problem } | null;
  } | null>(null);
  const putBack = useRef<(() => void) | null>(null);

  function field(
    id: string,
    shown: string,
    onType: (text: string) => Found<Problem>,
    /** Called on focus; what it returns undoes the typing. */
    keep?: () => () => void,
  ) {
    const mine = typing?.id === id ? typing : null;
    return {
      id,
      inputMode: "decimal",
      autoComplete: "off",
      enterKeyHint: "next",
      value: mine ? mine.text : shown,
      "aria-invalid": mine?.problem ? true : undefined,
      onFocus: (event) => {
        putBack.current = keep?.() ?? null;
        event.currentTarget.select();
      },
      onChange: (event) => {
        const text = event.currentTarget.value;
        const found = onType(text);
        setTyping({
          id,
          text,
          problem: typeof found === "string" ? { code: found } : found,
        });
      },
      onBlur: () =>
        setTyping((now) => (now?.id === id && !now.problem ? null : now)),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Escape" && mine) {
          event.preventDefault();
          event.stopPropagation();
          putBack.current?.();
          setTyping(null);
        } else if (event.key === "Enter") {
          event.preventDefault();
          toNext(event.currentTarget);
        }
      },
    } satisfies ComponentProps<"input">;
  }

  return {
    field,
    /** The field somebody types in. */
    at: typing?.id,
    problem: typing?.problem
      ? { id: typing.id, most: "", ...typing.problem }
      : null,
    forget: () => setTyping(null),
  };
}
export type Typing<Problem extends string> = ReturnType<
  typeof useTyping<Problem>
>;
