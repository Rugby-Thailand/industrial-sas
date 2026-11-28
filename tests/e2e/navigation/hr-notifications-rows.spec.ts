import { expect, test } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

for (const locale of ["en", "th"] as const) {
  test(`${locale} compact notification rows keep open and mark read as separate keyboard actions`, async ({
    page,
    browserName,
  }) => {
    // Safari moves between links with Option+Tab.
    const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await page.setViewportSize({ width: 390, height: 844 });
    const copy = messagesFor(locale).Hr.notifications;
    await page.goto(`/${locale}/hr/notifications`);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    const rows = page.getByTestId("hr-notification");
    await expect(rows).toHaveCount(20);
    // Density: rows fully inside the first 390×844 screen, without sideways scroll.
    const visible = await rows.evaluateAll(
      (nodes) =>
        nodes.filter((node) => {
          const box = node.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        }).length,
    );
    test.info().annotations.push({
      type: "visible-rows-390x844",
      description: String(visible),
    });
    expect(visible).toBeGreaterThanOrEqual(5);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    // Keyboard: the title link, then its own Mark read action.
    const first = rows.first();
    const open = first.getByRole("link", { name: "Synthetic notice 1" });
    const mark = first.getByRole("button", { name: copy.markRead });
    await open.focus();
    await page.keyboard.press(tab);
    await expect(mark).toBeFocused();
    await expect(open).toHaveAttribute(
      "href",
      `/${locale}/hr/announcements/fixture-announcement-1`,
    );
    expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Enter");
    // The read row loses its action; focus returns to the same row's title.
    await expect(
      first.getByRole("button", { name: copy.markRead }),
    ).toHaveCount(0);
    await expect(open).toBeFocused();

    // The Unread view is a URL view: marking removes the row, focus stays in the list.
    await page
      .getByRole("group", { name: copy.filters })
      .getByRole("button", { name: copy.unreadView })
      .click();
    await expect(page).toHaveURL(/\?unread=1$/);
    await expect(rows.first()).toContainText("Synthetic notice 2");
    await rows
      .first()
      .getByRole("button", { name: copy.markRead })
      .press("Enter");
    await expect(
      page.getByRole("link", { name: "Synthetic notice 2", exact: true }),
    ).toHaveCount(0);
    await expect(
      rows.first().getByRole("link", { name: "Synthetic notice 4" }),
    ).toBeFocused();

    // Back restores the earlier All view before leaving the page.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/${locale}/hr/notifications$`));
    await expect(
      page.getByRole("button", { name: copy.allView }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(20);
  });
}
