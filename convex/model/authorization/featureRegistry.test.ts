import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { PERMISSIONS_BY_CODE } from "../../lib/permissions";
import { PERIOD_READ } from "../../hr/periodReading";
import { REVIEW_GATE } from "../../hr/reach";
import { DRAFT_EDITOR, REQUEST_CREATOR } from "../../procurement/shared";
import { FILE_EDITORS } from "../../sales/files";
import { PRICE_READERS } from "../../sales/settings";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../home/quickMenu";
import { AI_SEARCH_PERMISSION_CODES } from "../search/access";
import {
  CELL_BY_CODE,
  CODE,
  FEATURE_CELLS,
  FEATURE_REGISTRY,
  SENSITIVE_PERMISSION_CODES,
  validateRoleCellSelection,
} from "./featureRegistry";
import * as codes from "./navigationPermissions";

const ROOT = process.cwd();

describe("every permission has exactly one cell (E1.1)", () => {
  it("places each tenant code once; a change here is a reviewed diff", () => {
    const placed = FEATURE_CELLS.map(({ code }) => code);
    expect(new Set(placed).size).toBe(placed.length);
    expect(CODE).toMatchInlineSnapshot(`
      {
        "accessAdministration": {
          "read": "access.roles.read",
          "update": "access.roles.manage",
        },
        "aiUsage": {
          "read": "aiUsage.read",
          "update": "aiUsage.configure",
        },
        "buildingLayouts": {
          "update": "masterData.storageLayout.manage",
        },
        "buildings": {
          "activate": "masterData.storageLayout.activate",
          "create": "masterData.storageLayout.create",
          "delete": "masterData.storageLayout.archive",
          "read": "masterData.storageLayout.read",
          "update": "masterData.storageLayout.update",
        },
        "companyHolidays": {
          "create": "hr.holidays.create",
          "delete": "hr.holidays.delete",
          "read": "hr.holidays.read",
          "update": "hr.holidays.update",
        },
        "customerLine": {
          "manageConnection": "customerLine.connection.manage",
          "read": "customerLine.groups.read",
          "sendReply": "customerLine.reply.send",
          "update": "customerLine.groups.manage",
        },
        "customers": {
          "create": "masterData.customer.create",
          "delete": "masterData.customer.archive",
          "read": "masterData.customer.read",
          "update": "masterData.customer.manage",
        },
        "finishedGoodsOperations": {
          "update": "finishedGoods.operations.manage",
        },
        "hrAnnouncements": {
          "update": "hr.announcements.manage",
        },
        "hrBasicRoles": {
          "update": "access.basicRoles.assign",
        },
        "hrPayroll": {
          "approve": "hr.payroll.approve",
          "read": "hr.payroll.read",
          "recordPayment": "hr.payroll.pay",
          "update": "hr.payroll.manage",
        },
        "hrPayslipFiles": {
          "update": "hr.payslips.manage",
        },
        "hrPeople": {
          "read": "hr.people.read",
          "update": "hr.people.manage",
        },
        "hrPeriods": {
          "closePeriod": "hr.period.close",
          "exportPeriod": "hr.period.export",
        },
        "hrPrivate": {
          "read": "hr.private.read",
          "update": "hr.private.manage",
        },
        "hrRequests": {
          "update": "hr.requests.manage",
        },
        "hrRules": {
          "update": "hr.rules.manage",
        },
        "hrSchedule": {
          "update": "hr.schedule.manage",
        },
        "hrSelfService": {
          "read": "hr.self.access",
        },
        "hrTeamReview": {
          "reviewTeam": "hr.team.review",
        },
        "hrWarnings": {
          "update": "hr.warnings.manage",
        },
        "inventoryDashboard": {
          "read": "finishedGoods.dashboard.read",
          "update": "finishedGoods.dashboard.configure",
        },
        "purchaseApprovals": {
          "approve": "procurement.approval.decide",
        },
        "purchaseFinance": {
          "read": "procurement.finance.read",
        },
        "purchaseOrderRelease": {
          "releaseOrder": "procurement.order.release",
        },
        "purchaseReceiving": {
          "recordReceipt": "procurement.receipt.record",
        },
        "purchaseRequestsOwn": {
          "create": "procurement.request.create",
          "read": "procurement.request.own",
          "update": "procurement.request.update",
        },
        "purchaseSourcing": {
          "update": "procurement.sourcing.manage",
        },
        "purchasingPolicy": {
          "update": "procurement.policy.manage",
        },
        "purchasingReleaseRules": {
          "update": "procurement.release.manage",
        },
        "quotations": {
          "approvePrice": "sales.quotation.approve",
          "contactCustomer": "sales.quotation.contact",
          "planDeliveries": "sales.order.plan",
          "setPrice": "sales.quotation.price",
          "workOutCost": "sales.quotation.cost",
        },
        "scanRecords": {
          "create": "finishedGoods.scanRecords.create",
          "delete": "finishedGoods.scanRecords.delete",
          "read": "finishedGoods.scanRecords.read",
          "update": "finishedGoods.scanRecords.update",
        },
        "staffLine": {
          "read": "staffLine.read",
          "update": "staffLine.manage",
        },
        "stock": {
          "approveStock": "stock.approve",
          "changePlaces": "stock.places",
          "countStock": "stock.count",
          "handleGoods": "stock.goods.handle",
          "movePallets": "stock.pallets.move",
          "planWork": "stock.plan",
          "seeCosts": "stock.costs",
        },
        "warehouses": {
          "read": "masterData.warehouse.read",
        },
      }
    `);
  });

  it("lists only modules that exist", () => {
    for (const [key, row] of Object.entries(FEATURE_REGISTRY)) {
      const alsoGates: Record<string, readonly string[]> =
        "alsoGates" in row ? row.alsoGates : {};
      const modules: readonly string[] = "modules" in row ? row.modules : [];
      for (const path of [...modules, ...Object.values(alsoGates).flat()]) {
        expect([key, path, existsSync(join(ROOT, path))]).toEqual([
          key,
          path,
          true,
        ]);
      }
    }
  });

  it("checks no handler code outside the registry, and no cell gates an unlisted page", () => {
    const { pairs, unresolved, entryGateCodes } = scanHandlerGates();
    expect(unresolved).toEqual([]);
    expect(pairs.length).toBeGreaterThan(50);

    const missing = [...pairs.map(({ code }) => code), ...entryGateCodes]
      .filter((code) => !CELL_BY_CODE.has(code))
      .sort();
    expect(missing).toEqual([]);

    const unlisted = pairs
      .filter(({ modulePath, code }) => {
        const cell = CELL_BY_CODE.get(code);
        if (cell === undefined) return false;
        const row = FEATURE_REGISTRY[cell.featureKey];
        const modules: readonly string[] = "modules" in row ? row.modules : [];
        return !(
          modules.includes(modulePath) || cell.alsoGates.includes(modulePath)
        );
      })
      .map(({ modulePath, code }) => `${modulePath} → ${code}`)
      .sort();
    expect(unlisted).toEqual([]);
  });
});

describe("five bundled pages get their own codes (E1.2)", () => {
  /** Each `*WithOrg({ … })` registration of a module, by export name. */
  const registrations = (path: string) =>
    new Map(
      [
        ...readFileSync(join(ROOT, path), "utf8").matchAll(
          /export const (\w+) = (?:query|mutation|action)WithOrg\(\{([\s\S]*?)\n\}\);/g,
        ),
      ].map(([, name, body]) => [name!, body!]),
    );

  /** The `CODE.<feature>.<action>` cells each handler of a module checks. */
  const actionsOf = (path: string, feature: string) =>
    new Map(
      [...registrations(path)].map(([name, body]) => [
        name,
        [...body.matchAll(/\bpermissionCode\s*:\s*CODE\.(\w+)\.(\w+)/g)].map(
          ([, owner, action]) => (owner === feature ? action : owner),
        ),
      ]),
    );

  it("leaves 0 Scanned records handlers on a storage layout code", () => {
    const handlers = actionsOf(
      "convex/finishedGoods/jobScans.ts",
      "scanRecords",
    );
    expect(handlers.size).toBe(10);
    for (const [name, actions] of handlers) {
      expect([name, actions.length]).toEqual([name, 1]);
      expect(CODE.scanRecords).toHaveProperty(actions[0]!);
    }
  });

  it("leaves 0 Company holidays handlers on the HR administration code", () => {
    const handlers = actionsOf("convex/hr/setup.ts", "companyHolidays");
    expect({
      listHolidays: handlers.get("listHolidays"),
      holidaysPage: handlers.get("holidaysPage"),
      saveHoliday: handlers.get("saveHoliday"),
      deleteHoliday: handlers.get("deleteHoliday"),
    }).toEqual({
      listHolidays: ["read"],
      holidaysPage: ["read"],
      // Saving over an existing date needs Update (E3.3).
      saveHoliday: ["create", "update"],
      deleteHoliday: ["delete"],
    });
  });
});

describe("Finished Goods operations stand apart from Building layouts (#353)", () => {
  const OPERATE = CODE.finishedGoodsOperations.update;
  const EDIT_LAYOUT = CODE.buildingLayouts.update;
  const gatesIn = (modules: readonly string[]) => {
    const { pairs } = scanHandlerGates();
    return modules.map((modulePath) => ({
      modulePath,
      gated: new Set(
        pairs
          .filter((pair) => pair.modulePath === modulePath)
          .map(({ code }) => code),
      ),
    }));
  };

  it("gates daily work on its own code and never on layout editing", () => {
    const modules = FEATURE_REGISTRY.finishedGoodsOperations.alsoGates.update;
    for (const { modulePath, gated } of gatesIn(modules)) {
      expect([modulePath, gated.has(EDIT_LAYOUT)]).toEqual([modulePath, false]);
    }
    // Every finished-goods module of the row checks the code in a handler.
    const finishedGoods = modules.filter((path) =>
      path.startsWith("convex/finishedGoods/"),
    );
    expect(finishedGoods.length).toBeGreaterThan(5);
    for (const { modulePath, gated } of gatesIn(finishedGoods)) {
      expect([modulePath, gated.has(OPERATE)]).toEqual([modulePath, true]);
    }
  });

  it("keeps applying a layout on Building layouts alone", () => {
    const modules = FEATURE_REGISTRY.buildingLayouts.alsoGates.update;
    expect(modules).toEqual(["convex/storageLayouts/plans.ts"]);
    for (const { modulePath, gated } of gatesIn(modules)) {
      expect([modulePath, gated.has(EDIT_LAYOUT), gated.has(OPERATE)]).toEqual([
        modulePath,
        true,
        false,
      ]);
    }
  });

  it("is an ordinary Update cell that needs Buildings Read, like layout editing", () => {
    for (const code of [OPERATE, EDIT_LAYOUT]) {
      expect(CELL_BY_CODE.get(code)).toMatchObject({
        action: "update",
        scope: "WAREHOUSE",
        readCode: CODE.buildings.read,
      });
      expect(SENSITIVE_PERMISSION_CODES.has(code)).toBe(false);
      expect(validateRoleCellSelection([code])).toEqual([
        { code, problem: "READ_REQUIRED", readCode: CODE.buildings.read },
      ]);
    }
    expect(validateRoleCellSelection([CODE.buildings.read, OPERATE])).toEqual(
      [],
    );
  });
});

describe("the Delete column says what Delete does (E1.3)", () => {
  it("labels each Delete cell Permanent or Archive", () => {
    expect(
      FEATURE_CELLS.filter(({ deleteMode }) => deleteMode !== undefined).map(
        ({ featureKey, deleteMode }) => `${featureKey}: ${deleteMode}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "customers: archive",
        "buildings: archive",
        "scanRecords: permanent",
        "companyHolidays: permanent",
      ]
    `);
  });

  it("refuses a Delete cell the registry does not offer", () => {
    expect(
      validateRoleCellSelection([
        "procurement.request.own",
        "procurement.request.delete",
      ]),
    ).toEqual([
      { code: "procurement.request.delete", problem: "UNKNOWN_CODE" },
    ]);
  });

  it("asks a second administrator for Permanent Delete, payroll, private details and Access administration (Q4)", () => {
    expect([...SENSITIVE_PERMISSION_CODES]).toMatchInlineSnapshot(`
      [
        "access.roles.manage",
        "hr.payroll.read",
        "hr.payroll.manage",
        "hr.payroll.approve",
        "hr.payroll.pay",
        "hr.private.read",
        "hr.private.manage",
        "finishedGoods.scanRecords.delete",
        "hr.holidays.delete",
      ]
    `);
  });
});

describe("each cell stands alone, and changes need Read (E1.4, Q7)", () => {
  it("requires the row's Read on every write cell of a row that has one", () => {
    for (const cell of FEATURE_CELLS) {
      const row = FEATURE_REGISTRY[cell.featureKey];
      const read: string | undefined =
        "read" in row.cells
          ? row.cells.read
          : "borrowedRead" in row
            ? row.borrowedRead
            : undefined;
      expect([cell.code, cell.readCode]).toEqual([
        cell.code,
        cell.action === "read" ? undefined : read,
      ]);
    }
  });

  it("refuses Create, Update and Delete saved without Read", () => {
    for (const code of [
      CODE.customers.create,
      CODE.customers.update,
      CODE.customers.delete,
    ]) {
      expect(validateRoleCellSelection([code])).toEqual([
        { code, problem: "READ_REQUIRED", readCode: CODE.customers.read },
      ]);
    }
  });

  it("accepts Update without Delete", () => {
    expect(
      validateRoleCellSelection([CODE.customers.read, CODE.customers.update]),
    ).toEqual([]);
  });

  it("refuses a duplicated code", () => {
    expect(
      validateRoleCellSelection(["hr.holidays.read", "hr.holidays.read"]),
    ).toEqual([{ code: "hr.holidays.read", problem: "DUPLICATE_CODE" }]);
  });
});

describe("tenant roles hold only tenant codes (E6.3)", () => {
  it("places 0 PLATFORM codes in the grid", () => {
    expect(
      FEATURE_CELLS.filter(
        ({ code }) =>
          code.startsWith("platform.") ||
          PERMISSIONS_BY_CODE.get(code)?.scope === "PLATFORM",
      ),
    ).toEqual([]);
  });

  it("refuses PLATFORM and unknown codes on save", () => {
    expect(
      validateRoleCellSelection([
        "platform.tenant.read",
        "invented.feature.use",
      ]),
    ).toEqual([
      { code: "platform.tenant.read", problem: "PLATFORM_CODE" },
      { code: "invented.feature.use", problem: "UNKNOWN_CODE" },
    ]);
  });
});

/*
 * Static handler scan ------------------------------------------------------
 *
 * Reads the `permissionCode`, `anyPermissionCodes` and Purchasing gate
 * spreads of every module that registers `queryWithOrg`, `mutationWithOrg`
 * or `actionWithOrg`, and resolves them to codes without running Convex.
 */

const PERMISSION_OBJECTS: Readonly<Record<string, Record<string, string>>> = {
  NAVIGATION_PERMISSION: codes.NAVIGATION_PERMISSION,
  HR_PERMISSION: codes.HR_PERMISSION,
  ACCESS_PERMISSION: codes.ACCESS_PERMISSION,
  CUSTOMER_LINE_PERMISSION: codes.CUSTOMER_LINE_PERMISSION,
  PROCUREMENT_PERMISSION: codes.PROCUREMENT_PERMISSION,
  SALES_PERMISSION: codes.SALES_PERMISSION,
  ORDER_PERMISSION: codes.ORDER_PERMISSION,
};
const CELL_CODES = CODE as unknown as Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

/** Gates spread into handlers as `...NAME`. */
const SPREAD_GATES: Readonly<Record<string, { permissionCode: string }>> = {
  REQUEST_CREATOR,
  DRAFT_EDITOR,
};

/** Any-of entry gates: they open a hub, so they gate no single cell's page. */
const ENTRY_GATES: Readonly<Record<string, readonly string[]>> = {
  HOME_ELIGIBILITY_PERMISSIONS,
  AI_SEARCH_PERMISSION_CODES,
  PROCUREMENT_ENTRY_PERMISSION_CODES: codes.PROCUREMENT_ENTRY_PERMISSION_CODES,
};

/**
 * Any-of gates of a page two areas share: every code gates it, so each area
 * lists the module. A factory registers its caller's function with the gate.
 */
const SHARED_GATES: Readonly<Record<string, readonly string[]>> = {
  PERIOD_READ,
  REVIEW_GATE,
  FILE_EDITORS,
  PRICE_READERS,
  SALES_PERMISSION_CODES: codes.SALES_PERMISSION_CODES,
  ORDER_PERMISSION_CODES: codes.ORDER_PERMISSION_CODES,
};
const GATED_FACTORIES: Readonly<Record<string, readonly string[]>> = {
  timeReviewQuery: REVIEW_GATE,
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory())
      return name === "_generated" ? [] : sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

/** The entries of an array literal's source. */
const members = (body: string) =>
  body
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");

function scanHandlerGates() {
  const procurementGates = new Map(
    [
      ...readFileSync(
        join(ROOT, "convex/procurement/shared.ts"),
        "utf8",
      ).matchAll(
        /export const ([A-Z_]+) = gate\(PROCUREMENT_PERMISSION\.(\w+)\)/g,
      ),
    ].map(([, name, member]) => [
      name!,
      codes.PROCUREMENT_PERMISSION[
        member as keyof typeof codes.PROCUREMENT_PERMISSION
      ] as string,
    ]),
  );
  const pairs: { modulePath: string; code: string }[] = [];
  const unresolved: string[] = [];
  const entryGateCodes: string[] = [];

  for (const path of sourceFiles(join(ROOT, "convex"))) {
    const modulePath = relative(ROOT, path).split("\\").join("/");
    if (modulePath.startsWith("convex/lib/")) continue;
    const source = readFileSync(path, "utf8");
    const factories = Object.keys(GATED_FACTORIES).filter((name) =>
      source.includes(` = ${name}({`),
    );
    if (
      factories.length === 0 &&
      !/\b(?:query|mutation|action)WithOrg\(/.test(source)
    )
      continue;

    // `const READ = "…";`, `const SELF = HR_PERMISSION.x, REVIEW = …;` and
    // `const MANAGE = CODE.feature.action;`.
    const constants = new Map(
      [
        ...source.matchAll(
          /\b([A-Z][A-Z0-9_]*)\s*=\s*([A-Z_]+(?:\.\w+){1,2}|"[^"]+"|[A-Z][A-Z0-9_]*)\s*[,;]/g,
        ),
      ].map(([, name, value]) => [name!, value!]),
    );
    const resolve = (expression: string, depth = 0): string[] | null => {
      const literal = /^"([^"]+)"$/.exec(expression);
      if (literal) return [literal[1]!];
      const cell = /^CODE\.(\w+)\.(\w+)$/.exec(expression);
      if (cell) {
        const value = CELL_CODES[cell[1]!]?.[cell[2]!];
        return value === undefined ? null : [value];
      }
      const member = /^([A-Z_]+)\.(\w+)$/.exec(expression);
      if (member) {
        const value = PERMISSION_OBJECTS[member[1]!]?.[member[2]!];
        return value === undefined ? null : [value];
      }
      const gate = procurementGates.get(expression);
      if (gate !== undefined) return [gate];
      const local = constants.get(expression);
      if (local !== undefined && depth < 4) return resolve(local, depth + 1);
      return null;
    };

    // `const ORG_OPTIONS = [HR_PERMISSION.x, …] as const;`.
    const lists = new Map(
      [...source.matchAll(/\bconst ([A-Z][A-Z0-9_]*)\s*=\s*\[([^\]]*)\]/g)].map(
        ([, name, body]) => [name!, members(body!)],
      ),
    );

    const gates = new Set<string>(
      factories.flatMap((name) => GATED_FACTORIES[name]!),
    );
    const named = [
      ...source.matchAll(
        /\b(?:permissionCode|anyPermissionCodes)\s*:\s*([A-Za-z_][\w.]*|"[^"]+")/g,
      ),
    ].flatMap(([, expression]) => lists.get(expression!) ?? [expression!]);
    const inline = [
      ...source.matchAll(/\banyPermissionCodes\s*:\s*\[([^\]]*)\]/g),
    ].flatMap(([, body]) => members(body!));
    for (const expression of [...named, ...inline]) {
      // Runtime values (`ctx.permission.code`) echo a code already declared.
      if (/^[a-z]/.test(expression)) continue;
      const entryGate = ENTRY_GATES[expression];
      if (entryGate !== undefined) {
        entryGateCodes.push(...entryGate);
        continue;
      }
      const resolved = SHARED_GATES[expression] ?? resolve(expression);
      if (resolved === null) unresolved.push(`${modulePath}: ${expression}`);
      else resolved.forEach((code) => gates.add(code));
    }
    for (const [, name] of source.matchAll(/\.\.\.([A-Z][A-Z_]+)\b/g)) {
      const code = procurementGates.get(name!);
      if (code !== undefined) gates.add(code);
      const spread = SPREAD_GATES[name!];
      if (spread !== undefined) gates.add(spread.permissionCode);
    }
    for (const code of gates) pairs.push({ modulePath, code });
  }
  return { pairs, unresolved, entryGateCodes };
}
