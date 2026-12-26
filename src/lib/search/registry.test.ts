import { describe, expect, it } from "vitest";

import { HR_ADMIN_PERMISSION_CODES } from "../../../convex/lib/permissions";
import { HR_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  availableQuickMenuKeys,
  QUICK_MENU_CATALOG,
  QUICK_MENU_PERMISSION_CODES,
} from "../../../convex/model/home/quickMenu";
import { PAGE_KEYS } from "../../../convex/model/search/intent";
import {
  DESKTOP_NAVIGATION,
  FOCUS_TARGET_IDS,
  STATIC_DESTINATIONS,
  canOpenTarget,
  destinationHref,
  destinationTrail,
  movedEmployeeLink,
  readEmployeesUrl,
  readPeriodUrl,
  readReviewUrl,
  staticDestination,
  visibleDesktopNavigation,
} from "../navigation";
import { readSettingsSection } from "../hrSettingsSections";
import { matchDestinations } from "./matchDestinations";
import { recordQuery } from "./recordQuery";
import { messagesFor } from "@/i18n/messages";

const params = (query: string) => new URLSearchParams(query);
const label = (destination: { labelKey: string }) => destination.labelKey;

describe("destination registry", () => {
  it("is the single source of the sidebar menu", () => {
    const menu = DESKTOP_NAVIGATION.flatMap((section) =>
      section.items.map((item) => item.href),
    );
    expect(menu).toEqual(
      STATIC_DESTINATIONS.filter((entry) => entry.menu).map(
        (entry) => entry.href,
      ),
    );
    expect(
      visibleDesktopNavigation([HR_PERMISSION.selfAccess])
        .flatMap((section) => section.items)
        .map((item) => item.labelKey),
    ).toEqual([
      "hrToday",
      "hrRequests",
      "hrPayslips",
      "hrProfile",
      "hrAnnouncements",
    ]);
  });

  it("keeps Home, the sidebar and final search dispatch on the same grants", () => {
    const tiles: ReadonlySet<string> = new Set(
      QUICK_MENU_CATALOG.map((entry) => entry.key),
    );
    const menus = STATIC_DESTINATIONS.filter((entry) => tiles.has(entry.key));
    for (const granted of [
      [],
      ...QUICK_MENU_PERMISSION_CODES.map((code) => [code]),
      [...QUICK_MENU_PERMISSION_CODES],
    ]) {
      const home = [...availableQuickMenuKeys(granted)].sort();
      const visible = visibleDesktopNavigation(granted).flatMap((section) =>
        section.items.map((item) => item.key),
      );
      expect(visible.filter((key) => tiles.has(key)).sort()).toEqual(
        home.filter((key) =>
          STATIC_DESTINATIONS.some((entry) => entry.key === key && entry.menu),
        ),
      );
      expect(
        menus
          .filter((entry) => canOpenTarget({ key: entry.key }, granted))
          .map((entry) => entry.key)
          .sort(),
      ).toEqual(home);
      for (const entry of STATIC_DESTINATIONS.filter(({ menu }) => menu))
        expect(visible.includes(entry.key)).toBe(
          canOpenTarget({ key: entry.key }, granted),
        );
    }
  });

  it("covers every page key the AI may name, with unique keys and locale-free paths", () => {
    const keys = STATIC_DESTINATIONS.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of PAGE_KEYS) expect(keys).toContain(key);
    for (const entry of STATIC_DESTINATIONS) {
      expect(entry.href).toMatch(/^\/(?!th\/|en\/)[a-z]/);
      expect(entry.aliases.length).toBeGreaterThan(0);
      expect(entry.permissionCodes.length).toBeGreaterThan(0);
    }
  });

  it("builds breadcrumbs from module to destination", () => {
    expect(destinationTrail("hr.settings.holidays")).toEqual([
      "sectionHr",
      "hrSettings",
      "settingsHolidays",
    ]);
    expect(staticDestination("hr.review").href).toBe("/hr/review");
  });

  it("builds typed record URLs only from valid parameters", () => {
    expect(
      destinationHref({
        key: "hr.selfDay",
        date: "2026-10-08",
        focus: "correction",
      }),
    ).toBe("/hr/time/2026-10-08?focus=correction");
    expect(
      destinationHref({
        key: "hr.reviewDay",
        employeeId: "k17abc",
        date: "2026-10-08",
        focus: "decision",
      }),
    ).toBe("/hr/review?employee=k17abc&date=2026-10-08&focus=decision");
    expect(
      destinationHref({
        key: "hr.employeeEdit",
        employeeId: "k1",
        focus: "schedule",
      }),
    ).toBe("/hr/employees/k1?tab=shift");
    expect(
      destinationHref({
        key: "hr.period",
        periodId: "p1",
        version: 4,
        focus: "export",
      }),
    ).toBe("/hr/periods/p1?version=4&focus=export");
    for (const target of [
      { key: "hr.selfDay", date: "2026-02-30" },
      {
        key: "hr.reviewDay",
        employeeId: "javascript:alert(1)",
        date: "2026-10-08",
      },
      { key: "hr.reviewDay", employeeId: "../../etc", date: "2026-10-08" },
      { key: "hr.employeeEdit", employeeId: "" },
      { key: "hr.period", periodId: "p1", version: 0 },
      { key: "hr.period", periodId: "p1", version: 1.5 },
    ] as const)
      expect(destinationHref(target)).toBeNull();
  });

  it("reads deep-link state and reports malformed links", () => {
    expect(
      readReviewUrl(
        params("employee=k1&date=2026-10-08&focus=decision&tab=certified"),
      ),
    ).toEqual({
      selection: { employeeId: "k1", date: "2026-10-08" },
      tab: "CERTIFIED",
      focus: "decision",
      invalid: false,
    });
    expect(readReviewUrl(params("employee=k1&date=nope"))).toMatchObject({
      invalid: true,
    });
    expect(readReviewUrl(params("focus=decision"))).toEqual({ invalid: false });
    expect(readEmployeesUrl(params("mode=new"))).toEqual({ mode: "NEW" });
    // Links from before a person had a page of their own still find it.
    expect(
      movedEmployeeLink(params("employee=k1&mode=edit&focus=schedule")),
    ).toBe("/hr/employees/k1?tab=shift");
    expect(
      movedEmployeeLink(params("q=som&employee=k1&mode=edit&focus=details")),
    ).toBe("/hr/employees/k1");
    for (const list of ["", "q=som", "mode=new", "mode=edit", "employee=k1"])
      expect(movedEmployeeLink(params(list))).toBeNull();
    // One that names nobody stays on the list, which says so.
    expect(movedEmployeeLink(params("employee=<x>&mode=edit"))).toBeNull();
    expect(readEmployeesUrl(params("employee=<x>&mode=edit"))).toEqual({
      mode: "LIST",
      invalid: true,
    });
    expect(readPeriodUrl(params("version=3&focus=export"))).toEqual({
      version: 3,
      focus: "export",
      invalidVersion: false,
    });
    expect(readPeriodUrl(params("version=abc")).invalidVersion).toBe(true);
    expect(readPeriodUrl(params("version=0")).invalidVersion).toBe(true);
    expect(readSettingsSection(params("section=holidays"))).toBe("holidays");
    expect(readSettingsSection(params("section=__proto__"))).toBeNull();
  });

  it("keeps focus target IDs unique", () => {
    const ids = Object.values(FOCUS_TARGET_IDS);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("menu matching", () => {
  const all = [
    ...HR_ADMIN_PERMISSION_CODES,
    "masterData.warehouse.read",
    "masterData.storageLayout.read",
    "masterData.storageLayout.manage",
  ];
  const keys = (query: string, granted: readonly string[] = all) =>
    matchDestinations(query, granted, label).map(
      (match) => match.destination.key,
    );

  it("#353: offers New product to Finished Goods operations and not to layout staff", () => {
    const read = ["masterData.warehouse.read", "masterData.storageLayout.read"];
    const floorStaff = [...read, "finishedGoods.operations.manage"];
    const layoutEditor = [...read, "masterData.storageLayout.manage"];
    expect(keys("new product", floorStaff)).toContain("planner.newProduct");
    expect(keys("เพิ่มสินค้า", layoutEditor)).not.toContain(
      "planner.newProduct",
    );
    // Both see the same Finished Goods and scanning pages.
    for (const granted of [floorStaff, layoutEditor]) {
      expect(keys("สแกนใบงาน", granted)[0]).toBe("planner.jobScan");
      expect(keys("finished goods", granted)).toContain(
        "planner.finishedGoods",
      );
    }
  });

  it("matches Thai and English aliases, sections and tasks", () => {
    expect(keys("วันหยุด")[0]).toBe("hr.settings.holidays");
    expect(keys("holiday")[0]).toBe("hr.settings.holidays");
    expect(keys("ลืมลงเวลาเมื่อวาน")).toContain("hr.task.correction");
    expect(keys("CSV")).toContain("hr.task.exportPeriod");
    expect(keys("เข้างาน")).toContain("hr.task.clock");
    expect(keys("สแกนใบงาน")[0]).toBe("planner.jobScan");
  });

  it("finds the same EMP tasks in Thai and English while preserving permissions", () => {
    const taskKeys = (locale: string, granted: readonly string[] = all) => {
      const labels = messagesFor(locale).Navigation;
      return matchDestinations("EMP", granted, ({ labelKey }) => {
        const text: unknown = Reflect.get(labels, labelKey);
        return typeof text === "string" ? text : labelKey;
      })
        .filter(({ destination }) => destination.kind === "TASK")
        .map(({ destination }) => destination.key)
        .sort();
    };
    expect(taskKeys("th")).toEqual(taskKeys("en"));
    for (const locale of ["th", "en"]) {
      expect(taskKeys(locale)).toContain("hr.task.reviewDay");
      expect(taskKeys(locale, [HR_PERMISSION.selfAccess])).not.toContain(
        "hr.task.reviewDay",
      );
    }
  });

  it("identifies the alias behind a match without changing its rank", () => {
    const [match] = matchDestinations("holiday", all, () => "Unrelated title");
    expect(match?.matchedAlias).toBe("holiday");
    expect(match?.destination.key).toBe("hr.settings.holidays");
    expect(
      matchDestinations("holiday", all, () => "holiday")[0]?.matchedAlias,
    ).toBeUndefined();
  });

  it("hides destinations without permission", () => {
    expect(keys("วันหยุด", [HR_PERMISSION.selfAccess])).toEqual([
      "hr.holidays",
    ]);
    expect(keys("วันหยุด", [])).toEqual([]);
    expect(keys("สแกนใบงาน", [HR_PERMISSION.selfAccess])).toEqual([]);
    expect(keys("เพิ่มอาคาร", ["masterData.storageLayout.read"])).toEqual([]);
    expect(
      keys("เพิ่มอาคาร", [
        "masterData.warehouse.read",
        "masterData.storageLayout.read",
      ]),
    ).toEqual(["planner.storageMap"]);
  });

  it("offers New customer only to members who may read and manage customers", () => {
    expect(keys("เพิ่มลูกค้า", ["masterData.customer.manage"])).not.toContain(
      "planner.newCustomer",
    );
    expect(
      keys("เพิ่มลูกค้า", [
        "masterData.warehouse.read",
        "masterData.customer.manage",
      ]),
    ).not.toContain("planner.newCustomer");
    expect(keys("เพิ่มลูกค้า", ["masterData.customer.read"])).not.toContain(
      "planner.newCustomer",
    );
    expect(
      keys("เพิ่มลูกค้า", [
        "masterData.customer.read",
        "masterData.customer.manage",
      ]),
    ).toContain("planner.newCustomer");
  });

  it("tolerates one Latin typo but never fuzzes Thai", () => {
    expect(keys("holidyas")).toEqual([]);
    expect(keys("holidys")).toContain("hr.settings.holidays");
    expect(keys("วันหยุต")).toEqual([]);
  });

  it("returns nothing for an empty query", () => {
    expect(keys("   ")).toEqual([]);
  });
});

describe("record query text", () => {
  const NONE = { kind: "NONE" } as const;

  it("strips task words and the date, keeping the name", () => {
    expect(recordQuery("ตรวจคำขอ สมชาย เมื่อวาน", "2026-10-09")).toEqual({
      text: "สมชาย",
      codes: [],
      day: { date: "2026-10-08", inferredYear: false },
      range: null,
      version: NONE,
    });
    expect(recordQuery("แก้ตารางงานสมชาย", null).text).toBe("สมชาย");
    expect(recordQuery("คุณสมชาย หน่อย", null).text).toBe("สมชาย");
    expect(
      recordQuery("ลืมลงเวลาของฉันเมื่อวาน", "2026-10-09").text,
    ).toBeNull();
  });

  it("keeps a plain name whole even when it contains a filler or task word", () => {
    // "คุณ" is a filler and "กะ" / "ตรวจ" task words: inside, at the end of,
    // or glued to a name they are part of it.
    expect(recordQuery("กิตติคุณ", null).text).toBe("กิตติคุณ");
    expect(recordQuery("คุณากร", null).text).toBe("คุณากร");
    expect(recordQuery("ตรวจคำขอ คุณากร", null).text).toBe("คุณากร");
    expect(recordQuery("แก้ตารางงานกิตติคุณ", null).text).toBe("กิตติคุณ");
    expect(recordQuery("สมศักดิ์ ชั้นดี", null).text).toBe("สมศักดิ์ ชั้นดี");
    // Thai vowels and tone marks are kept.
    expect(recordQuery("น้ำผึ้ง", null).text).toBe("น้ำผึ้ง");
  });

  it("looks codes up exactly and keeps Latin names whole", () => {
    expect(recordQuery("แก้ตารางงาน EMP-DEMO-003", null)).toMatchObject({
      text: null,
      codes: ["EMP-DEMO-003"],
    });
    expect(recordQuery("review Jonathan", null)).toMatchObject({
      text: "jonathan",
      codes: [],
    });
    expect(recordQuery("edit schedule Anan", null).text).toBe("anan");
    // Alphabetic, short numeric and one-character codes are codes too.
    expect(recordQuery("NIGHT", null).codes).toEqual(["NIGHT"]);
    expect(recordQuery("12", null).codes).toEqual(["12"]);
    expect(recordQuery("a", null)).toMatchObject({ text: null, codes: ["A"] });
    // English task and date words are not codes.
    expect(
      recordQuery("review EMP-1 attendance yesterday", "2026-10-09").codes,
    ).toEqual(["EMP-1"]);
    // A date is not a code: one employee, one day.
    expect(recordQuery("EMP-EVAL-001 2026-10-08", null)).toMatchObject({
      codes: ["EMP-EVAL-001"],
      day: { date: "2026-10-08" },
    });
  });

  it("names no record for pure page queries and reads an explicit version", () => {
    expect(recordQuery("ตั้งวันหยุด", null).text).toBeNull();
    expect(recordQuery("ส่งออกงวด 19–25 ก.ย. 2569", "2026-10-09")).toEqual({
      text: null,
      codes: [],
      day: null,
      range: { from: "2026-09-19", to: "2026-09-25", inferredYear: false },
      version: NONE,
    });
    expect(
      recordQuery("ส่งออกงวด 19–25 ก.ย. 2569 ฉบับ 1", "2026-10-09"),
    ).toMatchObject({ text: null, version: { kind: "ONE", version: 1 } });
    expect(
      recordQuery("export 2026-09-19 to 2026-09-25 v2", "2026-10-09"),
    ).toMatchObject({
      text: null,
      range: { from: "2026-09-19", to: "2026-09-25" },
      version: { kind: "ONE", version: 2 },
    });
    expect(recordQuery("ส่งออกงวด ฉบับ abc", null).version).toEqual({
      kind: "INVALID",
    });
  });
});
