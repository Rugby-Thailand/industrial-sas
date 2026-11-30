# แผนจัด Sidebar ของโยงกิจตามลำดับงาน

ตรวจจาก `origin/main` ที่ `e642183c0` วันที่ 1 ธันวาคม 2569

## ลำดับที่เสนอ

```text
หน้าแรก
เมนูด่วน
  ทางลัดที่ปักไว้ตามงานของผู้ใช้ สูงสุด 3 รายการใน Sidebar
ลูกค้า
จัดซื้อ
  คำขอของฉัน (PR)
  รอฉันอนุมัติ
  ใบสั่งซื้อ (PO)
  รับของ
  สรุปจัดซื้อ
  รายการที่ต้องตรวจสอบ
คลังสินค้า
  สินค้าสำเร็จรูป
  สแกนใบ Job
  รายการที่สแกนแล้ว
  อาคารและจุดจัดเก็บ
บุคลากร
ผู้ดูแลองค์กร
```

- **ลูกค้า** เปิดรายชื่อลูกค้าโดยตรงก่อนกลุ่มจัดซื้อ ข้อมูลลูกค้าใช้ข้ามงานและมีสิทธิ์ระดับองค์กรของตัวเอง เมื่อโยงกิจมีใบเสนอราคาและใบสั่งขาย ให้ใช้กลุ่ม **ขาย** แล้ววางลูกค้าเป็นรายการแรกของกลุ่มนั้น [การใช้ข้อมูลลูกค้าในงานขายของ SAP](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/using-master-data-in-sales_a0aa80d2-c28a-4159-95fb-e7669b21f282) · [ทะเบียนเมนูของโยงกิจ](../../src/lib/navigation.ts)
- **จัดซื้อ** ใช้ชื่อไทยคู่ตัวย่อ PR/PO ให้ผู้ขอและผู้ซื้อหาเอกสารชนิดเดียวกันเจอ คงการตั้งค่าจัดซื้อไว้ที่หน้าจัดซื้อ และให้ผู้ที่มีสิทธิ์ตั้งค่าอย่างเดียวเข้าถึงได้ผ่านกลุ่มเดียวกัน [หน้าจัดซื้อปัจจุบัน](../../src/features/purchasing/PurchasingHub.tsx)
- **เมนูด่วน** ดึงรายการปักหมุดที่เข้าถึงได้จากหน้าแรกตามลำดับที่ผู้ใช้บันทึก แสดงสูงสุด 3 รายการใน Sidebar และซ่อนหัวกลุ่มเมื่อไม่มีทางลัด หน้าแรกแสดงรายการปักหมุดทั้งหมดตามเดิม ตัวเลข 3 เป็นข้อเสนอเพื่อให้เห็นเมนูหลักในแถบมือถือ ควรลองกับคนใช้งานจริง [Business Central Bookmarks](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-bookmarks) · [USWDS Side Navigation](https://designsystem.digital.gov/components/side-navigation/) · [รายการเมนูด่วนของโยงกิจ](../../convex/model/home/quickMenu.ts)

## Flow จัดซื้อและตำแหน่งแต่ละเมนู

**ขอซื้อ (PR) → อนุมัติ → ออกใบสั่งซื้อ (PO) ให้ผู้ขาย → รับของอ้างอิง PO → ตรวจเอกสารเพื่อไปตั้งหนี้และจ่ายชำระ** เป็นลำดับอ้างอิงสำหรับการซื้อวัสดุที่เริ่มจาก PR โดย PR ใช้ขออนุมัติภายใน ส่วน PO ใช้สั่งซื้อกับผู้ขาย ขั้นขอราคาหรือเปรียบเทียบผู้ขายแทรกก่อนออก PO เมื่อจำเป็นตามนโยบาย ที่โยงกิจ ผู้ซื้อสร้างร่าง PO จากรายการคำขอที่อนุมัติแล้วผ่านคิวใบสั่งซื้อ [Microsoft Purchase Requisition Workflow](https://learn.microsoft.com/en-us/dynamics365/supply-chain/procurement/purchase-requisitions-workflow) · [SAP เอกสารที่ต่อจาก PR](https://help.sap.com/docs/SAP_S4HANA_CLOUD/0e602d466b99490187fcbb30d1dc897c/e6c7965974de48d589ae436b5f44a80f-324.html?locale=en-US) · [Microsoft Source to Pay](https://learn.microsoft.com/en-us/dynamics365/guidance/business-processes/source-to-pay-introduction) · [คิวใบสั่งซื้อของโยงกิจ](../../src/features/purchasing/OrdersQueue.tsx)

| ลำดับ | ชื่อเมนูที่เสนอ      | ปลายทางที่มีอยู่              | ใครใช้                                                                          |
| ----- | -------------------- | ----------------------------- | ------------------------------------------------------------------------------- |
| 1     | คำขอของฉัน (PR)      | `/purchasing` มุมมอง `mine`   | ผู้ขอสร้างและติดตามคำขอของตัวเอง                                                |
| 2     | รอฉันอนุมัติ         | `/purchasing?view=approvals`  | ผู้อนุมัติดูคำขอที่ส่งถึงตัวเอง                                                 |
| 3     | ใบสั่งซื้อ (PO)      | `/purchasing?view=orders`     | จัดซื้อดูรายการที่พร้อมสั่ง สร้างร่างจากรายการที่อนุมัติ และติดตาม PO ตามสิทธิ์ |
| 4     | รับของ               | `/purchasing?view=receiving`  | ผู้รับของเปิด PO ที่ออกแล้วและบันทึกการรับตามปลายทางที่มีสิทธิ์                 |
| 5     | สรุปจัดซื้อ          | `/purchasing?view=finance`    | การเงินอ่าน PO ที่ออกแล้วและหลักฐานการรับ                                       |
| 6     | รายการที่ต้องตรวจสอบ | `/purchasing?view=exceptions` | จัดซื้อหรือผู้ออก PO ดูปัญหาการรับหรือการส่งตามสิทธิ์                           |

**สรุปจัดซื้อ** เป็นชื่อที่เสนอแทนแท็บ «การเงิน» เพื่อให้ตรงกับหน้ารวม PO และหลักฐานการรับแบบอ่านอย่างเดียว หากเพิ่มงานตั้งหนี้และจ่ายชำระ ให้พิจารณาการตรวจเทียบสามทางระหว่าง PO ใบรับสินค้า และใบแจ้งหนี้ผู้ขายตามนโยบายบัญชี **รายการที่ต้องตรวจสอบ** เป็นคิวจัดการปัญหาการส่งหรือการรับที่เกิดระหว่างงาน จึงอยู่หลังคิวงานหลักใน Sidebar [มุมมองการเงินของโยงกิจ](../../convex/procurement/finance.ts) · [คิวรับของและรายการพัก](../../src/features/purchasing/ReceivingQueues.tsx) · [Microsoft Accounts Payable Invoice Matching](https://learn.microsoft.com/en-us/dynamics365/finance/accounts-payable/accounts-payable-invoice-matching) · [Odoo Bill Control Policies](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/manage_deals/control_bills.html)

## ทางลัดที่เหมาะกับแต่ละหน้าที่

| ผู้ใช้                | ตัวอย่างทางลัด                         |
| --------------------- | -------------------------------------- |
| ผู้ขอซื้อ             | สร้างคำขอจัดซื้อ · คำขอของฉัน          |
| ผู้อนุมัติ            | รอฉันอนุมัติ                           |
| ฝ่ายจัดซื้อ           | ใบสั่งซื้อ (PO) · รายการที่ต้องตรวจสอบ |
| พนักงานคลัง           | รับของ · สแกนใบ Job · สินค้าสำเร็จรูป  |
| ทีมที่ติดต่อกับลูกค้า | ลูกค้า                                 |

ตัวอย่างใช้สำหรับออกแบบตัวเลือกในเมนูด่วน เมื่อเปิดให้ปักหมุดงานจัดซื้อแล้ว ให้รักษาลำดับที่แต่ละคนจัดไว้และกรองสิทธิ์จริงของแต่ละปลายทาง สำหรับบทบาทที่เข้าถึงแต่จัดซื้อ ให้เข้าถึงหน้าแรกและจัดการทางลัดได้ในจังหวะที่เพิ่มสิทธิ์จัดซื้อเข้าระบบเมนูด่วน [SAP Fiori Spaces and Pages](https://help.sap.com/docs/btp/sap-fiori-launchpad-for-sap-btp/spaces-and-pages) · [รายการและสิทธิ์เมนูด่วนของโยงกิจ](../../convex/model/home/quickMenu.ts) · [สิทธิ์จัดซื้อ](../../convex/model/authorization/navigationPermissions.ts)

## ลำดับลงมือและเกณฑ์ตรวจ

1. ย้ายลูกค้าออกจากคลังสินค้าใน Sidebar และย้ายกลุ่มจัดซื้อขึ้นเหนือคลังสินค้า คง URL ลูกค้าเดิม จากนั้นเปิดเมนูย่อยจัดซื้อโดยใช้มุมมองที่มีอยู่ ตรวจบัญชีผู้ขอ ผู้อนุมัติ ผู้ซื้อ ผู้รับของ การเงิน และผู้ตั้งค่า เพื่อยืนยันว่าแต่ละคนเห็นและเปิดเฉพาะคิวที่เข้าถึงได้ และกลุ่มที่ไม่มีปลายทางหายไป [ลำดับเมนูและการกรองสิทธิ์ในปัจจุบัน](../../src/components/shell/useVisibleNavigation.ts) · [ตัวสร้าง URL ของคิวจัดซื้อ](../../src/lib/navigation.ts)
2. ใช้ query `view` ในการระบุคิวจัดซื้อที่เปิดอยู่ เพราะ Sidebar ปัจจุบันใช้ pathname ในการเลือกเมนูที่ active เมื่อเปิดรายละเอียด PO ให้สะท้อนคิวต้นทางที่รู้ได้จาก workflow และใช้กลุ่มจัดซื้อเป็นตำแหน่งเมื่อเข้า PO จากลิงก์ตรงที่ไม่มีบริบท ตรวจการเปิดจากมือถือ การรีเฟรช และ Back กลับต้นทางจริงพร้อมภาษา query และ hash โดยเฉพาะตอนมี draft หรือกำลังบันทึก อัปเดต inventory และรันทดสอบ Navigation ตามสัญญาของ repo เมื่อเริ่มแก้ runtime [SidebarNavigation](../../src/components/shell/SidebarNavigation.tsx) · [Back navigation contract](../contracts/back-navigation.md) · [Reviewed inventory](../contracts/back-navigation.json)
3. เชื่อมรายการปักหมุดจากหน้าแรกมาแสดงใกล้ด้านบนของ Sidebar ตรวจว่าสิทธิ์และลำดับที่บันทึกไว้สะท้อนตรงกัน จากนั้นเพิ่มปลายทางจัดซื้อเข้า catalog ตามสิทธิ์จริง ปัจจุบัน catalog มีลูกค้าอยู่แล้วและยังไม่มี PR/PO รวมถึงสิทธิ์จัดซื้อแบบอย่างเดียวที่พาเข้าหน้าแรก [Quick menu catalog](../../convex/model/home/quickMenu.ts)

## เมื่อเพิ่มโมดูลในอนาคต

- **ขาย** วางลูกค้า → ใบเสนอราคา → ใบสั่งขาย (SO) → จัดส่ง เป็นทางหลักของงานขายสินค้า และให้เริ่มจาก SO ได้เมื่อมีคำสั่งซื้อแล้วและไม่ต้องเสนอราคา เก็บเลข PO ที่ลูกค้าส่งมาเป็นเลขอ้างอิงบน SO [Microsoft จัดการใบเสนอราคา ใบสั่งขาย และใบแจ้งหนี้](https://learn.microsoft.com/en-us/dynamics365/sales/sales-transactions) · [Microsoft สร้างใบสั่งขาย](https://learn.microsoft.com/en-us/dynamics365/sales/create-edit-order-sales) · [SAP Customer PO Reference](https://help.sap.com/docs/SAP_S4HANA_CLOUD/03c04db2a7434731b7fe21dca77440da/7f17ab8a25c7406fbe795069bf165392.html)
- **ผลิต** วางแผนผลิตและใบสั่งผลิตเป็นอีกกลุ่มเมื่อฟีเจอร์พร้อม งานผลิตตามสั่งเริ่มจากความต้องการใน SO ได้ ส่วนงานผลิตเข้าสต็อกอาจเสร็จก่อนมี SO จึงให้เอกสารลิงก์ข้ามฝ่ายตามต้นทางจริง [Microsoft Order to Cash](https://learn.microsoft.com/en-us/dynamics365/guidance/business-processes/order-to-cash-overview) · [Microsoft Supply Planning](https://learn.microsoft.com/en-us/dynamics365/business-central/production-planning)
