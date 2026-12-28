import { fireEvent } from "@testing-library/react";

let clock = 10_000;

/**
 * What a hand scanner does: letters 5 ms apart and Enter, without a field. The
 * times are given, since a busy computer can pause for longer than a scanner
 * ever does, and the page then takes the letters for typing.
 */
export function scannerKeys(code: string) {
  for (const [i, key] of [...code, "Enter"].entries()) {
    clock += i ? 5 : 500;
    const event = new KeyboardEvent("keydown", {
      ...{ key, bubbles: true, cancelable: true },
    });
    Object.defineProperty(event, "timeStamp", { value: clock });
    fireEvent(document.body, event);
  }
}
