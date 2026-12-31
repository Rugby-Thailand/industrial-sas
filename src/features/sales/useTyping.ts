"use client";

import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";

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
    readonly problem: Problem | null;
  } | null>(null);
  const putBack = useRef<(() => void) | null>(null);

  function field(
    id: string,
    shown: string,
    onType: (text: string) => Problem | null,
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
        setTyping({ id, text, problem: onType(text) });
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
    problem: typing?.problem ? { id: typing.id, code: typing.problem } : null,
    forget: () => setTyping(null),
  };
}
export type Typing<Problem extends string> = ReturnType<
  typeof useTyping<Problem>
>;
