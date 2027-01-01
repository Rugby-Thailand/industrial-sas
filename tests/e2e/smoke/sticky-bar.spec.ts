import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../support/fixtures";
import { stickyBarPreviewUrl } from "../support/stickyBarPreview";

/**
 * The sticky action bar and its rule in `globals.css`, on the fixture page of
 * `scripts/sticky-bar-preview`: only a real browser scrolls.
 */
const START = 300;

const box = (page: Page) => page.getByRole("main");
const scrolled = (page: Page) =>
  box(page).evaluate((element) => element.scrollTop);
const scrollTo = (page: Page, top: number) =>
  box(page).evaluate((element, value) => {
    element.scrollTop = value;
  }, top);
/** Focus as the app gives it: after a dialog or a menu closes, and by itself. */
const focus = (target: Locator) =>
  target.evaluate((element: HTMLElement) => element.focus());
/** Safari's engine scrolls to the caret a moment after a field got focus. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => setTimeout(done, 100)),
        ),
      ),
  );

test.beforeEach(async ({ page }) => {
  await page.goto(stickyBarPreviewUrl);
  await expect(page.getByRole("button", { name: "More" })).toBeVisible();
  await expect(box(page)).toHaveAttribute("data-bar-box", "");
});

for (const from of ["the page", "a text field"] as const) {
  test(`focus from ${from} into the bar leaves the page where it is`, async ({
    page,
  }) => {
    const inBar = {
      "a button": page.getByRole("button", { name: "More" }),
      // The words of what was done, as on Pallet jobs.
      "its words": page.getByText("Saved"),
      "a text field": page.getByRole("textbox", { name: "Ask" }),
    };
    for (const [what, target] of Object.entries(inBar)) {
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      if (from === "a text field")
        await focus(page.getByRole("textbox", { name: "Note" }));
      await settled(page);
      await scrollTo(page, START);
      await focus(target);
      await expect(target).toBeFocused();
      await settled(page);
      expect(await scrolled(page), what).toBe(START);
    }
  });
}

test("Tab through the bar leaves the page where it is", async ({
  page,
  browserName,
}) => {
  // Safari gives buttons to Option and Tab.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await scrollTo(page, START);
  await focus(page.getByText("Saved"));
  for (const name of ["Ask", "Send", "Cancel", "More"]) {
    await page.keyboard.press(tab);
    await expect(
      page.getByRole(name === "Ask" ? "textbox" : "button", { name }),
    ).toBeFocused();
    await settled(page);
    expect(await scrolled(page), name).toBe(START);
  }
});

test("the typed line of a tall text field stays above the bar", async ({
  page,
}) => {
  const note = page.getByRole("textbox", { name: "Note" });
  const bar = page.locator("[data-sticky-bar]");
  // Only the first lines of the field show; the rest is under the bar.
  await box(page).evaluate((element) => {
    const field = element.querySelector("#note")!;
    const barTop = element
      .querySelector("[data-sticky-bar]")!
      .getBoundingClientRect().top;
    element.scrollTop += field.getBoundingClientRect().top - (barTop - 40);
  });
  await note.click({ position: { x: 20, y: 16 } });
  await note.evaluate((field: HTMLTextAreaElement) =>
    field.setSelectionRange(field.value.length, field.value.length),
  );
  await page.keyboard.type(" and seven");
  await expect(note).toHaveValue(/six and seven$/u);
  await settled(page);
  // The last line ends where the text of the field ends.
  const typed = await note.evaluate((field) => {
    const style = getComputedStyle(field);
    return (
      field.getBoundingClientRect().bottom -
      parseFloat(style.paddingBottom) -
      parseFloat(style.borderBottomWidth)
    );
  });
  const top = await bar.evaluate((el) => el.getBoundingClientRect().top);
  expect(typed).toBeLessThanOrEqual(top);
});
