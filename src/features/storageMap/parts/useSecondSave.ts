import { useRef, type MouseEvent } from "react";

/**
 * A second button that saves the same form another way. It sends the form
 * like the first one, so every box is checked before `onSubmit` runs.
 */
export function useSecondSave() {
  const second = useRef(false);
  return {
    /** Inside `onSubmit`: it was the second button. */
    isSecond: () => second.current,
    press({ currentTarget }: MouseEvent<HTMLButtonElement>) {
      second.current = true;
      // This runs `onSubmit` before it returns.
      currentTarget.form?.requestSubmit();
      second.current = false;
    },
  };
}
