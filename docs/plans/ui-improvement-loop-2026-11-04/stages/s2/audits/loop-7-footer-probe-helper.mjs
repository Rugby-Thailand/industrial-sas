// Prepared offline; insert into Stage2's existing authenticated runtime harness.
// No navigation, writes, authentication or fixture mutation is performed here.
async function footerProof(
  p,
  dialog,
  { name, locale, width, labels, wrapLabel },
) {
  await expect(dialog).toBeVisible();
  await dialog.evaluate(async (el) => {
    await Promise.all(
      el
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {})),
    );
  });
  const footer = dialog.locator('[data-slot="dialog-footer"]');
  const buttons = footer.getByRole("button");
  await expect(buttons).toHaveCount(labels.length);
  const rectangles = await buttons.evaluateAll((items) =>
    items.map((button) => {
      const r = button.getBoundingClientRect();
      return {
        label: button.textContent.trim(),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        disabled: button.disabled,
      };
    }),
  );
  expect(rectangles.map((r) => r.label)).toEqual(labels);
  for (let i = 0; i < rectangles.length; i++) {
    const r = rectangles[i];
    expect(r.height).toBeGreaterThanOrEqual(width === 390 ? 48 : 36);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(width);
    expect(r.y + r.height).toBeLessThanOrEqual(width === 390 ? 844 : 900);
    if (i > 0) {
      const previous = rectangles[i - 1];
      if (width === 390)
        expect(r.y).toBeGreaterThanOrEqual(previous.y + previous.height);
      else expect(r.x).toBeGreaterThanOrEqual(previous.x + previous.width);
    }
  }
  const readFocus = () =>
    p.evaluate(() => ({
      text: document.activeElement?.textContent?.trim(),
      label: document.activeElement?.getAttribute("aria-label"),
      tag: document.activeElement?.tagName,
    }));
  await buttons.first().focus();
  const forward = [await readFocus()];
  for (let i = 1; i < labels.length; i++) {
    await p.keyboard.press("Tab");
    await expect(buttons.nth(i)).toBeFocused();
    forward.push(await readFocus());
  }
  await p.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: wrapLabel, exact: true }),
  ).toBeFocused();
  forward.push(await readFocus());
  await p.keyboard.press("Shift+Tab");
  await expect(buttons.last()).toBeFocused();
  const reverse = [await readFocus()];
  for (let i = labels.length - 2; i >= 0; i--) {
    await p.keyboard.press("Shift+Tab");
    await expect(buttons.nth(i)).toBeFocused();
    reverse.push(await readFocus());
  }
  const stem = `runtime-a${attempt}-footer-${name}-${locale}-${width}`;
  await p.screenshot({ path: `${out}/${stem}.png`, animations: "disabled" });
  writeFileSync(
    `${out}/${stem}.json`,
    JSON.stringify(
      {
        name,
        locale,
        width,
        rectangles,
        forward,
        reverse,
        start: "Explicit first-footer focus; subsequent real Tab and Shift+Tab",
        limitation:
          "Caller footer geometry/focus only; not an overall accessibility, hardware or pending-write pass",
      },
      null,
      2,
    ) + "\n",
  );
}
