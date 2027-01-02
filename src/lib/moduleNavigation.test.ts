import { describe, expect, it } from "vitest";

import { CODE } from "../../convex/model/authorization/featureRegistry";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import { PROCUREMENT_ENTRY_PERMISSION_CODES } from "../../convex/model/authorization/navigationPermissions";
import { messagesFor } from "@/i18n/messages";
import {
  MODULE_LABEL_KEYS,
  moduleOf,
  modulePlaces,
  type AppModule,
} from "./moduleNavigation";
import {
  DESKTOP_NAVIGATION,
  hasNavigationPermission,
  HR_CODES,
  PURCHASING_NAVIGATION,
  PURCHASING_SETTINGS_ITEM,
  ROUTES,
  SHEETS_OFF,
  visibleDesktopNavigation,
  type NavigationItem,
} from "./navigation";
import { navigationIcon } from "./navigationIcons";

const PURCHASING_ITEMS: readonly NavigationItem[] = [
  ...PURCHASING_NAVIGATION.items,
  PURCHASING_SETTINGS_ITEM,
];

/** The entries somebody with these permissions sees in the menu. */
const permitted = (granted: readonly string[]): readonly NavigationItem[] => [
  ...visibleDesktopNavigation(granted).flatMap((section) => section.items),
  ...PURCHASING_ITEMS.filter((item) =>
    hasNavigationPermission(item.permissionCodes, granted, item.permissionMode),
  ),
];
const bar = (module: AppModule, granted: readonly string[]) =>
  modulePlaces(module, permitted(granted)).map((item) => item.key);
/** The bar over exactly these entries, for permissions that do not exist yet. */
const barOver = (keys: readonly string[]) =>
  modulePlaces(
    "hr",
    DESKTOP_NAVIGATION.flatMap((section) => section.items).filter((item) =>
      keys.includes(item.key),
    ),
  ).map((item) => item.key);

const OWN = [
  "hr.today",
  "hr.requests",
  "hr.payslips",
  "hr.profile",
  "hr.announcements",
];
const WAREHOUSE = "masterData.warehouse.read";
const STORAGE = "masterData.storageLayout.read";

describe("module of a page", () => {
  it.each([
    ["/hr", "hr"],
    ["/hr/leave/review/request-1", "hr"],
    ["/storage-map", "warehouse"],
    ["/finished-goods/pallets/pallet-1/move", "warehouse"],
    ["/master-data/storage-layouts/locations", "warehouse"],
    ["/setup", "warehouse"],
    ["/master-data/customers/customer-1/edit", "customers"],
    ["/purchasing/orders/order-1", "purchasing"],
    ["/access", "admin"],
    ["/ai-usage", "admin"],
    ["/staff-line", "admin"],
    ["/dashboard", null],
    ["/my-line", null],
    ["/hr-archive", null],
  ])("%s → %s", (pathname, expected) => {
    expect(moduleOf(pathname)).toBe(expected);
  });
});

describe("HR's bar follows the job", () => {
  it("gives staff their own pages", () => {
    expect(bar("hr", [HR_CODES.self])).toEqual([
      "hr.today",
      "hr.requests",
      "hr.payslips",
      "hr.announcements",
      "hr.profile",
    ]);
  });

  it("gives a team lead the team and approvals", () => {
    expect(bar("hr", [HR_CODES.self, HR_CODES.review])).toEqual([
      "hr.today",
      "hr.team",
      "hr.approvals",
      "hr.requests",
      "hr.profile",
    ]);
  });

  it("gives an HR officer people and shifts, with or without the rules", () => {
    const officer = [
      ...OWN,
      "hr.team",
      "hr.approvals",
      "hr.employees",
      "hr.shifts",
    ];
    const expected = [
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.shifts",
      "hr.announcements",
    ];
    expect(barOver(officer)).toEqual(expected);
    expect(barOver([...officer, "hr.settings"])).toEqual(expected);
  });

  it("gives an HR manager month end and settings", () => {
    expect(
      bar("hr", [
        HR_CODES.self,
        HR_CODES.review,
        HR_CODES.close,
        HR_CODES.peopleRead,
        HR_CODES.rules,
      ]),
    ).toEqual([
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.periods",
      "hr.settings",
    ]);
  });

  it("gives a payroll officer month end and payroll", () => {
    expect(
      barOver([...OWN, "hr.employees", "hr.periods", "hr.payroll"]),
    ).toEqual([
      "hr.today",
      "hr.employees",
      "hr.periods",
      "hr.payroll",
      "hr.profile",
    ]);
  });

  it("gives the owner payroll and access", () => {
    expect(
      bar("hr", [
        HR_CODES.self,
        HR_CODES.review,
        HR_CODES.peopleRead,
        HR_CODES.close,
        HR_CODES.payslips,
        CODE.accessAdministration.read,
      ]),
    ).toEqual([
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.payroll",
      "admin.access",
    ]);
  });

  it("fills a place somebody may not open with their next entry", () => {
    // An HR officer without the team's approvals.
    expect(barOver([...OWN, "hr.employees", "hr.shifts"])).toEqual([
      "hr.today",
      "hr.employees",
      "hr.shifts",
      "hr.announcements",
      "hr.requests",
    ]);
  });

  /** What a member with only this built-in role sees. */
  const roleBar = (key: string) =>
    bar("hr", DEFAULT_ROLES.find((role) => role.key === key)!.permissionCodes);

  it.each([
    [
      "HR_EMPLOYEE",
      "hr.today hr.requests hr.payslips hr.announcements hr.profile",
    ],
    ["HR_SUPERVISOR", "hr.today hr.team hr.approvals hr.requests hr.profile"],
    [
      "HR_OFFICER",
      "hr.today hr.approvals hr.employees hr.shifts hr.announcements",
    ],
    ["HR_ADMIN", "hr.today hr.approvals hr.employees hr.periods hr.settings"],
    [
      "PAYROLL_OFFICER",
      "hr.today hr.employees hr.periods hr.payroll hr.profile",
    ],
    [
      "PAYROLL_APPROVER",
      "hr.today hr.employees hr.payroll hr.profile hr.requests",
    ],
    ["ORG_ADMIN", "hr.today hr.approvals hr.employees hr.payroll admin.access"],
  ])("gives the built-in role %s its places", (key, places) => {
    expect(roleBar(key)).toEqual(places.split(" "));
  });

  it.each([
    [
      "HR_OFFICER",
      "announcements approvals employees payslips profile requests settings shifts team today",
    ],
    [
      "PAYROLL_OFFICER",
      "announcements employees payroll payslips periods profile requests today",
    ],
    [
      "PAYROLL_APPROVER",
      "announcements employees payroll payslips profile requests today",
    ],
  ])("lists in the menu for %s only what it may open", (key, entries) => {
    const { permissionCodes } = DEFAULT_ROLES.find((role) => role.key === key)!;
    expect(
      permitted(permissionCodes)
        .map((item) => item.key)
        .sort(),
    ).toEqual(
      entries
        .split(" ")
        .map((entry) => `hr.${entry}`)
        .sort(),
    );
  });

  it("has nothing without the HR entry permission", () => {
    expect(bar("hr", [HR_CODES.review, HR_CODES.peopleRead])).toEqual([]);
  });
});

describe("the other modules' bars", () => {
  it("leads the warehouse with pallets and their jobs, each only with its permission", () => {
    const everything = [
      WAREHOUSE,
      STORAGE,
      CODE.scanRecords.read,
      CODE.inventoryDashboard.read,
    ];
    const first = [
      "planner.palletFloor",
      "planner.palletJobs",
      "planner.storageMap",
      "planner.finishedGoods",
    ];
    expect(bar("warehouse", everything)).toEqual([...first, "planner.jobScan"]);
    expect(bar("warehouse", [WAREHOUSE, STORAGE])).toEqual([
      ...first,
      "planner.jobScan",
    ]);
    // Where no sheets are scanned, the dashboard takes the place of Scan.
    expect(bar("warehouse", [...everything, SHEETS_OFF])).toEqual([
      ...first,
      "planner.inventoryDashboard",
    ]);
    // Without the dashboard, the next entry of the menu does.
    expect(bar("warehouse", [WAREHOUSE, STORAGE, SHEETS_OFF])).toEqual([
      ...first,
      "planner.storageLocations",
    ]);
    // Somebody with only one part of the warehouse gets what they may open.
    expect(
      bar("warehouse", [
        WAREHOUSE,
        CODE.scanRecords.read,
        CODE.inventoryDashboard.read,
      ]),
    ).toEqual(["planner.inventoryDashboard", "planner.jobScanRecords"]);
  });

  it("offers customer LINE only with its own permission", () => {
    const read = CODE.customers.read;
    expect(bar("customers", [read])).toEqual([
      "planner.customers",
      "planner.customerReview",
      "planner.customerProblems",
    ]);
    expect(bar("customers", [read, CODE.customerLine.read])).toEqual([
      "planner.customers",
      "planner.customerReview",
      "planner.customerLine",
      "planner.customerProblems",
    ]);
    expect(bar("customers", [CODE.customerLine.read])).toEqual([]);
  });

  it("offers Purchasing's queues in work order", () => {
    expect(bar("purchasing", PROCUREMENT_ENTRY_PERMISSION_CODES)).toEqual([
      "purchasing.mine",
      "purchasing.approvals",
      "purchasing.orders",
      "purchasing.receiving",
      "purchasing.finance",
    ]);
  });

  it("offers access first in administration", () => {
    expect(
      bar("admin", [
        CODE.accessAdministration.read,
        CODE.aiUsage.read,
        CODE.staffLine.read,
      ]),
    ).toEqual(["admin.access", "admin.aiUsage", "admin.staffLine"]);
  });

  it("shows no bar for a single place", () => {
    expect(bar("purchasing", ["procurement.request.own"])).toEqual([]);
    expect(bar("admin", [CODE.aiUsage.read])).toEqual([]);
  });
});

describe("every place the bar may show", () => {
  const items = [
    ...DESKTOP_NAVIGATION.flatMap((section) => section.items),
    ...PURCHASING_ITEMS,
  ];
  const text = (locale: string, key: string) =>
    key
      .split(".")
      .reduce<unknown>(
        (value, part) => Reflect.get(Object(value), part),
        messagesFor(locale).Navigation,
      );

  it.each(["th", "en"])("has a short name of its own in %s", (locale) => {
    for (const item of items) {
      const label = text(locale, `bar.${item.key}`);
      expect(label, item.key).toBeTypeOf("string");
      // What fits a fifth of 320 px; the LINE pages never share a bar with
      // more than two others.
      if (!item.key.endsWith("Line"))
        expect(String(label).length, item.key).toBeLessThanOrEqual(10);
      expect(text(locale, item.menuLabelKey ?? item.labelKey)).toBeTypeOf(
        "string",
      );
    }
    for (const key of Object.values(MODULE_LABEL_KEYS))
      expect(text(locale, key)).toBeTypeOf("string");
  });

  it("belongs to the module it is shown in and has its own icon there", () => {
    const icons = new Map<unknown, Set<unknown>>();
    for (const item of items) {
      const appModule = moduleOf(item.href.split("?", 1)[0]!);
      expect(appModule, item.key).not.toBeNull();
      const used = icons.get(appModule) ?? new Set();
      const icon = navigationIcon(item.key);
      expect(used.has(icon), item.key).toBe(false);
      icons.set(appModule, used.add(icon));
    }
    expect(moduleOf(ROUTES.hrToday)).toBe("hr");
  });
});
