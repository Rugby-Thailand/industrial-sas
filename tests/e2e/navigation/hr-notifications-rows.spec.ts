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

for (const locale of ["en", "th"] as const)
  for (const width of [320, 390] as const)
    test(`${locale} phone notification rows keep the title whole and open from anywhere on the notice at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const copy = messagesFor(locale).Hr.notifications;
      await page.goto(`/${locale}/hr/notifications`);
      await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
        "data-ready",
        "true",
      );
      const row = page.getByTestId("hr-notification").first();
      const open = row.getByRole("link", { name: "Synthetic notice 1" });
      const mark = row.getByRole("button", { name: copy.markRead });
      await expect(mark).toBeVisible();
      // The time moves to its own line; the title is not split around it.
      const title = (await open.boundingBox())!;
      expect(title.height).toBeLessThanOrEqual(24);
      // The whole visible card, padding and corners included, apart from
      // Mark read, opens the notice: a 44px+ target.
      const hits = await row.evaluate((element) => {
        const card = element.getBoundingClientRect();
        const line = element.firstElementChild!.getBoundingClientRect();
        const button = element.querySelector("button")!.getBoundingClientRect();
        const at = (x: number, y: number) =>
          document.elementFromPoint(x, y)?.closest("a, button")?.tagName ??
          null;
        const middle = line.top + line.height / 2;
        return {
          height: line.height,
          top: at(line.left + 4, line.top + 2),
          bottom: at(line.left + 4, line.bottom - 2),
          beside: at(button.left - 4, middle),
          leftPadding: at(card.left + (line.left - card.left) / 2, middle),
          rightPadding: at(card.right - (card.right - line.right) / 2, middle),
          topPadding: at(line.left + 4, card.top + (line.top - card.top) / 2),
          bottomPadding: at(
            line.left + 4,
            card.bottom - (card.bottom - line.bottom) / 2,
          ),
          corners: [
            at(card.left + 1, card.top + 1),
            at(card.right - 1, card.top + 1),
            at(card.left + 1, card.bottom - 1),
            at(card.right - 1, card.bottom - 1),
          ],
          button: at(
            button.left + button.width / 2,
            button.top + button.height / 2,
          ),
        };
      });
      expect(hits).toEqual({
        height: hits.height,
        top: "A",
        bottom: "A",
        beside: "A",
        leftPadding: "A",
        rightPadding: "A",
        topPadding: "A",
        bottomPadding: "A",
        corners: ["A", "A", "A", "A"],
        button: "BUTTON",
      });
      expect(hits.height).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    });
