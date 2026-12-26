/** The request catalogue: which kinds staff may submit, and their rules. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays } from "../model/hr/calendar";
import { LEAVE_TYPES, OPTIONAL_LEAVE_TYPES } from "../model/hr/policy";
import { REQUEST_KINDS, type HrRequestKind } from "../model/hr/requests";
import {
  limitWindows,
  ruleViolation,
  type LimitField,
} from "../model/hr/requestRules";
import { requestSettingFields } from "./schema/requestSettings";
import { fail, hrCommand, type Employee, type Refusal } from "./shared";

type Setting = Omit<
  Doc<"hrRequestSettings">,
  "_id" | "_creationTime" | "orgId" | "key" | "updatedAt" | "updatedByUserId"
>;
export type SettingKey = HrRequestKind | `LEAVE:${string}`;
const LIVE = ["PENDING", "APPROVED", "CANCELLATION_REQUESTED"] as const;
const SETTING_KEYS: readonly string[] = [
  ...REQUEST_KINDS,
  ...LEAVE_TYPES.map((type) => `LEAVE:${type}`),
];
const OPTIONAL_KEYS: readonly string[] = OPTIONAL_LEAVE_TYPES.map(
  (type) => `LEAVE:${type}`,
);
/** Optional leave types stay off until HR offers them. */
const defaults = (key: string): Setting => ({
  enabled: !OPTIONAL_KEYS.includes(key),
  reasonRequired: true,
  attachmentRequired: false,
  version: 0,
});

async function settingRow(ctx: TenantFunctionContext, key: string) {
  return await ctx.tenantDb
    .byIndex<Doc<"hrRequestSettings">>("hrRequestSettings", "by_orgId_key", [
      { field: "key", value: key },
    ])
    .unique();
}
export const requestSetting = async (
  ctx: TenantFunctionContext,
  key: SettingKey,
): Promise<Setting> => (await settingRow(ctx, key)) ?? defaults(key);

/** Leave types staff may pick now, in catalogue order. */
export async function enabledLeaveTypes(ctx: TenantFunctionContext) {
  const rows = await Promise.all(
    LEAVE_TYPES.map(
      async (type) =>
        [type, (await requestSetting(ctx, `LEAVE:${type}`)).enabled] as const,
    ),
  );
  return rows.filter(([, enabled]) => enabled).map(([type]) => type);
}

async function genderOf(ctx: TenantFunctionContext, employee: Employee) {
  const profile = await ctx.tenantDb
    .byIndex<Doc<"hrEmployeeProfiles">>(
      "hrEmployeeProfiles",
      "by_orgId_employeeId",
      [{ field: "employeeId", value: employee._id }],
    )
    .unique();
  return profile?.gender;
}

/** Live requests of the kind starting in `[from, to]`, up to 100. */
export async function liveRequests(
  ctx: TenantFunctionContext,
  employeeId: string,
  kind: HrRequestKind,
  from: string,
  to: string,
  exceptId?: string,
): Promise<readonly Doc<"hrRequests">[]> {
  const found = await Promise.all(
    LIVE.map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"hrRequests">>(
          "hrRequests",
          "by_orgId_employeeId_kind_status_fromDate",
          [
            { field: "employeeId", value: employeeId },
            { field: "kind", value: kind },
            { field: "status", value: status },
          ],
          {
            field: "fromDate",
            lower: { value: from, inclusive: true },
            upper: { value: to, inclusive: true },
          },
        )
        .take(100),
    ),
  );
  return found.flat().filter((row) => row._id !== exceptId);
}

/** Why the catalogue refuses this submission, or null. */
export async function settingsRefusal(
  ctx: TenantFunctionContext,
  input: {
    readonly key: SettingKey;
    readonly employee: Employee;
    readonly fromDate: string;
    readonly today: string;
    readonly minutes?: number | undefined;
    readonly reason: string;
    readonly hasAttachment: boolean;
    readonly onBehalf: boolean;
    readonly count: (from: string, to: string) => Promise<number>;
  },
): Promise<Refusal | null> {
  const rules = await requestSetting(ctx, input.key);
  if (!rules.enabled) return fail("REQUEST_KIND_DISABLED", "details");
  const windows = limitWindows(input.fromDate);
  const count = async (field: LimitField) =>
    rules[field] === undefined
      ? 0
      : await input.count(windows[field][0], windows[field][1]);
  const broken = ruleViolation(rules, {
    fromDate: input.fromDate,
    today: input.today,
    minutes: input.minutes,
    gender:
      rules.gender === undefined
        ? undefined
        : await genderOf(ctx, input.employee),
    hasReason: input.reason !== "",
    hasAttachment: input.hasAttachment,
    onBehalf: input.onBehalf,
    counts: {
      maxPerDay: await count("maxPerDay"),
      maxPerWeek: await count("maxPerWeek"),
      maxPerMonth: await count("maxPerMonth"),
    },
  });
  return broken === null ? null : fail(broken.code, broken.field);
}

/** Live requests of a kind whose dates touch `[from, to]`. */
export async function overlappingRequests(
  ctx: TenantFunctionContext,
  employeeId: string,
  kind: HrRequestKind,
  from: string,
  to: string,
  longestDays: number,
  exceptId?: string,
) {
  const rows = await liveRequests(
    ctx,
    employeeId,
    kind,
    addDays(from, -longestDays),
    to,
    exceptId,
  );
  return rows.filter((row) => row.toDate >= from);
}

/** Every kind and leave type with its rules; the defaults where none are saved. */
export const requestSettingRows = async (ctx: TenantFunctionContext) =>
  await Promise.all(
    SETTING_KEYS.map(async (key) => {
      const row = await settingRow(ctx, key);
      return { ...defaults(key), ...row, key };
    }),
  );

export const list = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestSettings" },
  handler: requestSettingRows,
});

const WINDOW_FIELDS = [
  "minAdvanceDays",
  "maxBackdateDays",
  "maxPerDay",
  "maxPerWeek",
  "maxPerMonth",
] as const;

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    key: v.string(),
    ...requestSettingFields,
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrRequestSettings" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.requestSettings.save",
      requestId: args.requestId,
      payload: args,
      table: "hrRequestSettings",
      run: async () => {
        const { requestId, key, expectedVersion, ...draft } = args;
        void requestId;
        if (!SETTING_KEYS.includes(key)) return fail("NOT_FOUND", "key");
        for (const field of [...WINDOW_FIELDS, "minMinutes"] as const) {
          const value = draft[field];
          if (
            value !== undefined &&
            (!Number.isSafeInteger(value) || value < 0 || value > 1440)
          )
            return fail("REQUEST_SETTING_INVALID", field);
        }
        for (const field of ["name", "nameEn", "abbreviation"] as const)
          if (
            (draft[field]?.trim().length ?? 1) === 0 ||
            (draft[field]?.length ?? 0) > (field === "abbreviation" ? 10 : 80)
          )
            return fail("REQUEST_SETTING_INVALID", field);
        if (
          draft.payPercent !== undefined &&
          (key !== "LEAVE:ORDINATION" ||
            !Number.isSafeInteger(draft.payPercent) ||
            draft.payPercent < 0 ||
            draft.payPercent > 100)
        )
          return fail("REQUEST_SETTING_INVALID", "payPercent");
        // Leave the law grants can be renamed, never switched off or limited.
        if (
          key.startsWith("LEAVE:") &&
          !OPTIONAL_KEYS.includes(key) &&
          (!draft.enabled ||
            draft.gender !== undefined ||
            WINDOW_FIELDS.some((field) => draft[field] !== undefined))
        )
          return fail("STATUTORY_LEAVE_PROTECTED", "key");
        const row = await settingRow(ctx, key);
        if ((row?.version ?? 0) !== expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const fields = {
          key,
          ...draft,
          version: expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert("hrRequestSettings", fields),
          };
        await ctx.tenantDb.replace("hrRequestSettings", row._id, fields);
        return { documentId: row._id };
      },
    }),
});
