import { th } from "../labels.mjs";
import { value } from "./jobs.mjs";
import { asEmployee } from "./people.mjs";

const label = (key, values) => th(`Hr.${key}`, values);
const button = (page, name) =>
  page.getByRole("button", { name, exact: true }).first();
const isoDay = (offset) =>
  new Date(Date.now() + 7 * 3600_000 + offset * 864e5)
    .toISOString()
    .slice(0, 10);
const LEAVE_REASON = "พาแม่ไปหาหมอ";
const FIX_REASON = "ลืมลงเวลา";
const SAVED_IN = label("today.savedIn", { time: "" }).trim();
const SAVED_OUT = label("today.savedOut", { time: "" }).trim();

async function until(check, what) {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`Still waiting: ${what}`);
}

/** The first workday from `offset` days ahead that this request may use. */
async function freeDay(preview, offset, type, reason) {
  let last;
  for (let i = offset; i < offset + 12; i += 1) {
    const day = isoDay(i);
    const draft = { type, from: day, to: day, reason };
    last = await preview(draft);
    if (last?.ok) return { ...draft, hash: last.previewHash };
  }
  throw new Error(`No free ${type} day: ${JSON.stringify(last)}`);
}

/** Takes back requests an earlier recording left waiting. */
async function withdrawLeave({ convex }) {
  const { page } = value(
    await convex.query("hr/leave:history", {
      paginationOpts: { numItems: 50, cursor: null },
    }),
  );
  for (const row of page)
    if (row.status === "PENDING" && row.reason === LEAVE_REASON)
      await convex.mutation("hr/leave:cancel", {
        requestId: `how-to-leave-${row._id}`,
        leaveRequestId: row._id,
        expectedVersion: row.version,
      });
}

/** Shows the shift's own times, whatever the clock says while recording. */
const shiftTimes = (page) =>
  page.addInitScript(
    (rules) => {
      const time = /\d\d:\d\d/u;
      new MutationObserver(() => {
        const found = document.createTreeWalker(
          document.body ?? document.documentElement,
          NodeFilter.SHOW_TEXT,
        );
        while (found.nextNode()) {
          const node = found.currentNode;
          for (const { testId, notice, shown } of rules)
            if (
              time.test(node.nodeValue) &&
              !node.nodeValue.includes(shown) &&
              (node.nodeValue.startsWith(notice) ||
                node.parentElement?.closest(`[data-testid="${testId}"]`))
            )
              node.nodeValue = node.nodeValue.replace(time, shown);
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    },
    [
      { testId: "hr-today-in", notice: SAVED_IN, shown: "07:56" },
      { testId: "hr-today-out", notice: SAVED_OUT, shown: "17:04" },
    ],
  );

export const hr = {
  title: "ลงเวลาและการลา",
  shape: "tall",
  tasks: {
    // Once a day: record it before the test user has clocked in.
    clock: {
      title: "ลงเวลาเข้า–ออกงาน",
      start: "/hr/today",
      prepare: async ({ page }) => {
        await shiftTimes(page);
        // The app asks before a clock-out within a minute of the clock-in.
        page.on("dialog", (dialog) => void dialog.accept());
      },
      ready: (page) => button(page, label("today.clockIn")).waitFor(),
      async run(d, page) {
        await d.step(`ถึงที่ทำงาน กด “${label("today.clockIn")}”`);
        await d.tap(button(page, label("today.clockIn")));
        await button(page, label("today.clockOut")).waitFor();
        await d.step("ตรวจเวลาเข้าบนหน้าจอ");
        await d.show(page.getByTestId("hr-today-in"));
        await d.step(`เลิกงาน กด “${label("today.clockOut")}”`);
        await d.tap(button(page, label("today.clockOut")));
        await page.getByText(SAVED_OUT).waitFor();
        await d.done("บันทึกเวลาเข้าและออกของวันนี้แล้ว");
      },
    },
    leave: {
      title: "ขอลา",
      start: "/hr/leave",
      prepare: async (session) => {
        await withdrawLeave(session);
        return freeDay(
          async (draft) =>
            value(await session.convex.query("hr/leave:preview", draft)),
          2,
          "PERSONAL",
          LEAVE_REASON,
        );
      },
      ready: (page) =>
        page.getByRole("combobox", { name: label("leave.type") }).waitFor(),
      async run(d, page, { from, to }) {
        await d.step("เลือกประเภทการลา");
        await d.tap(page.getByRole("combobox", { name: label("leave.type") }));
        await d.tap(
          page.getByRole("option", { name: label("leave.types.PERSONAL") }),
        );
        await d.step("เลือกวันเริ่มและวันสิ้นสุด");
        await d.set(page.getByLabel(label("leave.from")), from);
        await d.set(page.getByLabel(label("leave.to")), to);
        await d.step("พิมพ์เหตุผล");
        const reason = page.getByRole("textbox", {
          name: label("leave.reason"),
          exact: true,
        });
        await d.enter(reason, LEAVE_REASON);
        await d.step(`กด “${label("leave.preview")}”`);
        await d.tap(button(page, label("leave.preview")));
        await d.step(`ติ๊กยืนยัน แล้วกด “${label("leave.submit")}”`);
        await d.tap(
          page.getByRole("checkbox", { name: label("leave.previewConfirm") }),
        );
        await d.tap(button(page, label("leave.submit")));
        await until(
          async () => (await reason.inputValue()) === "",
          "leave sent",
        );
        await d.done("ส่งคำขอแล้ว ดูสถานะได้ที่ “คำขอลาของคุณ”");
      },
    },
    fix: {
      title: "ขอแก้เวลา",
      start: "/hr/time",
      prepare: async ({ convex }) => {
        const { items } = value(await convex.query("hr/self:requests", {}));
        for (const row of items)
          if (row.status === "PENDING" && row.reason === FIX_REASON)
            await convex.mutation("hr/corrections:withdraw", {
              requestId: `how-to-fix-${row.id}`,
              correctionId: row.id,
              expectedVersion: row.version,
            });
        const { rows } = value(
          await convex.query("hr/self:history", {
            from: isoDay(-20),
            to: isoDay(-1),
          }),
        );
        const missed = rows.find(
          (row) =>
            row.plan?.kind === "SCHEDULED" &&
            !row.originalEndAt &&
            (!row.correction || row.correction.status === "WITHDRAWN"),
        );
        if (!missed) throw new Error("No recent workday lacks a clock-out");
        return { day: missed.businessDate };
      },
      ready: (page) =>
        page.getByRole("list", { name: "ประวัติการลงเวลา" }).waitFor(),
      async run(d, page, { day }) {
        await d.step("เปิดประวัติการลงเวลา แล้วกด “ต้องตรวจสอบ”");
        await d.tap(page.getByRole("button", { name: /^ต้องตรวจสอบ/u }));
        await d.step("เลือกวันที่เวลาขาดหรือผิด");
        await d.tap(
          page
            .locator(`a[href$="/hr/time/${day}"]`)
            .filter({ visible: true })
            .first(),
        );
        await d.step("ใส่เวลาเข้าและเวลาออกที่ถูกต้อง");
        await d.set(page.getByLabel(label("correction.start")), "08:00");
        await d.set(page.getByLabel(label("correction.end")), "17:00");
        await d.step("พิมพ์เหตุผล");
        await d.enter(
          page.getByRole("textbox", {
            name: label("correction.reason"),
            exact: true,
          }),
          FIX_REASON,
        );
        await d.step(`กด “${label("correction.submit")}”`);
        await d.tap(button(page, label("correction.submit")));
        await page.getByText(label("correction.submitted")).first().waitFor();
        await d.done("ส่งแล้ว ดูสถานะได้ที่ “คำขอของฉัน”");
      },
    },
    approve: {
      title: "หัวหน้า: อนุมัติการลา",
      start: "/hr/leave/review",
      prepare: async ({ page }) => {
        const organizationId = await page.evaluate(
          () => window.Clerk.organization.id,
        );
        const { hash, ...draft } = await freeDay(
          (args) => asEmployee("hr/leave:preview", args, organizationId),
          25,
          "ANNUAL",
          "ไปงานรับปริญญาน้อง",
        );
        const sent = await asEmployee(
          "hr/leave:submit",
          {
            ...draft,
            requestId: `how-to-leave-${Date.now()}`,
            expectedPreviewHash: hash,
          },
          organizationId,
        );
        if (sent?.written === false) throw new Error(JSON.stringify(sent));
      },
      ready: (page) =>
        page
          .getByRole("link", { name: label("leave.openRecord") })
          .first()
          .waitFor(),
      async run(d, page) {
        await d.step(`เลือกคำขอ แล้วกด “${label("leave.openRecord")}”`);
        await d.tap(
          page.getByRole("link", { name: label("leave.openRecord") }).first(),
        );
        await d.step("ตรวจวันที่ลาและเหตุผล");
        await button(page, label("leave.approve")).waitFor();
        await d.wait(900);
        await d.step(`กด “${label("leave.approve")}”`);
        await d.tap(button(page, label("leave.approve")));
        await button(page, label("leave.approve")).waitFor({ state: "hidden" });
        await d.done("อนุมัติแล้ว พนักงานเห็นสถานะใหม่ทันที");
      },
    },
  },
};
