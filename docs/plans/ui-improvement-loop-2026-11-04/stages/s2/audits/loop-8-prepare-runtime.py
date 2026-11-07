from pathlib import Path
s=Path('scripts/ui-loop/stage2/runtime.mjs').read_text()
needle='  for (const width of [390, 1440]) {\n    await run(\n      "Photo AI explicit Close'
assert needle in s
pos=s.index(needle)
s=s[:pos]+'''  for (const locale of ["th", "en"]) {
    const th = locale === "th";
    await run(
      `Photo AI phone ${locale}: shutter and read action remain inside the normal viewport before and after retaining a photo`,
      async (p) => {
        const target = `${base}/${locale}/finished-goods/scan?qa=photo-reach#tickets`;
        const aiRequests = [];
        p.on("request", (request) => {
          if (new URL(request.url()).pathname.startsWith("/api/ai")) aiRequests.push(request.method());
        });
        await p.goto(target);
        await p.getByRole("textbox", { name: th ? "ค้นหาตำแหน่ง" : "Search location", exact: true }).fill("DEMO-ANNEX-F01-Z01");
        await p.getByRole("button", { name: /DEMO-ANNEX-F01-Z01/ }).first().click();
        await button(p, th ? "ถ่ายรูป AI" : "Photo AI").click();
        const shutter = button(p, th ? "ถ่ายรูป" : "Take photo");
        await expect(shutter).toBeEnabled();
        const observations = [];
        for (const count of [0, 1]) {
          if (count) {
            await p.locator("input[type=file][multiple]").setInputFiles("output/ui-loop/assets/ticket-pair.jpg");
            await expect(p.getByText(th ? "1 / 20 รูป" : "1 / 20 photos", { exact: true })).toBeVisible();
          }
          await p.evaluate(() => window.scrollTo(0, 0));
          const read = button(p, th ? `ให้ AI อ่าน ${count} รูป` : `Read ${count} ${count === 1 ? "photo" : "photos"} with AI`);
          const controls = [];
          for (const control of [shutter, read, button(p, th ? "เลือกรูป" : "Choose photos")]) {
            await expect(control).toBeVisible();
            const box = await control.boundingBox();
            expect(box).not.toBeNull();
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + box.height).toBeLessThanOrEqual(844);
            expect(box.height).toBeGreaterThanOrEqual(48);
            expect(box.width).toBeGreaterThanOrEqual(48);
            controls.push({ label: await control.textContent(), ...box });
          }
          const screenshot = `runtime-a${attempt}-photo-reach-${locale}-${count}.png`;
          await p.screenshot({ path: `${out}/${screenshot}`, animations: "disabled" });
          observations.push({ retainedPhotos: count, scrollY: await p.evaluate(() => scrollY), controls, screenshot });
        }
        expect(aiRequests).toEqual([]);
        writeFileSync(`${out}/runtime-a${attempt}-photo-reach-${locale}.json`, JSON.stringify({ locale, viewport: {width:390,height:844}, observations, aiRequests, limits:"Emulated phone, actual DOM rectangles; no physical camera, keyboard or field proof." }, null, 2)+"\\n");
        await button(p, th ? "ปิดถ่ายรูป AI" : "Close Photo AI").click();
        await foregroundClosed(p);
        await p.goBack();
        await expect(p.getByRole("textbox", { name: th ? "ค้นหาตำแหน่ง" : "Search location", exact:true })).toBeVisible();
        await expect(p).toHaveURL(target);
      }, 390, locale,
    );
  }
'''+s[pos:]
needle='''        await expect(accepted).toContainText("P-000006");
        await input.setInputFiles("output/ui-loop/assets/package-rejected.png");'''
repl='''        await expect(accepted).toContainText("P-000006");
        await dialog.evaluate((element) => {
          for (const animation of element.getAnimations({ subtree: true })) { try { animation.finish(); } catch {} }
        });
        const acceptedControls = await Promise.all(["Start camera", "Choose image", "Done scanning"].map(async (name) => ({ name, box: await button(dialog, name).boundingBox() })));
        await input.setInputFiles("output/ui-loop/assets/package-rejected.png");'''
assert needle in s;s=s.replace(needle,repl,1)
needle='''        const footerButtons = dialog
          .locator('[data-slot="dialog-footer"]')'''
repl='''        const rejectedControls = await Promise.all(["Start camera", "Choose image", "Done scanning"].map(async (name) => ({ name, box: await button(dialog, name).boundingBox() })));
        if (width === 390) {
          for (let i=0;i<acceptedControls.length;i++) {
            expect(acceptedControls[i].box).not.toBeNull();
            expect(rejectedControls[i].box).not.toBeNull();
            expect(Math.abs(acceptedControls[i].box.y - rejectedControls[i].box.y)).toBeLessThanOrEqual(1);
          }
        }
        const footerButtons = dialog
          .locator('[data-slot="dialog-footer"]')'''
assert needle in s;s=s.replace(needle,repl,1)
needle='''              rectangles,
              tabOrder: [''';assert needle in s;s=s.replace(needle,'''              rectangles,
              feedbackStability: { acceptedControls, rejectedControls, assertedPhoneYDifferenceAtMost: 1 },
              tabOrder: [''',1)
Path('output/ui-loop/s2/loop-8/runtime-prepared.mjs').write_text(s)
