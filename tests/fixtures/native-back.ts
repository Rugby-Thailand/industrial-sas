import { act } from "@testing-library/react";

/**
 * The Back button of the browser. It arrives in a task of its own, which can
 * take longer than a fixed wait when the computer is busy. What the page does
 * after it gets a moment as well.
 */
export const nativeBack = () =>
  act(async () => {
    const arrived = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    window.history.back();
    // With nowhere to go back to nothing arrives.
    const never = new Promise((resolve) => setTimeout(resolve, 1_000));
    await Promise.race([arrived, never]);
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
