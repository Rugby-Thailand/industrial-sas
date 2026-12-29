/**
 * Changes to many employees at once: selected records, and CSV import,
 * update and export. Each record passes the rules of a single save, and a
 * batch is all or nothing: one refused row leaves every record as it was.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { csvFile } from "../model/hr/csv";
import {
  EMPLOYMENT_COLUMNS,
  MAX_EMPLOYEE_ROWS,
  parseEmployeeCsv,
  PROFILE_COLUMNS,
  type CsvError,
  type EmployeeCsvRow,
} from "../model/hr/employeeCsv";
import { employmentState } from "../model/hr/lifecycle";
import { normalizedNameKey } from "../model/hr/org";
import { GENDERS, MARITAL_STATUSES } from "../model/hr/profile";
import { planLifecycleChange } from "./employeeLifecycle";
import { planProfileSave, scopedEmployee } from "./employeeProfile";
import {
  employeeSaveOf,
  planEmployeeSave,
  type EmployeeSave,
} from "./employeeSave";
import { assignmentChangeFields } from "./schema/people";
import {
  definedFields,
  fail,
  holds,
  hrCommand,
  siteAllowed,
  siteScope,
  type AuditChange,
  type Employee,
  type Refusal,
} from "./shared";

type ProfileChanges = Omit<
  Parameters<typeof planProfileSave>[2],
  "expectedVersion"
>;

/** Each record keeps its own history line, as a single save would. */
async function recordHistory(
  ctx: TenantFunctionContext,
  requestId: string,
  action: string,
  saved: {
    readonly documentId: string;
    readonly warehouseId: Id<"warehouses">;
    readonly changes: readonly AuditChange[];
  },
) {
  if (saved.changes.length === 0) return;
  await ctx.tenantDb.insert("auditEvents", {
    occurredAt: Date.now(),
    actorKind: "USER",
    actorUserId: ctx.tenant.actor._id,
    action,
    permissionCode: ctx.permission.code,
    entityTable: "hrEmployees",
    entityId: saved.documentId,
    warehouseId: saved.warehouseId,
    outcome: "ALLOWED",
    requestId,
    changes: saved.changes.map((change) => ({
      field: change.field,
      ...(change.from === undefined ? {} : { from: change.from.slice(0, 300) }),
      ...(change.to === undefined ? {} : { to: change.to.slice(0, 300) }),
    })),
  });
}

/** Assignment fields or a probation confirmation for selected employees. */
export const update = mutationWithOrg({
  args: {
    requestId: v.string(),
    employees: v.array(
      v.object({ id: v.id("hrEmployees"), expectedVersion: v.number() }),
    ),
    action: v.union(
      v.object({ kind: v.literal("ASSIGN"), ...assignmentChangeFields }),
      v.object({
        kind: v.literal("CONFIRM_PROBATION"),
        effectiveDate: v.string(),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.employee.bulkUpdate",
      requestId: args.requestId,
      payload: args,
      table: "hrEmployees",
      run: async () => {
        const { employees, action } = args;
        if (
          employees.length === 0 ||
          employees.length > MAX_EMPLOYEE_ROWS ||
          new Set(employees.map((row) => row.id)).size !== employees.length
        )
          return fail("SELECTION_INVALID", "employees");
        const writes: (() => Promise<unknown>)[] = [];
        for (const { id, expectedVersion } of employees) {
          const employee = await scopedEmployee(ctx, id);
          const refuse = (refusal: Refusal) =>
            fail(refusal.error.code, refusal.error.field, employee?.code);
          if (employee === null) return fail("NOT_FOUND", "employees");
          if (employee.version !== expectedVersion)
            return refuse(fail("EMPLOYEE_STALE"));
          if (action.kind === "ASSIGN") {
            const { kind: _kind, ...fields } = action;
            void _kind;
            const changes = definedFields(fields);
            if (Object.keys(changes).length === 0)
              return fail("CHANGE_EMPTY", "action");
            const plan = await planEmployeeSave(
              ctx,
              employeeSaveOf(employee, changes),
            );
            if (!("write" in plan)) return refuse(plan);
            writes.push(async () => {
              await recordHistory(
                ctx,
                args.requestId,
                "hr.employee.save",
                await plan.write(),
              );
            });
          } else {
            const plan = await planLifecycleChange(ctx, employee, action);
            if (!("write" in plan)) return refuse(plan);
            writes.push(async () => {
              await recordHistory(
                ctx,
                args.requestId,
                "hr.employee.lifecycle",
                {
                  documentId: employee._id,
                  warehouseId: employee.warehouseId,
                  changes: await plan.write(),
                },
              );
            });
          }
        }
        for (const write of writes) await write();
        return {
          documentId: employees[0]!.id,
          extra: { updated: employees.length },
          changes: [{ field: "employees", to: String(employees.length) }],
        };
      },
    }),
});

/* CSV ---------------------------------------------------------------------- */

/** Finds the records a file names, reading each one once. */
function references(ctx: TenantFunctionContext) {
  const cache = new Map<string, Promise<string | null>>();
  const once = (key: string, read: () => Promise<string | null>) => {
    let found = cache.get(key);
    if (found === undefined) cache.set(key, (found = read()));
    return found;
  };
  const named =
    (table: "hrDepartments" | "hrPositions" | "hrPositionLevels") =>
    (name: string) =>
      once(`${table}:${normalizedNameKey(name)}`, async () => {
        const row = await ctx.tenantDb
          .byIndex<Doc<"hrDepartments">>(table, "by_orgId_nameKey", [
            { field: "nameKey", value: normalizedNameKey(name) },
          ])
          .first();
        return row?._id ?? null;
      });
  return {
    site: (code: string) =>
      once(`site:${code}`, async () => {
        const row = await ctx.tenantDb
          .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_code", [
            { field: "code", value: code },
          ])
          .first();
        return row?._id ?? null;
      }),
    branch: (number: string) =>
      once(`branch:${number}`, async () => {
        const row = await ctx.tenantDb
          .byIndex<Doc<"hrBranches">>(
            "hrBranches",
            "by_orgId_revenueBranchNo",
            [{ field: "revenueBranchNo", value: number }],
          )
          .first();
        return row?._id ?? null;
      }),
    department: named("hrDepartments"),
    position: named("hrPositions"),
    level: named("hrPositionLevels"),
    supervisor: (code: string) =>
      once(
        `supervisor:${code.toUpperCase()}`,
        async () =>
          (await employeeByCode(ctx, code.toUpperCase()))?.userId ?? null,
      ),
  };
}

const employeeByCode = async (ctx: TenantFunctionContext, code: string) =>
  await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_code", [
      { field: "code", value: code },
    ])
    .unique();

const REFERENCE_COLUMNS = [
  ["site_code", "site", "warehouseId"],
  ["branch_no", "branch", "branchId"],
  ["department", "department", "departmentId"],
  ["position", "position", "positionId"],
  ["level", "level", "levelId"],
  ["supervisor_code", "supervisor", "supervisorUserId"],
] as const;
const VALUE_COLUMNS = [
  ["display_name", "displayName"],
  ["start_date", "employmentStartDate"],
  ["end_date", "employmentEndDate"],
  ["probation_end_date", "probationEndDate"],
] as const;
const COLUMN_FIELDS: readonly (readonly [string, string])[] = [
  ...REFERENCE_COLUMNS.map(([column, , field]) => [column, field] as const),
  ...VALUE_COLUMNS,
  ["employment_type", "employmentType"],
];

const LONGEST_NUMBER = 8;
/**
 * The person whose code is this number with zeros before it. A spreadsheet
 * drops them, and "12" would then become a second "0012".
 */
async function codeWithZeros(ctx: TenantFunctionContext, code: string) {
  if (!/^[1-9]\d*$/.test(code) || code.length >= LONGEST_NUMBER) return null;
  const found = await Promise.all(
    Array.from({ length: LONGEST_NUMBER - code.length }, (_, zeros) =>
      employeeByCode(ctx, code.padStart(code.length + zeros + 1, "0")),
    ),
  );
  return found.find((employee) => employee !== null)?.code ?? null;
}

/**
 * Check one row against live data; writing happens only when all pass. What
 * can be told apart is told together, so a file is corrected once.
 */
async function planRow(
  ctx: TenantFunctionContext,
  find: ReturnType<typeof references>,
  { row, cells }: EmployeeCsvRow,
): Promise<
  | readonly CsvError[]
  | {
      readonly action: "CREATE" | "UPDATE" | "SAME";
      /** Columns that change somebody who is there already. */
      readonly fields: readonly string[];
      readonly write: (requestId: string) => Promise<string>;
    }
> {
  const error = (code: string, field?: string) => ({ row, code, field });
  const errors: CsvError[] = [];
  const changes: Record<string, unknown> = {};
  for (const [column, finder, field] of REFERENCE_COLUMNS) {
    const value = cells[column];
    if (value === undefined) continue;
    const id = await find[finder](value);
    if (id === null) errors.push(error("REFERENCE_NOT_FOUND", column));
    else changes[field] = id;
  }
  for (const [column, field] of VALUE_COLUMNS)
    if (cells[column] !== undefined) changes[field] = cells[column];
  if (cells.employment_type !== undefined) {
    const type = cells.employment_type.toUpperCase();
    if (type !== "PERMANENT" && type !== "FIXED_TERM")
      errors.push(error("VALUE_INVALID", "employment_type"));
    changes.employmentType = type;
  }
  const profile: Record<string, string> = {};
  for (const [column, field] of Object.entries(PROFILE_COLUMNS))
    if (cells[column] !== undefined) profile[field] = cells[column];
  for (const [column, field, allowed] of [
    ["gender", "gender", GENDERS],
    ["marital_status", "maritalStatus", MARITAL_STATUSES],
  ] as const) {
    if (profile[field] === undefined) continue;
    profile[field] = profile[field].toUpperCase();
    if (!(allowed as readonly string[]).includes(profile[field]))
      errors.push(error("VALUE_INVALID", column));
  }

  const found = await employeeByCode(ctx, cells.employee_code!);
  const before = found && (await scopedEmployee(ctx, found._id));
  // Someone at another site exists, but not for this administrator.
  if (found !== null && before === null)
    return [error("EMPLOYEE_CODE_TAKEN", "employee_code")];
  if (before === null) {
    const stored = await codeWithZeros(ctx, cells.employee_code!);
    if (stored !== null)
      return [
        { ...error("EMPLOYEE_CODE_ZEROS", "employee_code"), value: stored },
      ];
    for (const column of ["display_name", "site_code", "start_date"] as const)
      if (cells[column] === undefined)
        errors.push(error("VALUE_REQUIRED", column));
  }
  if (errors.length > 0) return errors;
  const employeePlan = await planEmployeeSave(
    ctx,
    before === null
      ? ({
          status: "ACTIVE",
          code: cells.employee_code!,
          ...changes,
        } as EmployeeSave)
      : employeeSaveOf(before, changes as Partial<EmployeeSave>),
  );
  if (!("write" in employeePlan))
    return [error(employeePlan.error.code, employeePlan.error.field)];
  const profilePlan =
    Object.keys(profile).length === 0
      ? null
      : await planProfileSave(ctx, before, profile as ProfileChanges);
  if (profilePlan !== null && !("write" in profilePlan))
    return [error(profilePlan.error.code, profilePlan.error.field)];
  const personal = profilePlan?.changes.map(({ field }) => field) ?? [];
  const fields =
    before === null
      ? []
      : [
          ...COLUMN_FIELDS.filter(
            ([, key]) =>
              key in changes && before[key as keyof Employee] !== changes[key],
          ),
          ...Object.entries(PROFILE_COLUMNS).filter(([, key]) =>
            personal.includes(key),
          ),
        ].map(([column]) => column);
  const changed =
    before === null ||
    Object.entries(changes).some(
      ([key, value]) => before[key as keyof Employee] !== value,
    );
  return {
    action: before === null ? "CREATE" : fields.length > 0 ? "UPDATE" : "SAME",
    fields,
    write: async (requestId) => {
      let target: Pick<Employee, "_id" | "warehouseId">;
      if (changed) {
        const saved = await employeePlan.write();
        await recordHistory(ctx, requestId, "hr.employee.save", saved);
        target = { _id: saved.documentId, warehouseId: saved.warehouseId };
      } else target = before;
      if (profilePlan !== null && personal.length > 0)
        // Field names only: personal values never enter the audit trail.
        await recordHistory(ctx, requestId, "hr.employee.profile.save", {
          ...(await profilePlan.write(target)),
          documentId: target._id,
        });
      return target._id;
    },
  };
}

async function planFile(ctx: TenantFunctionContext, csv: string) {
  const parsed = parseEmployeeCsv(csv);
  const errors: CsvError[] = [...parsed.errors];
  const planned = [];
  // A file with a personal column changes private details. Without that
  // permission no row is planned, so no row error tells what is stored.
  const personal = parsed.columns.find((name) => name in PROFILE_COLUMNS);
  const refused =
    personal !== undefined && !(await holds(ctx, HR_PERMISSION.privateManage));
  if (refused)
    errors.push({ row: 1, code: "PRIVATE_ACCESS_REQUIRED", field: personal });
  const find = references(ctx);
  for (const row of refused ? [] : parsed.rows) {
    const plan = await planRow(ctx, find, row);
    if ("write" in plan)
      planned.push({ row: row.row, code: row.cells.employee_code!, ...plan });
    else errors.push(...plan);
  }
  return { errors: errors.sort((a, b) => a.row - b.row), planned };
}

/** What an import would do, row by row, without changing anything. */
export const importPreview = queryWithOrg({
  args: { csv: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    const { errors, planned } = await planFile(ctx, args.csv);
    return {
      ready: errors.length === 0,
      errors,
      rows: planned.map(({ row, code, action, fields }) => ({
        row,
        code,
        action,
        fields,
      })),
    };
  },
});

/** Create and update the file's employees; refused while any row fails. */
export const importEmployees = mutationWithOrg({
  args: { requestId: v.string(), csv: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.employee.import",
      requestId: args.requestId,
      payload: { csv: args.csv },
      table: "hrEmployees",
      run: async () => {
        const { errors, planned } = await planFile(ctx, args.csv);
        const [first] = errors;
        if (first !== undefined)
          return fail(
            "IMPORT_ROWS_INVALID",
            first.field,
            `${first.row}:${first.code}`,
          );
        const count = { CREATE: 0, UPDATE: 0, SAME: 0 };
        let documentId = "";
        for (const plan of planned) {
          documentId = await plan.write(args.requestId);
          count[plan.action] += 1;
        }
        return {
          documentId,
          extra: {
            created: count.CREATE,
            updated: count.UPDATE,
            unchanged: count.SAME,
          },
          changes: [
            { field: "created", to: String(count.CREATE) },
            { field: "updated", to: String(count.UPDATE) },
          ],
        };
      },
    }),
});

/** One part of the file, for the first answer and for a repeated request. */
async function exportPart(
  ctx: TenantFunctionContext,
  personal: boolean,
  cursor: string | undefined,
) {
  if (personal && !(await holds(ctx, HR_PERMISSION.privateRead)))
    return fail("PRIVATE_ACCESS_REQUIRED", "includePersonal");
  const scope = await siteScope(ctx);
  const page = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_code", [])
    .page({ limit: MAX_EMPLOYEE_ROWS, ...(cursor ? { cursor } : {}) });
  const names = new Map<string, Promise<string>>();
  const label = (
    table:
      | "warehouses"
      | "hrBranches"
      | "hrDepartments"
      | "hrPositions"
      | "hrPositionLevels",
    id: string | undefined,
    field: "code" | "name" | "revenueBranchNo",
  ) => {
    if (id === undefined) return Promise.resolve("");
    let found = names.get(id);
    if (found === undefined) {
      found = (async () => {
        const row = await ctx.tenantDb.get<Doc<typeof table>>(table, id);
        return String((row as Record<string, unknown> | null)?.[field] ?? "");
      })();
      names.set(id, found);
    }
    return found;
  };
  const supervisorCode = async (userId: Id<"users"> | undefined) =>
    userId === undefined
      ? ""
      : ((
          await ctx.tenantDb
            .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
              { field: "userId", value: userId },
            ])
            .unique()
        )?.code ?? "");
  const rows: string[][] = [];
  for (const employee of page.page) {
    if (!(await siteAllowed(ctx, scope, employee.warehouseId))) continue;
    const profile = personal
      ? await ctx.tenantDb
          .byIndex<Doc<"hrEmployeeProfiles">>(
            "hrEmployeeProfiles",
            "by_orgId_employeeId",
            [{ field: "employeeId", value: employee._id }],
          )
          .unique()
      : null;
    const values: Record<(typeof EMPLOYMENT_COLUMNS)[number], string> = {
      employee_code: employee.code,
      display_name: employee.displayName,
      site_code: await label("warehouses", employee.warehouseId, "code"),
      start_date: employee.employmentStartDate,
      end_date: employee.employmentEndDate ?? "",
      employment_type: employee.employmentType ?? "",
      probation_end_date: employee.probationEndDate ?? "",
      branch_no: await label(
        "hrBranches",
        employee.branchId,
        "revenueBranchNo",
      ),
      department: await label("hrDepartments", employee.departmentId, "name"),
      position: await label("hrPositions", employee.positionId, "name"),
      level: await label("hrPositionLevels", employee.levelId, "name"),
      supervisor_code: await supervisorCode(employee.supervisorUserId),
      status: employmentState(employee),
    };
    rows.push([
      ...EMPLOYMENT_COLUMNS.map((column) => values[column]),
      ...(personal
        ? Object.values(PROFILE_COLUMNS).map((field) => profile?.[field] ?? "")
        : []),
    ]);
  }
  return {
    content: csvFile(
      [
        ...EMPLOYMENT_COLUMNS,
        ...(personal ? Object.keys(PROFILE_COLUMNS) : []),
      ],
      rows,
      cursor === undefined,
    ),
    rows: rows.length,
    nextCursor: page.isDone ? null : page.continueCursor,
  };
}

/**
 * One part of the employee file; join the parts in order. A command rather
 * than a read, so the audit trail shows who took personal details out.
 */
export const exportEmployees = mutationWithOrg({
  args: {
    requestId: v.string(),
    /** Adds personal, contact and emergency columns: private details. */
    includePersonal: v.boolean(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleRead,
  target: { table: "hrEmployees" },
  handler: async (ctx, { requestId, includePersonal, cursor }) =>
    await hrCommand(ctx, {
      operation: "hr.employee.export",
      requestId,
      payload: { includePersonal, cursor },
      table: "hrEmployees",
      replay: async () => await exportPart(ctx, includePersonal, cursor),
      run: async () => {
        const extra = await exportPart(ctx, includePersonal, cursor);
        if ("written" in extra) return extra;
        return {
          documentId: ctx.tenant.organization._id,
          extra,
          changes: [
            { field: "rows", to: String(extra.rows) },
            { field: "personal", to: String(includePersonal) },
          ],
        };
      },
    }),
});
