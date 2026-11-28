import { cleanup, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { Input } from "@/components/ui/input";
import { HrFilterSheet } from "./HrFilterSheet";

/**
 * The filter sheet's actions keep their reading order (Cancel, then Apply)
 * in a two-column grid that wraps labels on narrow or enlarged text, and
 * end-align only from the small breakpoint up. Chromium at 320 CSS px and
 * 200% text, with and without a 220px keyboard, keeps both inside the
 * viewport (measured against the compiled app CSS); the old end-aligned
 * flex row pushed Cancel past the left edge.
 */
function Harness() {
  const focus = useRef("search");
  return (
    <HrFilterSheet
      open
      onOpenChange={() => {}}
      title="Filter requests"
      focus={focus}
      trigger={null}
      onApply={() => {}}
    >
      <label htmlFor="search">Search requests</label>
      <Input id="search" type="search" />
    </HrFilterSheet>
  );
}
afterEach(cleanup);

it.each([
  ["en", "Cancel", "Apply filters"],
  ["th", "ยกเลิก", "ใช้ตัวกรอง"],
] as const)(
  "%s filter sheet actions keep Cancel before Apply without an end-aligned narrow row",
  async (locale, cancel, apply) => {
    renderWithIntl(<Harness />, { locale });
    const actions = await screen.findByTestId("hr-filter-sheet-actions");
    const buttons = within(actions).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      cancel,
      apply,
    ]);
    expect(actions.className).toMatch(/(^| )grid( |$)/);
    expect(actions.className).toMatch(/(^| )grid-cols-2( |$)/);
    expect(actions.className).not.toMatch(/(^| )justify-end( |$)/);
    expect(actions.className).toMatch(/sm:justify-end/);
    for (const button of buttons)
      expect(button.className).toMatch(/whitespace-normal/);
  },
);
