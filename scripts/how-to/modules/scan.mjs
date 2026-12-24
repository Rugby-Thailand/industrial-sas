import { ticketCamera } from "../../readme-assets/ticket.mjs";
import { th } from "../labels.mjs";
import { newOrder, saveJob } from "./jobs.mjs";

const PART = "กล่องบะหมี่ต้มยำ 30 ซอง";
const CUSTOMER = "บริษัท อรุณมินิมาร์ท จำกัด";
const label = (key, values) => th(`JobScan.${key}`, values);
const button = (page, name) => page.getByRole("button", { name });
const recordsOf = (order) =>
  `/finished-goods/scan/records?scans=${encodeURIComponent(JSON.stringify({ filter: "ALL", search: order }))}`;
const actionsFor = (page, order) =>
  button(page, label("recordActions", { job: order }));

/** The phone camera sees a printed job ticket with a fresh Job No. */
function camera(browser, dir) {
  const order = newOrder();
  return ticketCamera(browser, dir, {
    heading: "ใบ Job",
    maker: "ไลน์ผลิต 3 · โรงงานกล่องตัวอย่าง",
    order,
    product: "8850999400024",
    codeLabels: ["เลขที่ Job", "บาร์โค้ดสินค้า"],
    rows: [
      ["เลขที่ Job", order],
      ["สินค้า", PART],
      ["ลูกค้า", CUSTOMER],
      ["จำนวน", "120"],
    ],
  });
}

const searchLocation = (page) =>
  page
    .getByRole("combobox", { name: label("searchLocation") })
    .or(page.getByRole("textbox", { name: label("searchLocation") }));

async function scanTicket(d, page) {
  await d.step(`กด “${label("scanCode")}” แล้วส่องใบ Job`);
  await d.tap(button(page, label("scanCode")));
  await d.wait(3800);
  await d.step(`กด “${label("cameraDone")}” แล้วตรวจข้อมูล`);
  await d.tap(button(page, label("cameraDone")));
  await d.wait(1200);
  await d.step(`กด “${label("save", { count: 1 })}”`);
  await d.tap(button(page, label("save", { count: 1 })));
  await page.getByRole("link", { name: label("viewRecords") }).waitFor();
}

export const scan = {
  title: label("title"),
  shape: "tall",
  tasks: {
    receive: {
      title: "สแกนเข้าตำแหน่ง",
      start: "/finished-goods/scan",
      camera,
      ready: (page) => searchLocation(page).waitFor(),
      async run(d, page) {
        await d.step("พิมพ์ตำแหน่งที่วางสินค้า แล้วแตะเลือก");
        await d.enter(searchLocation(page), "R04");
        await d.tap(button(page, /R04/u).first());
        await scanTicket(d, page);
        await d.done("บันทึกใบ Job เข้าตำแหน่งแล้ว");
      },
    },
    later: {
      title: "บันทึกก่อน ระบุตำแหน่งทีหลัง",
      start: "/finished-goods/scan",
      camera,
      ready: (page) => searchLocation(page).waitFor(),
      async run(d, page) {
        await d.step("พิมพ์จุดที่วางไว้ชั่วคราว");
        await d.enter(searchLocation(page), "หน้าลิฟต์");
        await d.step("แตะ “บันทึกไว้ก่อน ระบุตำแหน่งภายหลัง”");
        await d.tap(button(page, /บันทึกไว้ก่อน/u));
        await scanTicket(d, page);
        await d.done(`ใบ Job จะรออยู่ที่ “${label("unmapped")}”`);
      },
    },
    ship: {
      title: "ส่งออก",
      prepare: async (session) => {
        const order = await saveJob(session, { zone: /R04/u, part: PART });
        return { order, start: recordsOf(order) };
      },
      ready: (page, { order }) => actionsFor(page, order).waitFor(),
      async run(d, page, { order }) {
        await d.step("ติ๊กเลือกใบ Job ที่จะส่ง");
        await d.tap(
          page.getByRole("checkbox", { name: new RegExp(order, "u") }),
        );
        await d.step(`กด “${label("shipOut")}”`);
        await d.tap(
          button(page, label("shipOutSelected", { count: 1 })).first(),
        );
        await d.step("ใส่เลขใบส่งของ (ไม่บังคับ)");
        await d.enter(
          page.getByRole("dialog").getByRole("textbox").first(),
          "DN-26-1224",
        );
        await d.step(`กด “${label("shipOutConfirm", { count: 1 })}”`);
        await d.tap(button(page, label("shipOutConfirm", { count: 1 })));
        await page.getByText(label("shippedNotice", { count: 1 })).waitFor();
        await d.done("ส่งออกแล้ว ถ้ากดผิด คืนเข้าสต็อกได้ภายใน 24 ชั่วโมง", {
          hold: 3000,
        });
      },
    },
    fix: {
      title: "แก้ใบ Job ที่ผิด",
      prepare: async (session) => {
        const order = await saveJob(session, {
          zone: /R04/u,
          part: PART,
          quantity: 12,
        });
        return { order, start: recordsOf(order) };
      },
      ready: (page, { order }) => actionsFor(page, order).waitFor(),
      async run(d, page, { order }) {
        await d.step("กดปุ่มเมนูของใบ Job");
        await d.tap(actionsFor(page, order));
        await d.step(`เลือก “${label("editRecord")}”`);
        await d.tap(page.getByRole("menuitem", { name: label("editRecord") }));
        await d.step("แก้จำนวนให้ถูกต้อง");
        await d.enter(page.getByLabel(label("quantity")), "120");
        await d.step(`กด “${label("saveCorrection")}”`);
        await d.tap(button(page, label("saveCorrection")));
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await d.done("แก้แล้ว ประวัติการแก้ไขยังดูได้");
      },
    },
  },
};
