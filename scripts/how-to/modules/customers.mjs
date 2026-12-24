import { th } from "../labels.mjs";
import { saveJob, value } from "./jobs.mjs";

const CUSTOMER = "บริษัท อรุณมินิมาร์ท จำกัด";
const PART = "กล่องบะหมี่ต้มยำ 30 ซอง";
const SKUS = ["BX3-NDL-T30"];
const profile = (key, values) => th(`CustomerProfile.${key}`, values);
const label = (key, values) => th(`Customers.${key}`, values);
const button = (page, name) =>
  page.getByRole("button", { name, exact: typeof name === "string" }).first();
const region = (page, name) => page.getByRole("region", { name });
const search = (page) => page.getByRole("searchbox", { name: label("search") });

async function customer({ convex }) {
  const { items } = value(
    await convex.query("customers/linking:searchCustomerOptions", {
      search: CUSTOMER,
    }),
  );
  const found = items.find((row) => row.name === CUSTOMER);
  if (!found) throw new Error(`No customer ${CUSTOMER}`);
  return found;
}

/** Links the products this customer buys, so their page shows real stock. */
async function linkProducts({ convex, warehouseId }, customerId) {
  for (const sku of SKUS) {
    const product = value(
      await convex.query("finishedGoods/catalogue:findSku", {
        warehouseId,
        sku,
      }),
    );
    if (product.customerId === customerId) continue;
    const saved = value(
      await convex.mutation("finishedGoods/workflow:saveProduct", {
        warehouseId,
        productId: product._id,
        expectedUpdatedAt: product.updatedAt,
        requestId: `how-to-link-${Date.now()}`,
        sku,
        name: product.name,
        unit: product.unit,
        storageCondition: product.storageCondition,
        customerLink: { action: "SET", customerId },
        draft: false,
      }),
    );
    if (saved?.written === false || saved?.ok === false)
      throw new Error(`${sku} not linked: ${JSON.stringify(saved)}`);
  }
}

const customerPage = async (session) => {
  const { customerId } = await customer(session);
  return { start: `/master-data/customers/${customerId}` };
};
const COMPLAINT = "กล่องมุมบุบ 12 ใบ ตอนรับของ";

/** Closes complaints an earlier recording left open. */
async function closeComplaints({ convex }, customerId) {
  const rows = value(
    await convex.query("customers/records:listCustomerComplaints", {
      customerId,
    }),
  );
  for (const row of rows)
    if (row.words === COMPLAINT && row.status !== "CLOSED") {
      const { receivedOn, words, complaintId, version } = row;
      const closed = value(
        await convex.mutation("customers/records:saveCustomerComplaint", {
          customerId,
          complaintId,
          expectedVersion: version,
          requestId: `how-to-close-${complaintId}`,
          receivedOn,
          words,
          containment: "เปลี่ยนกล่องใหม่ให้ลูกค้าแล้ว",
          rootCause: "วางซ้อนสูงเกินไป",
          correctiveAction: "จำกัดความสูงกองพาเลท",
          owner: "ฝ่ายคลังสินค้า",
          status: "CLOSED",
          closedOn: receivedOn,
          jobs: [],
          productIds: [],
        }),
      );
      if (closed?.ok === false || closed?.written === false)
        throw new Error(`Complaint left open: ${JSON.stringify(closed)}`);
    }
}
const pageReady = (page) => region(page, profile("activity.title")).waitFor();

async function openAddMenu(d, page, item) {
  await d.step(`กด “${profile("add.menu")}” แล้วเลือก “${item}”`);
  await d.tap(
    page
      .getByRole("main")
      .getByRole("button", { name: profile("add.menu"), exact: true }),
  );
  await d.tap(page.getByRole("menuitem", { name: item, exact: true }));
}

async function saveSheet(d, page) {
  const sheet = page.getByRole("dialog");
  await d.step(`กด “${profile("save")}”`);
  await d.tap(
    sheet.getByRole("button", { name: profile("save"), exact: true }),
  );
  await sheet.waitFor({ state: "hidden" });
}

export const customers = {
  title: "ลูกค้า",
  shape: "wide",
  tasks: {
    find: {
      title: "ดูงานและสต็อกของลูกค้า",
      start: "/master-data/customers",
      prepare: async (session) => {
        await linkProducts(session, (await customer(session)).customerId);
      },
      ready: (page) => search(page).waitFor(),
      async run(d, page) {
        await d.step("ค้นหาด้วยชื่อหรือรหัสลูกค้า");
        await d.enter(search(page), "อรุณ");
        await d.wait(800);
        await d.step("เปิดรายละเอียด แล้วกด “เปิดหน้าลูกค้า”");
        await d.tap(button(page, label("row.expand", { name: CUSTOMER })));
        await d.tap(page.getByRole("link", { name: label("row.openPage") }));
        await d.step("ดูงานที่ใกล้ส่งและของในสต็อก");
        await d.show(region(page, "ครบกำหนดส่ง"));
        await d.show(region(page, "ในสต็อก"));
        await d.step(`กด “${label("workspace.jobs")}” เพื่อดูทุกงาน`);
        await d.tap(
          page
            .getByRole("navigation", { name: label("workspace.sections") })
            .getByRole("button", {
              name: label("workspace.jobs"),
              exact: true,
            }),
        );
        await d.wait(1200);
        await d.done("เห็นทุกใบ Job ของลูกค้า พร้อมตำแหน่งที่เก็บ");
      },
    },
    note: {
      title: "จดบันทึกลูกค้า",
      prepare: customerPage,
      ready: pageReady,
      async run(d, page) {
        await openAddMenu(d, page, profile("add.note"));
        await d.step("พิมพ์สิ่งที่ทีมควรรู้");
        await d.enter(
          page.getByRole("dialog").getByRole("textbox"),
          "ลูกค้าขอรับของช่วงเช้า ก่อน 10 โมง",
        );
        await saveSheet(d, page);
        await d.show(region(page, profile("activity.title")), { ms: 700 });
        await d.done("บันทึกอยู่ใน “ความเคลื่อนไหวล่าสุด” ทุกคนเห็น");
      },
    },
    complaint: {
      title: "บันทึกข้อร้องเรียน",
      prepare: async (session) => {
        await closeComplaints(session, (await customer(session)).customerId);
        return customerPage(session);
      },
      ready: pageReady,
      async run(d, page) {
        const field = (name) =>
          page
            .getByRole("dialog")
            .getByLabel(profile(`complaints.fields.${name}`));
        await openAddMenu(d, page, profile("add.complaint"));
        await d.step("พิมพ์ตามที่ลูกค้าแจ้ง");
        await d.enter(field("words"), COMPLAINT);
        await d.step("ใส่จำนวนที่มีปัญหา");
        await d.enter(field("quantity"), "12");
        await saveSheet(d, page);
        await d.show(region(page, label("workspace.attention")), { ms: 700 });
        await d.done("สาเหตุและวิธีแก้ กลับมาเติมทีหลังได้");
      },
    },
    link: {
      title: "เชื่อมชื่อจากใบ Job กับลูกค้า",
      prepare: async (session) => {
        // A new spelling each time: the app remembers the ones it has linked.
        const name = `อรุณมินิมาท สาขา ${(Math.floor(Date.now() / 1000) % 900) + 100}`;
        await saveJob(session, { zone: /R04/u, part: PART, customer: name });
        return { name, start: "/master-data/customers" };
      },
      ready: (page) =>
        page
          .getByRole("link", {
            name: new RegExp(label("reviewUnlinkedNames"), "u"),
          })
          .waitFor(),
      async run(d, page, { name }) {
        await d.step("กดแถบชื่อที่ยังไม่เชื่อมกับลูกค้า");
        await d.tap(
          page.getByRole("link", {
            name: new RegExp(label("reviewUnlinkedNames"), "u"),
          }),
        );
        const row = page.getByRole("article").filter({ hasText: name });
        await d.step(`กด “${label("reviewChooseCustomer")}”`);
        await d.tap(row.getByRole("button", { name: /^เลือกลูกค้า/u }));
        const picker = page.getByRole("dialog");
        await d.step("ค้นหา แล้วเลือกลูกค้าที่ถูกต้อง");
        await d.enter(picker.getByRole("searchbox"), "อรุณ");
        await d.wait(800);
        await d.tap(
          picker.getByRole("button", { name: new RegExp(CUSTOMER, "u") }),
        );
        await d.step(`ติ๊ก “${label("reviewRememberAlias")}”`);
        await d.tap(
          row.getByRole("checkbox", { name: label("reviewRememberAlias") }),
        );
        await d.step("กด “เชื่อม 1 ใบ”");
        await d.tap(
          row.getByRole("button", {
            name: label("reviewLinkAction", { count: 1 }),
          }),
        );
        await row.waitFor({ state: "hidden" });
        await d.done("ครั้งต่อไป ระบบจำชื่อนี้และเชื่อมให้เอง");
      },
    },
  },
};
