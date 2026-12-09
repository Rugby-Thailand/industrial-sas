import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { scanRecordGate } from "../../finishedGoods/scanRecordGates";
import { holidayGate } from "../../hr/holidayGates";
import {
  PERMISSIONS_BY_CODE,
  PERMISSION_CATALOGUE,
} from "../../lib/permissions";
import { DRAFT_EDITOR, REQUEST_CREATOR } from "../../procurement/shared";
import { buildingGate } from "../../storageLayouts/buildingGates";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../home/quickMenu";
import {
  BUNDLED_OPERATIONS_GATES,
  CELL_BY_CODE,
  FEATURE_CELLS,
  FEATURE_REGISTRY,
  FEATURES_BY_KEY,
  PENDING_SPLIT_GATES,
  RETIRED_PERMISSION_CODES,
  ROLLOUT_SWITCHES,
  cellFor,
  validateRoleCellSelection,
} from "./featureRegistry";
import * as codes from "./navigationPermissions";

const ROOT = process.cwd();

/** Today's 25 tenant codes, written out: the registry must keep each one. */
const EXISTING_CODES = [
  "masterData.warehouse.read",
  "masterData.storageLayout.read",
  "masterData.storageLayout.manage",
  "masterData.storageLayout.activate",
  "aiUsage.read",
  "aiUsage.configure",
  "hr.self.access",
  "hr.team.review",
  "hr.admin.manage",
  "hr.period.close",
  "hr.period.export",
  "masterData.customer.read",
  "masterData.customer.manage",
  "customerLine.groups.read",
  "customerLine.groups.manage",
  "customerLine.reply.send",
  "customerLine.connection.manage",
  "procurement.request.own",
  "procurement.approval.decide",
  "procurement.policy.manage",
  "procurement.release.manage",
  "procurement.sourcing.manage",
  "procurement.order.release",
  "procurement.receipt.record",
  "procurement.finance.read",
];

/** The 17 codes this project adds (Q1, Q2, Q5, Q9). */
const NEW_CODES = [
  "masterData.customer.create",
  "masterData.customer.archive",
  "masterData.storageLayout.create",
  "masterData.storageLayout.update",
  "masterData.storageLayout.archive",
  "finishedGoods.scanRecords.read",
  "finishedGoods.scanRecords.create",
  "finishedGoods.scanRecords.update",
  "finishedGoods.scanRecords.delete",
  "hr.holidays.read",
  "hr.holidays.create",
  "hr.holidays.update",
  "hr.holidays.delete",
  "procurement.request.create",
  "procurement.request.update",
  "access.roles.read",
  "access.roles.manage",
];

describe("every permission has exactly one cell (E1.1)", () => {
  it("places 25 existing and 17 new tenant codes, 42 in all, once each", () => {
    expect(EXISTING_CODES).toHaveLength(25);
    expect(NEW_CODES).toHaveLength(17);
    const placed = FEATURE_CELLS.map(({ code }) => code);
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual(
      [...EXISTING_CODES, ...NEW_CODES].sort(),
    );
    expect([...placed].sort()).toEqual(
      PERMISSION_CATALOGUE.filter(({ scope }) => scope !== "PLATFORM")
        .map(({ code }) => code)
        .sort(),
    );
    expect([...codes.GRANULAR_PERMISSION_CODES].sort()).toEqual(
      [...NEW_CODES].sort(),
    );
  });

  it("gives each cell the scope the catalogue enforces", () => {
    for (const cell of FEATURE_CELLS) {
      expect([cell.code, PERMISSIONS_BY_CODE.get(cell.code)?.scope]).toEqual([
        cell.code,
        cell.scope,
      ]);
    }
  });

  it("keeps Buildings Update apart from the bundled operations row (Q9)", () => {
    const update = CELL_BY_CODE.get("masterData.storageLayout.update")!;
    const bundled = CELL_BY_CODE.get("masterData.storageLayout.manage")!;
    expect(update).toMatchObject({ featureKey: "buildings", action: "update" });
    expect(bundled.featureKey).toBe("finishedGoodsLayoutOperations");
    expect(bundled.featureKey).not.toBe(update.featureKey);
    expect(BUNDLED_OPERATIONS_GATES).toHaveLength(15);
    expect(bundled.alsoGates).toEqual(BUNDLED_OPERATIONS_GATES);
    expect(update.alsoGates).toEqual([]);
    expect(cellFor("buildings", "extra", "activate")?.code).toBe(
      "masterData.storageLayout.activate",
    );
  });

  it("keeps Customers manage as Update, listing linking, catalogue and workspace", () => {
    const manage = CELL_BY_CODE.get("masterData.customer.manage")!;
    expect(manage).toMatchObject({ featureKey: "customers", action: "update" });
    expect([...manage.alsoGates].sort()).toEqual(
      [
        "convex/customers/catalogue.ts",
        "convex/customers/linking.ts",
        "convex/customers/workspace.ts",
      ].sort(),
    );
  });

  it("lists only modules that exist", () => {
    for (const entry of FEATURE_REGISTRY) {
      for (const path of [
        ...entry.modules,
        ...entry.cells.flatMap((cell) => cell.alsoGates),
      ]) {
        expect([entry.key, path, existsSync(join(ROOT, path))]).toEqual([
          entry.key,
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
        const row = FEATURES_BY_KEY.get(cell.featureKey)!;
        return !(
          row.modules.includes(modulePath) ||
          cell.alsoGates.includes(modulePath) ||
          PENDING_SPLIT_GATES.some(
            (pending) => pending.module === modulePath && pending.code === code,
          )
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

  it("leaves 0 Scanned records handlers on a storage layout code", () => {
    const handlers = registrations("convex/finishedGoods/jobScans.ts");
    expect(handlers.size).toBe(10);
    for (const [name, body] of handlers) {
      expect([name, /\bpermissionCode\s*:/.test(body)]).toEqual([name, false]);
      expect([name, /\.\.\.scanRecordGate\.\w+/.test(body)]).toEqual([
        name,
        true,
      ]);
    }
    for (const gate of Object.values(scanRecordGate)) {
      expect(gate.permissionCode).toMatch(/^finishedGoods\.scanRecords\./);
      expect(gate.featureSwitchKey).toBe("finishedGoods.scanRecords");
    }
  });

  it("leaves 0 Company holidays handlers on the HR administration code", () => {
    const handlers = registrations("convex/hr/setup.ts");
    for (const name of [
      "listHolidays",
      "holidaysPage",
      "saveHoliday",
      "deleteHoliday",
    ]) {
      const body = handlers.get(name)!;
      expect([name, /\bpermissionCode\s*:/.test(body)]).toEqual([name, false]);
      expect([name, /\.\.\.holidayGate\.\w+/.test(body)]).toEqual([name, true]);
    }
    for (const gate of Object.values(holidayGate))
      for (const code of gateCodes(gate))
        expect(code).toMatch(/^hr\.holidays\./);
    expect(holidayGate.save.granularOverride.permissionCode).toBe(
      "hr.holidays.update",
    );
  });

  it("keeps Buildings edits off the bundled operations row (Q9)", () => {
    expect(
      Object.values(buildingGate).map(({ permissionCode }) => permissionCode),
    ).toEqual([
      "masterData.storageLayout.create",
      "masterData.storageLayout.update",
      "masterData.storageLayout.archive",
    ]);
    expect(PENDING_SPLIT_GATES).toEqual([]);
  });
});

describe("the Delete column says what Delete does (E1.3)", () => {
  it("labels the five granular rows from the registry", () => {
    const label = (key: string) => FEATURES_BY_KEY.get(key)?.deleteMode;
    expect({
      scanRecords: label("scanRecords"),
      companyHolidays: label("companyHolidays"),
      customers: label("customers"),
      buildings: label("buildings"),
      purchaseRequestsOwn: label("purchaseRequestsOwn"),
    }).toEqual({
      scanRecords: "permanent",
      companyHolidays: "permanent",
      customers: "archive",
      buildings: "archive",
      purchaseRequestsOwn: "none",
    });
    expect(cellFor("purchaseRequestsOwn", "delete")).toBeUndefined();
    expect(cellFor("scanRecords", "delete")?.code).toBe(
      "finishedGoods.scanRecords.delete",
    );
    expect(cellFor("customers", "delete")?.code).toBe(
      "masterData.customer.archive",
    );
    expect(cellFor("buildings", "delete")?.code).toBe(
      "masterData.storageLayout.archive",
    );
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
});

describe("each cell stands alone, and changes need Read (E1.4, Q7)", () => {
  it("requires Read on every write cell of a row that has one", () => {
    for (const cell of FEATURE_CELLS) {
      const readCode = FEATURES_BY_KEY.get(cell.featureKey)?.readCode;
      expect([cell.code, cell.requiresRead]).toEqual([
        cell.code,
        cell.action !== "read" && readCode !== undefined,
      ]);
    }
  });

  it("refuses Create, Update and Delete saved without Read", () => {
    for (const code of [
      "masterData.customer.create",
      "masterData.customer.manage",
      "masterData.customer.archive",
    ]) {
      expect(validateRoleCellSelection([code])).toEqual([
        {
          code,
          problem: "READ_REQUIRED",
          readCode: "masterData.customer.read",
        },
      ]);
    }
  });

  it("accepts Update without Delete", () => {
    expect(
      validateRoleCellSelection([
        "masterData.customer.read",
        "masterData.customer.manage",
      ]),
    ).toEqual([]);
  });

  it("refuses a duplicated code", () => {
    expect(
      validateRoleCellSelection(["hr.holidays.read", "hr.holidays.read"]),
    ).toEqual([{ code: "hr.holidays.read", problem: "DUPLICATE_CODE" }]);
  });
});

describe("rollout switches expire (E5.4)", () => {
  it("names an owner and a removal date that has not passed", () => {
    expect(ROLLOUT_SWITCHES.length).toBeGreaterThan(0);
    const today = new Date().toISOString().slice(0, 10);
    const expired = ROLLOUT_SWITCHES.filter(
      ({ removalDate }) => removalDate < today,
    );
    expect(expired).toEqual([]);
    for (const rollout of ROLLOUT_SWITCHES) {
      expect(rollout.owner.length).toBeGreaterThan(0);
      expect(rollout.removalDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(rollout.removalDate))).toBe(false);
    }
  });
});

describe("tenant roles hold only tenant codes (E6.3)", () => {
  it("shares 0 codes between the retired list and the catalogue", () => {
    expect(
      RETIRED_PERMISSION_CODES.filter((code) => PERMISSIONS_BY_CODE.has(code)),
    ).toEqual([]);
    expect(
      RETIRED_PERMISSION_CODES.filter((code) => CELL_BY_CODE.has(code)),
    ).toEqual([]);
  });

  it("places 0 PLATFORM codes in the grid", () => {
    expect(
      FEATURE_CELLS.filter(
        ({ code }) => PERMISSIONS_BY_CODE.get(code)?.scope === "PLATFORM",
      ),
    ).toEqual([]);
    expect(
      FEATURE_CELLS.filter(({ code }) => code.startsWith("platform.")),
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
  CUSTOMER_LINE_PERMISSION: codes.CUSTOMER_LINE_PERMISSION,
  PROCUREMENT_PERMISSION: codes.PROCUREMENT_PERMISSION,
  CUSTOMER_RECORD_PERMISSION: codes.CUSTOMER_RECORD_PERMISSION,
  BUILDING_PERMISSION: codes.BUILDING_PERMISSION,
  SCAN_RECORDS_PERMISSION: codes.SCAN_RECORDS_PERMISSION,
  HOLIDAY_PERMISSION: codes.HOLIDAY_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION: codes.PROCUREMENT_REQUEST_PERMISSION,
  ACCESS_PERMISSION: codes.ACCESS_PERMISSION,
};

interface SpreadGate {
  readonly permissionCode: string;
  readonly granularOverride?: { readonly permissionCode: string };
}
/** Split gates spread into handlers as `...name.action` (E1.2). */
const GATE_OBJECTS: Readonly<
  Record<string, Readonly<Record<string, SpreadGate>>>
> = { buildingGate, scanRecordGate, holidayGate };
const SPREAD_GATES: Readonly<Record<string, SpreadGate>> = {
  REQUEST_CREATOR,
  DRAFT_EDITOR,
};
const gateCodes = (gate: SpreadGate) => [
  gate.permissionCode,
  ...(gate.granularOverride === undefined
    ? []
    : [gate.granularOverride.permissionCode]),
];

/** Any-of entry gates: they open a hub, so they gate no single cell's page. */
const ENTRY_GATES: Readonly<Record<string, readonly string[]>> = {
  HOME_ELIGIBILITY_PERMISSIONS,
  PROCUREMENT_ENTRY_PERMISSION_CODES: codes.PROCUREMENT_ENTRY_PERMISSION_CODES,
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory())
      return name === "_generated" ? [] : sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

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
    if (!/\b(?:query|mutation|action)WithOrg\(/.test(source)) continue;

    // `const READ = "…";` and `const SELF = HR_PERMISSION.x, REVIEW = …;`.
    const constants = new Map(
      [
        ...source.matchAll(
          /\b([A-Z][A-Z0-9_]*)\s*=\s*([A-Z_]+\.\w+|"[^"]+"|[A-Z][A-Z0-9_]*)\s*[,;]/g,
        ),
      ].map(([, name, value]) => [name!, value!]),
    );
    const resolve = (expression: string, depth = 0): string[] | null => {
      const literal = /^"([^"]+)"$/.exec(expression);
      if (literal) return [literal[1]!];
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

    const gates = new Set<string>();
    for (const [, expression] of source.matchAll(
      /\b(?:permissionCode|anyPermissionCodes)\s*:\s*([A-Za-z_][\w.]*|"[^"]+")/g,
    )) {
      // Runtime values (`ctx.permission.code`) echo a code already declared.
      if (/^[a-z]/.test(expression!)) continue;
      const entryGate = ENTRY_GATES[expression!];
      if (entryGate !== undefined) {
        entryGateCodes.push(...entryGate);
        continue;
      }
      const resolved = resolve(expression!);
      if (resolved === null) unresolved.push(`${modulePath}: ${expression}`);
      else resolved.forEach((code) => gates.add(code));
    }
    for (const [, name] of source.matchAll(/\.\.\.([A-Z][A-Z_]+)\b/g)) {
      const code = procurementGates.get(name!);
      if (code !== undefined) gates.add(code);
      const split = SPREAD_GATES[name!];
      if (split !== undefined) gateCodes(split).forEach((c) => gates.add(c));
    }
    for (const [, name, action] of source.matchAll(
      /\.\.\.([a-z]\w*Gate)\.(\w+)\b/g,
    )) {
      const split = GATE_OBJECTS[name!]?.[action!];
      if (split === undefined)
        unresolved.push(`${modulePath}: ${name}.${action}`);
      else gateCodes(split).forEach((c) => gates.add(c));
    }
    for (const code of gates) pairs.push({ modulePath, code });
  }
  return { pairs, unresolved, entryGateCodes };
}
