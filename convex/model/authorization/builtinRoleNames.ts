/**
 * What people call the built-in roles, by role key. `roles.name` is stored in
 * English from before and is not changed: screens show these words instead
 * (`Access.builtinRoles` in `messages/`, a test keeps the two the same), and
 * no custom role may take one of them.
 */
export const BUILTIN_ROLE_NAMES = {
  ORG_ADMIN: { en: "Organization administrator", th: "ผู้ดูแลองค์กร" },
  WAREHOUSE_MANAGER: { en: "Warehouse manager", th: "ผู้จัดการคลังสินค้า" },
  SUPERVISOR: { en: "Warehouse viewer", th: "ผู้ดูข้อมูลคลังสินค้า" },
  HR_EMPLOYEE: { en: "Staff", th: "พนักงาน" },
  HR_SUPERVISOR: { en: "Team lead", th: "หัวหน้างาน" },
  HR_OFFICER: { en: "HR officer", th: "เจ้าหน้าที่บุคคล" },
  HR_ADMIN: { en: "HR manager", th: "ผู้จัดการบุคคล" },
  PAYROLL_OFFICER: { en: "Payroll officer", th: "เจ้าหน้าที่เงินเดือน" },
  PAYROLL_APPROVER: { en: "Pay approver", th: "ผู้อนุมัติเงินเดือน" },
  SALES_CONTACT: { en: "Customer contact", th: "ผู้ติดต่อลูกค้า" },
  SALES_COST: { en: "Cost maker", th: "ผู้คิดต้นทุน" },
  SALES_PRICE: { en: "Price setter", th: "ผู้ตั้งราคา" },
  SALES_APPROVER: { en: "Price approver", th: "ผู้อนุมัติราคา" },
  SALES_PLANNER: { en: "Planner", th: "ผู้วางแผน" },
  PROCUREMENT_REQUESTER: { en: "Purchasing requester", th: "ผู้ขอซื้อ" },
  PROCUREMENT_APPROVER: { en: "Purchasing approver", th: "ผู้อนุมัติจัดซื้อ" },
  PROCUREMENT_BUYER: { en: "Purchasing buyer", th: "เจ้าหน้าที่จัดซื้อ" },
  PROCUREMENT_RECEIVER: { en: "Purchasing receiver", th: "ผู้รับของจัดซื้อ" },
  PROCUREMENT_FINANCE: { en: "Purchasing finance", th: "การเงินจัดซื้อ" },
} as const satisfies Readonly<
  Record<string, { readonly en: string; readonly th: string }>
>;

/** Compared without case, extra spaces or the width of the letters. */
const comparable = (name: string) =>
  name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en");

const TAKEN: ReadonlySet<string> = new Set(
  Object.values(BUILTIN_ROLE_NAMES).flatMap(({ en, th }) => [
    comparable(en),
    comparable(th),
  ]),
);

export const isBuiltinRoleName = (name: string) => TAKEN.has(comparable(name));
