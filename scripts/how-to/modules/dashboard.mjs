import { saveJob } from "./jobs.mjs";

const LATE = [
  ["บริษัท ริมน้ำโฮเทล จำกัด", "กล่องเบเกอรี่ 6 ชิ้น", -2],
  ["บริษัท ช้อนทองเคเทอริ่ง จำกัด", "กล่องอาหารกลางวัน", -4],
  ["บริษัท อรุณมินิมาร์ท จำกัด", "กล่องบะหมี่ต้มยำ 30 ซอง", -1],
];
const start = "/finished-goods/dashboard";
const button = (page, name) => page.getByRole("button", { name }).first();
const region = (page, name) => page.getByRole("region", { name, exact: true });
const ready = (page) => button(page, /^เลยกำหนด/u).waitFor();

/** Three late jobs, unless an earlier recording already left some. */
async function prepare(session) {
  const { page, app } = session;
  await page.goto(`${app}/th${start}`);
  await region(page, "ต้องทำตอนนี้").getByRole("listitem").first().waitFor();
  if (await button(page, /^เลยกำหนด/u).isVisible()) return;
  for (const [customer, part, dueIn] of LATE)
    await saveJob(session, { zone: /R04/u, customer, part, dueIn });
}

export const dashboard = {
  title: "แดชบอร์ดสินค้าคงคลัง",
  shape: "wide",
  tasks: {
    today: {
      title: "ดูว่าวันนี้ต้องทำอะไร",
      start,
      prepare,
      ready,
      async run(d, page) {
        await d.step("เริ่มที่การ์ด “ต้องทำตอนนี้”");
        await d.show(region(page, "ต้องทำตอนนี้"));
        await d.step("กดรายการที่ต้องการดู เช่น “ส่งใน 3 วัน”");
        await d.tap(button(page, /^ส่งใน 3 วัน/u));
        await d.show(region(page, "ต้องส่งภายใน 3 วัน"), { ms: 900 });
        await d.done("เห็นวันส่ง ลูกค้า และจำนวนงานที่ต้องเตรียม");
      },
    },
    late: {
      title: "ตามงานที่เลยกำหนด",
      start,
      prepare,
      ready,
      async run(d, page) {
        await d.step("กด “เลยกำหนด”");
        await d.tap(button(page, /^เลยกำหนด/u));
        const late = region(page, "งานที่เลยกำหนด");
        await d.step("งานที่เลยนานที่สุดอยู่บนสุด");
        await d.show(late);
        await d.step("กดที่งาน เพื่อเปิดใบ Job");
        await d.tap(late.getByRole("link").first());
        await page.getByRole("checkbox").nth(1).waitFor();
        await d.wait(700);
        await d.done("เห็นตำแหน่งที่เก็บ และส่งออกได้จากหน้านี้");
      },
    },
    filter: {
      title: "ดูเฉพาะลูกค้ารายเดียว",
      start,
      prepare,
      ready,
      async run(d, page) {
        await d.step("กดปุ่มตัวกรอง");
        await d.tap(button(page, "ตัวกรอง"));
        const sheet = page.getByRole("dialog");
        await d.step("เลือกลูกค้า");
        await d.tap(sheet.getByRole("button", { name: LATE[2][0] }));
        await d.step("กดปุ่ม “แสดง … งาน”");
        await d.tap(sheet.getByRole("button", { name: /^แสดง \d+ งาน/u }));
        await sheet.waitFor({ state: "hidden" });
        await d.wait(900);
        await d.done("ทุกการ์ดแสดงเฉพาะลูกค้ารายนี้");
      },
    },
  },
};
