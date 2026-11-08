import { expect } from "@playwright/test";
import { writeFileSync } from "node:fs";

// Uses the ordinary runtime's existing authenticated page. No auth or writes.
export async function inlineHelpProof(
  p,
  { base, out, attempt, locale, width },
) {
  const th = locale === "th";
  const labels = {
    help: th ? "ข้อมูลภาพ" : "Image info",
    choose: th ? "เลือกภาพ" : "Choose image",
    start: th ? "เปิดกล้อง" : "Start camera",
    job: th ? "เลขที่ Job" : "Job No.",
    product: th ? "บาร์โค้ดสินค้า" : "Product barcode",
    privacy: th
      ? "อ่านบนเครื่อง ไม่ใช้ AI หรืออัปโหลด"
      : "On-device read · no AI or upload",
    formats: th
      ? "JPEG, PNG, WebP ไม่เกิน 25 MB"
      : "JPEG, PNG or WebP, up to 25 MB.",
  };
  const button = (name) => p.getByRole("button", { name, exact: true });
  const target = `${base}/${locale}/finished-goods/scan?qa=inline-help#tickets`;
  await p.goto(target);
  await p
    .getByRole("textbox", {
      name: th ? "ค้นหาตำแหน่ง" : "Search location",
      exact: true,
    })
    .fill("DEMO-ANNEX-F01-Z01");
  await p
    .getByRole("button", { name: /DEMO-ANNEX-F01-Z01/ })
    .first()
    .click();
  await button(th ? "เพิ่มใบ Job" : "Add ticket").click();
  await p
    .getByRole("textbox", { name: labels.job, exact: true })
    .fill("FO99990001");
  await button(th ? "สแกนหรือใช้ภาพ" : "Scan or image").click();
  await expect(p.locator("video")).toBeVisible();
  const observations = [];
  let retainedOwner;
  for (const sourcePresent of [false, true]) {
    if (sourcePresent) {
      // This existing image-selection path pauses the camera. Ticket mode
      // intentionally has no separate Stop button; its pressed mode owns Close.
      await p
        .getByLabel(labels.choose, { exact: true })
        .setInputFiles("output/ui-loop/assets/ticket-pair.jpg");
      await button(th ? "ใช้ 2 รหัสที่อ่านได้" : "Use 2 codes").click();
      await expect(
        p.getByRole("textbox", { name: labels.product, exact: true }),
      ).toHaveValue("UILOOP-PRODUCT-01");
    }
    const summary = p.locator("summary").filter({ hasText: labels.help });
    const details = summary.locator("..");
    await expect(summary).toHaveCount(1);
    await expect(button(labels.choose)).toHaveCount(1);
    await expect(button(labels.start)).toHaveCount(sourcePresent ? 1 : 0);
    const initial = await p.evaluate(() => ({
      href: location.href,
      length: history.length,
    }));
    const owner = await details.elementHandle();
    if (retainedOwner) {
      expect(
        await details.evaluate(
          (el, original) => el === original,
          retainedOwner,
        ),
      ).toBe(true);
      await expect(details).toHaveAttribute("open");
      await retainedOwner.dispose();
    }
    const controls = [
      ...(sourcePresent ? [button(labels.start)] : []),
      button(labels.choose),
      summary,
    ];
    const order = [];
    await controls[0].focus();
    for (let index = 0; index < controls.length; index++) {
      if (index) await p.keyboard.press("Tab");
      await expect(controls[index]).toBeFocused();
      order.push(await controls[index].textContent());
    }
    await p.keyboard.press("Shift+Tab");
    await expect(button(labels.choose)).toBeFocused();
    await p.keyboard.press("Tab");
    await expect(summary).toBeFocused();
    if (sourcePresent) await p.keyboard.press("Space");
    await expect(details).not.toHaveAttribute("open");
    for (const expanded of [false, true]) {
      if (expanded) {
        await p.keyboard.press("Enter");
        await expect(details).toHaveAttribute("open");
        await expect(
          details.getByText(labels.privacy, { exact: true }),
        ).toBeVisible();
        await expect(
          details.getByText(labels.formats, { exact: true }),
        ).toBeVisible();
      }
      const screenshot = `runtime-a${attempt}-inline-help-${locale}-${width}-${sourcePresent ? "sources" : "live"}-${expanded ? "expanded" : "collapsed"}.png`;
      const measurement = await measureInlineHelpGeometry(
        p,
        controls,
        details,
        {
          out,
          screenshot,
        },
      );
      const { boxes, helpBox, sourceBox } = measurement.snapshot;
      for (const { box, overflow, computed } of boxes) {
        expect(box).not.toBeNull();
        expect(box.width).toBeGreaterThanOrEqual(48);
        expect(box.height).toBeGreaterThanOrEqual(48);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(overflow).toBeLessThanOrEqual(1);
        expect(Number.parseFloat(computed.minHeight)).toBeGreaterThanOrEqual(
          48,
        );
        if (width === 1440) expect(computed.finePointer).toBe(true);
      }
      for (let i = 1; i < boxes.length; i++) {
        const prev = boxes[i - 1].box,
          next = boxes[i].box;
        expect(
          next.y >= prev.y + prev.height - 1 ||
            (Math.abs(next.y - prev.y) <= 1 &&
              next.x >= prev.x + prev.width - 1),
        ).toBe(true);
      }
      if (expanded) {
        expect(Math.abs(helpBox.x - sourceBox.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(helpBox.width - sourceBox.width)).toBeLessThanOrEqual(
          1,
        );
        expect(
          await details.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      observations.push({
        sourcePresent,
        expanded,
        order,
        boxes,
        helpBox,
        sourceBox,
        screenshot,
        measurement,
      });
    }
    await p.keyboard.press("Space");
    await expect(details).not.toHaveAttribute("open");
    await p.keyboard.press("Enter");
    await expect(details).toHaveAttribute("open");
    const format = p.getByRole("combobox", {
      name: th ? "ประเภทหน่วยจัดเก็บ" : "Unit type",
      exact: true,
    });
    const originalFormat = (await format.innerText()).trim();
    const alternative = th ? "แพ็กเกจ / กล่อง" : "Package / box";
    expect(originalFormat).not.toBe(alternative);
    await format.click();
    await p.getByRole("option", { name: alternative, exact: true }).click();
    await expect(format).toHaveText(alternative);
    expect(
      await details.evaluate((el, original) => el === original, owner),
    ).toBe(true);
    await expect(details).toHaveAttribute("open");
    expect(
      await p.evaluate(() => ({ href: location.href, length: history.length })),
    ).toEqual(initial);
    await format.click();
    await p.getByRole("option", { name: originalFormat, exact: true }).click();
    await expect(format).toHaveText(originalFormat);
    expect(
      await details.evaluate((el, original) => el === original, owner),
    ).toBe(true);
    await expect(details).toHaveAttribute("open");
    expect(
      await p.evaluate(() => ({ href: location.href, length: history.length })),
    ).toEqual(initial);
    retainedOwner = owner;
  }
  await retainedOwner.dispose();
  await button(th ? "ปิดตัวสแกน" : "Close scanner").click();
  await expect(
    p.locator("summary").filter({ hasText: labels.help }),
  ).toHaveCount(0);
  await expect(p).toHaveURL(
    (url) =>
      ![...url.searchParams.keys()].some((key) => key.startsWith("overlay")),
  );
  await expect(
    p.getByRole("textbox", { name: labels.job, exact: true }),
  ).toHaveValue("FO99990001");
  await p.goBack();
  await expect(
    p.getByRole("textbox", {
      name: th ? "ค้นหาตำแหน่ง" : "Search location",
      exact: true,
    }),
  ).toBeVisible();
  await expect(p).toHaveURL(target);
  writeFileSync(
    `${out}/runtime-a${attempt}-inline-help-${locale}-${width}.json`,
    JSON.stringify(
      {
        locale,
        width,
        observations,
        exactOrigin: target,
        noSaveOrAiAction: true,
        limits:
          "Actual emulated Chromium keyboard/rectangles; not physical hardware or overall accessibility proof.",
      },
      null,
      2,
    ) + "\n",
  );
}

// Read all related viewport geometry in one browser task. Poll only for exact
// stability under Playwright's existing assertion timeout; no new tolerance.
export async function measureInlineHelpGeometry(
  p,
  controls,
  details,
  { out, screenshot },
) {
  const nodes = await Promise.all(
    controls.map((control) => control.elementHandle()),
  );
  const detail = await details.elementHandle();
  const trace = {
    samples: [],
    screenshot,
    stable: false,
    limitation:
      "Atomic stable measurement does not establish the cause of earlier separately sampled failures.",
  };
  const tracePath = `${out}/${screenshot.replace(/\.png$/, "-geometry.json")}`;
  writeFileSync(tracePath, JSON.stringify(trace, null, 2) + "\n", {
    flag: "wx",
  });
  const persist = () =>
    writeFileSync(tracePath, JSON.stringify(trace, null, 2) + "\n");
  let previous, snapshot, waitError, screenshotError;
  try {
    try {
      await expect
        .poll(
          async () => {
            snapshot = await p.evaluate(
              ({ nodes, detail }) => {
                const rect = (el) => el.getBoundingClientRect().toJSON();
                return {
                  sampledAt: performance.now(),
                  viewport: {
                    width: innerWidth,
                    height: innerHeight,
                    dpr: devicePixelRatio,
                  },
                  scroll: { x: scrollX, y: scrollY },
                  disclosure: {
                    open: detail.open,
                    connected: detail.isConnected,
                  },
                  active: {
                    tag: document.activeElement?.tagName,
                    label: document.activeElement?.getAttribute("aria-label"),
                    text: document.activeElement?.textContent,
                  },
                  fonts: document.fonts.status,
                  boxes: nodes.map((el) => ({
                    label: el.textContent,
                    box: rect(el),
                    overflow: el.scrollWidth - el.clientWidth,
                    computed: {
                      minHeight: getComputedStyle(el).minHeight,
                      finePointer: matchMedia("(pointer: fine)").matches,
                    },
                    connected: el.isConnected,
                  })),
                  helpBox: rect(detail),
                  sourceBox: rect(detail.parentElement),
                };
              },
              { nodes, detail },
            );
            trace.samples.push(snapshot);
            const signature = JSON.stringify({
              viewport: snapshot.viewport,
              scroll: snapshot.scroll,
              disclosure: snapshot.disclosure,
              boxes: snapshot.boxes,
              helpBox: snapshot.helpBox,
              sourceBox: snapshot.sourceBox,
            });
            const stable = previous === signature;
            previous = signature;
            trace.stable = stable;
            persist();
            return stable;
          },
          {
            message:
              "Inline help geometry stabilizes within the existing assertion timeout",
          },
        )
        .toBe(true);
    } catch (error) {
      waitError = error;
    }
    // Preserve the original pixels and full measurements before semantic checks,
    // including when the stability wait itself failed.
    try {
      await p.screenshot({
        path: `${out}/${screenshot}`,
        fullPage: true,
        animations: "disabled",
      });
    } catch (error) {
      screenshotError = error;
    }
    try {
      trace.afterScreenshot = await p.evaluate(() => ({
        sampledAt: performance.now(),
        scroll: { x: scrollX, y: scrollY },
        viewport: { width: innerWidth, height: innerHeight },
      }));
    } catch (error) {
      trace.afterScreenshotError = String(error);
      screenshotError ??= error;
    }
    trace.waitError = waitError ? String(waitError) : null;
    trace.screenshotError = screenshotError ? String(screenshotError) : null;
    persist();
    if (waitError) throw waitError;
    if (screenshotError) throw screenshotError;
    return { snapshot, tracePath, ...trace };
  } finally {
    await Promise.all(
      [...nodes, detail].filter(Boolean).map((handle) => handle.dispose()),
    );
  }
}
