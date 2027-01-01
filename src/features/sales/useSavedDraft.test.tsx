import { act, renderHook } from "@testing-library/react";
import { expect, test } from "vitest";

import { useSavedDraft } from "./useSavedDraft";

interface Line {
  readonly text: string;
  readonly later?: true | undefined;
  readonly days: readonly number[];
}
const SAVED: Line = { text: "Box", later: true, days: [1, 2] };
const draft = (saved: Line = SAVED) =>
  renderHook((props) => useSavedDraft(props.saved, props.revision), {
    initialProps: { saved, revision: 1 },
  });

test("typed back to what is saved is nothing typed", () => {
  const { result } = draft();
  act(() => result.current.set(({ later: _, ...line }) => line));
  expect(result.current.dirty).toBe(true);
  // The same content, put together in another order.
  act(() => result.current.set((line) => ({ ...line, later: true })));
  expect(result.current.dirty).toBe(false);
  expect(result.current.value).toBe(SAVED);
});

test("another order of the days is a change", () => {
  const { result } = draft();
  act(() => result.current.set({ ...SAVED, days: [2, 1] }));
  expect(result.current.dirty).toBe(true);
});

test("the same as what somebody else saved since leaves nothing to settle", () => {
  const { result, rerender } = draft();
  act(() => result.current.set({ ...SAVED, text: "Tray" }));
  rerender({ saved: { ...SAVED, text: "Lid" }, revision: 2 });
  expect(result.current.behind).toBe(true);
  act(() => result.current.set((line) => ({ ...line, text: "Lid" })));
  expect(result.current).toMatchObject({
    dirty: false,
    behind: false,
    revision: 2,
  });
});
