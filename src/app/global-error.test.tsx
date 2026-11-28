import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import GlobalError from "./global-error";

it("marks both languages and retries without the app shell", async () => {
  const doc = document.implementation.createHTMLDocument();
  const root = createRoot(doc);
  const retry = vi.fn();
  try {
    await act(() =>
      root.render(<GlobalError error={Error("internal")} retry={retry} />),
    );
    const heading = doc.querySelector("h1");
    expect(heading?.querySelector('[lang="th"]')?.textContent).toBe(
      "เกิดข้อผิดพลาดที่ไม่คาดคิด",
    );
    expect(heading?.querySelector('[lang="en"]')?.textContent).toBe(
      "Unexpected error",
    );
    expect(doc.querySelector("main")?.textContent).not.toContain("internal");
    const actions = doc.querySelectorAll("button");
    expect(actions).toHaveLength(1);
    await act(() => actions[0]?.click());
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
  }
});
