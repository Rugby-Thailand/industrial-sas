from pathlib import Path
p=Path('scripts/ui-loop/stage2/runtime.mjs');s=p.read_text();helper=Path('output/ui-loop/s2/loop-7/footer-probe-helper.mjs').read_text();idx=s.index('\ntry {\n  const c = await browser.newContext();');s=s[:idx]+'\n'+helper+s[idx:]
s=s.replace('''        const keep = button(guard, "Keep editing");''','''        await footerProof(p, guard, { name: "intake-guard", locale: "en", width, labels: ["Keep editing", "Discard changes"], wrapLabel: "Close dialog" });
        const keep = button(guard, "Keep editing");''',1)
s=s.replace('''        await expect(button(p, "Keep editing")).toBeFocused();
        await p.keyboard.press("Enter");''','''        await expect(button(p, "Keep editing")).toBeFocused();
        await footerProof(p, p.getByRole("dialog", { name: "Discard changes?", exact: true }), { name: "correction-guard", locale: "en", width, labels: ["Keep editing", "Discard changes"], wrapLabel: "Close dialog" });
        await p.keyboard.press("Enter");''',1)
needle='''        await expect(button(guard, "แก้ไขต่อ")).toBeFocused();'''
a=s.index(needle);s=s[:a]+s[a:].replace(needle,needle+'''\n        await footerProof(p, guard, { name: "intake-guard", locale: "th", width, labels: ["แก้ไขต่อ", "ละทิ้งการเปลี่ยนแปลง"], wrapLabel: "ปิดหน้าต่าง" });''',1)
a=s.index(needle,a+len(needle)+100);s=s[:a]+s[a:].replace(needle,needle+'''\n        await footerProof(p, guard, { name: "correction-guard", locale: "th", width, labels: ["แก้ไขต่อ", "ละทิ้งการเปลี่ยนแปลง"], wrapLabel: "ปิดหน้าต่าง" });''',1)
a=s.index('  await run(\n    "Record bulk and menu delete');b=s.index('  for (const width of [390, 1440]) {',a+1)
s=s[:a]+'''  for (const locale of ["en", "th"]) {
    const th = locale === "th";
    for (const width of [390, 1440]) {
      await run(
        `Record delete footer ${locale}: Cancel, Escape and native close retain rows and exact-origin next Back`,
        async (p) => {
          const origin = `${base}/${locale}/finished-goods/scan?qa=delete-origin#records`;
          await p.goto(origin);
          await expect(p.locator("main h1")).toBeVisible();
          await p.goto(`${base}/${locale}/finished-goods/scan/records?qa=delete#rows`);
          const row = p.locator("main ul[aria-busy] > li").first();
          await expect(row).toBeVisible();
          const original = await row.textContent();
          await row.getByRole("checkbox").check();
          const bulk = p.getByRole("button", { name: th ? "ลบที่เลือก 1 รายการ" : "Delete 1 selected record", exact: true });
          await bulk.click();
          const dialog = p.getByRole("dialog");
          const cancel = dialog.getByRole("button", { name: th ? "ยกเลิก" : "Cancel", exact: true });
          await footerProof(p, dialog, { name: "record-delete", locale, width, labels: th ? ["ยกเลิก", "ลบ"] : ["Cancel", "Delete"], wrapLabel: th ? "ยกเลิก" : "Cancel" });
          await cancel.click();
          await expect(dialog).toHaveCount(0);
          await expect(bulk).toBeFocused();
          await expect(row).toHaveText(original);
          await expect(row.getByRole("checkbox")).toBeChecked();
          await foregroundClosed(p);
          const actions = row.getByRole("button", { name: th ? /^ตัวเลือกรายการ / : /^Actions for record / });
          async function openMenuDelete() {
            await actions.click();
            await p.getByRole("menuitem", { name: th ? /^ลบรายการ / : /^Delete record / }).click();
            await expect(dialog).toBeVisible();
          }
          await openMenuDelete();
          await p.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await openMenuDelete();
          await cancel.click();
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await openMenuDelete();
          await p.goBack();
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await expect(row).toHaveText(original);
          await expect(row.getByRole("checkbox")).toBeChecked();
          await foregroundClosed(p);
          await p.goBack();
          await expect(p).toHaveURL(origin);
        }, width, locale,
      );
    }
  }
'''+s[b:]
Path('output/ui-loop/s2/loop-7/runtime-prepared.mjs').write_text(s)
