import { labelCamera } from "../../readme-assets/ticket.mjs";
import { th } from "../labels.mjs";
import { zones } from "./jobs.mjs";
import { makePallet, productId } from "./pallets.mjs";

const SKU = "BX3-NDL-T30";
const RACK = /R04/u;
const label = (key, values) => th(`FinishedGoods.${key}`, values);
const button = (page, name) => page.getByRole("button", { name }).first();
const palletPath = (id) => `/finished-goods/pallets/${id}`;
const heading = (page, name) => page.getByRole("heading", { name });

async function choosePlace(d, page, search, typed, name) {
  await d.enter(page.getByRole("textbox", { name: search }), typed);
  await d.wait(600);
  await d.tap(button(page, name));
  await d.step(
    `ตรวจตำแหน่งในภาพ แล้วกด “${label("copy.reserve-this-position")}”`,
  );
  await d.still(page.getByRole("figure").first());
  await d.wait(1200);
  await d.tap(button(page, label("copy.reserve-this-position")));
}

export const goods = {
  title: "สินค้าสำเร็จรูป",
  shape: "tall",
  tasks: {
    pack: {
      title: "แบ่งบรรจุเป็นพาเลท",
      prepare: async (session) => ({
        start: `/finished-goods/products/${await productId(session, SKU)}`,
      }),
      ready: (page) => button(page, "จัดเตรียมสินค้าเพิ่ม").waitFor(),
      async run(d, page) {
        await d.step("เปิดสินค้า แล้วกด “จัดเตรียมสินค้าเพิ่ม”");
        await d.tap(button(page, "จัดเตรียมสินค้าเพิ่ม"));
        await d.step("ใส่จำนวนทั้งหมดของชุดนี้");
        await d.enter(
          page.getByRole("spinbutton", {
            name: label("copy.batch-total-quantity"),
          }),
          "960",
        );
        await d.step("ใส่จำนวนต่อพาเลท ระบบแบ่งให้เอง");
        await d.enter(
          page.getByRole("spinbutton", { name: /^จำนวนต่อ/u }),
          "480",
        );
        await d.step(`กด “${label("copy.review-and-create")}”`);
        await d.tap(button(page, label("copy.review-and-create")));
        await d.step("ตรวจรายการ แล้วยืนยันสร้างพาเลท");
        await d.wait(700);
        await d.tap(button(page, /^ยืนยันสร้าง/u));
        await heading(page, label("copy.storage-units-created")).waitFor();
        await d.done("ได้พาเลทพร้อมรหัสแล้ว พิมพ์ป้ายไปติดได้เลย");
      },
    },
    store: {
      title: "นำพาเลทเข้าจัดเก็บ",
      prepare: async (session) => {
        const pallet = await makePallet(session, { sku: SKU });
        const zone = (await zones(session)).find((row) => RACK.test(row.label));
        return { pallet, zone, start: palletPath(pallet.id) };
      },
      camera: (browser, dir, { zone }) =>
        labelCamera(browser, dir, {
          title: "แร็ค R04",
          code: zone.code,
          value: zone.qrValue,
        }),
      ready: (page) =>
        page.getByRole("link", { name: "แนะนำพื้นที่" }).waitFor(),
      async run(d, page) {
        await d.step("เปิดพาเลท แล้วกด “แนะนำพื้นที่”");
        await d.tap(page.getByRole("link", { name: "แนะนำพื้นที่" }));
        await d.step("พิมพ์ชื่อแร็ค แล้วเลือกช่องที่ว่าง");
        await choosePlace(d, page, "ค้นหาจุดจัดเก็บ", "R04", RACK);
        await d.step("ยกพาเลทไปวาง แล้วสแกน QR ที่จุดจัดเก็บ");
        await d.tap(button(page, th("JobScan.startCamera")));
        const confirm = button(page, "ยืนยันว่าจัดเก็บแล้ว");
        await page
          .getByText(label("copy.destination-verified"))
          .first()
          .waitFor();
        await d.step("กด “ยืนยันว่าจัดเก็บแล้ว”");
        await d.tap(confirm);
        await heading(page, "จัดเก็บสำเร็จ").waitFor();
        await d.done("จัดเก็บสำเร็จ ค้นหาพาเลทนี้ได้ทันที");
      },
    },
    move: {
      title: "ย้ายพาเลท",
      prepare: async (session) => {
        const pallet = await makePallet(session, { sku: SKU, zone: RACK });
        return { pallet, start: palletPath(pallet.id) };
      },
      ready: (page) =>
        page.getByRole("link", { name: label("copy.move-pallet") }).waitFor(),
      async run(d, page) {
        await d.step(`เปิดพาเลท แล้วกด “${label("copy.move-pallet")}”`);
        await d.tap(
          page.getByRole("link", { name: label("copy.move-pallet") }),
        );
        await d.step("พิมพ์ชื่อปลายทาง แล้วแตะเลือก");
        await choosePlace(
          d,
          page,
          "ค้นหาปลายทางย้าย",
          "พักรอส่ง",
          /^จุดพักรอส่ง/u,
        );
        await d.step("รับพาเลทแล้ว ให้ติ๊ก และกด “เริ่มย้าย”");
        await d.tap(page.getByRole("checkbox", { name: /จากต้นทางแล้ว/u }));
        await d.tap(button(page, label("copy.start-move")));
        await d.step("วางเสร็จ ให้ติ๊ก และกด “ยืนยันย้ายเสร็จ”");
        await d.tap(
          page.getByRole("checkbox", { name: /ตามตำแหน่งและทิศทางนี้แล้ว/u }),
        );
        await d.tap(button(page, label("copy.confirm-move-complete")));
        // The app stays on this page, now with the new place as the source.
        await page
          .getByRole("region", { name: label("copy.current-stored-position") })
          .getByText("จุดพักรอส่ง")
          .waitFor();
        await d.step("กดย้อนกลับ เพื่อดูตำแหน่งใหม่");
        await d.tap(button(page, "ย้อนกลับ"));
        await heading(page, "จัดเก็บสำเร็จ").waitFor();
        await d.wait(700);
        await d.done("ย้ายเสร็จแล้ว ตำแหน่งใหม่อัปเดตให้ทุกคนเห็น");
      },
    },
    ship: {
      title: "ส่งออกพาเลท",
      prepare: async (session) => {
        const pallet = await makePallet(session, { sku: SKU, zone: RACK });
        return { pallet, start: palletPath(pallet.id) };
      },
      ready: (page) => button(page, label("palletShip.action")).waitFor(),
      async run(d, page) {
        await d.step(`เปิดพาเลท แล้วกด “${label("palletShip.action")}”`);
        await d.tap(button(page, label("palletShip.action")));
        await d.step("ตรวจรหัสและจำนวน ยกเลิกภายหลังไม่ได้");
        await d.wait(900);
        await d.step(`กด “${label("palletShip.confirm")}”`);
        await d.tap(
          page
            .getByRole("dialog")
            .getByRole("button", { name: label("palletShip.confirm") }),
        );
        await page
          .getByText(label("palletShip.shippedTitle"))
          .first()
          .waitFor();
        await d.done("ส่งออกแล้ว สต็อกและพื้นที่จัดเก็บอัปเดตให้เอง");
      },
    },
  },
};
