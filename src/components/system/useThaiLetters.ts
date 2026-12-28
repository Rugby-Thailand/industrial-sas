"use client";

import { useEffect, useState } from "react";

/**
 * Whether the Thai letters are there. A print sheet is not on the screen, so
 * the browser would only fetch them once the page is already drawn for paper.
 */
export function useThaiLetters(
  weights: readonly number[] = [400, 700, 800],
): boolean {
  const [ready, setReady] = useState(false);
  const asked = weights.join(" ");
  useEffect(() => {
    const family = getComputedStyle(document.body).fontFamily || "sans-serif";
    let open = true;
    const done = () => {
      if (open) setReady(true);
    };
    void Promise.all(
      asked
        .split(" ")
        .map((weight) =>
          document.fonts.load(`${weight} 16px ${family}`, "กขP0"),
        ),
    ).then(done, done);
    return () => {
      open = false;
    };
  }, [asked]);
  return ready;
}
