"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/** A scanner types much faster than a person does. */
const FAST_MS = 60;
const SHORTEST = 3;
/** Inputs without letters of their own, such as the switches of the map. */
const NO_LETTERS =
  "[type=radio], [type=checkbox], [type=button], [type=submit], [type=range], [type=file]";
const NUMBERS = "[inputmode=numeric], [inputmode=decimal], [type=number]";
/** A question or the camera in front of the page. */
const IN_FRONT = "[role=dialog], [role=alertdialog]";

type Field = "text" | "number" | null;

/** What typing into this element means. Null: letters do nothing there. */
export function fieldOf(target: EventTarget | null): Field {
  if (!(target instanceof HTMLElement)) return null;
  if (target instanceof HTMLInputElement)
    return target.matches(NO_LETTERS)
      ? null
      : target.matches(NUMBERS)
        ? "number"
        : "text";
  return target.matches("textarea, [contenteditable=true]") ? "text" : null;
}

const writeValue = (input: HTMLInputElement, value: string) => {
  // React listens to the input's own setter, not to the property.
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/**
 * A hand scanner works anywhere on the page: a quick run of letters that ends
 * with Enter is a code, also while no field has the focus. A text field keeps
 * the code for itself, but its form is not sent. A number box gets back what
 * it said before.
 */
export function useScannerKeys(onCode: (code: string) => void) {
  const latest = useRef(onCode);
  // Together with what is drawn: later, a fast scan would still meet the page
  // of before, and be ignored for a question that is gone.
  useLayoutEffect(() => {
    latest.current = onCode;
  });
  useEffect(() => {
    let text = "";
    let last = 0;
    let before: {
      readonly input: HTMLInputElement;
      readonly value: string;
    } | null = null;
    const swallow = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A key held down repeats as fast as a scanner types.
      if (event.repeat || event.isComposing) return;
      // Modifiers and navigation keys must not disturb a scan or its timing.
      if (event.key !== "Enter" && event.key.length !== 1) return;
      const quick = event.timeStamp - last < FAST_MS;
      last = event.timeStamp;
      const field = fieldOf(event.target);
      if (event.key === "Enter") {
        const code = quick ? text : "";
        text = "";
        if (code.length < SHORTEST) return;
        if (field === "text") {
          event.preventDefault();
          return;
        }
        // The button that has the focus must not be pressed by the scan.
        swallow(event);
        if (field === "number" && before?.input === event.target)
          writeValue(before.input, before.value);
        if (!document.querySelector(IN_FRONT)) latest.current(code);
        return;
      }
      if (!quick) {
        text = event.key;
        before =
          event.target instanceof HTMLInputElement
            ? { input: event.target, value: event.target.value }
            : null;
        return;
      }
      text += event.key;
      // Here the letters would zoom the map or choose from a list.
      if (field === null) swallow(event);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
}
