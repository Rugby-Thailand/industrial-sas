import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as employeeBulk from "../../../convex/hr/employeeBulk";
import * as employeeDocuments from "../../../convex/hr/employeeDocuments";
import * as lifecycleSchedules from "../../../convex/hr/lifecycleSchedules";
import * as peopleJobs from "../../../convex/hr/peopleJobs";
import * as peoplePolicy from "../../../convex/hr/peoplePolicy";
import * as peopleReports from "../../../convex/hr/peopleReports";
import * as warnings from "../../../convex/hr/warnings";
import { csvRecords } from "../../../convex/model/hr/employeeCsv";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";

const TODAY = "2026-12-19";
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 3));
});
afterEach(() => vi.useRealTimers());

interface Preview {
  readonly ready: boolean;
  readonly rows: readonly {
    readonly code: string;
    readonly version: number;
    readonly profileVersion?: number;
    readonly action: string;
    readonly fields: readonly string[];
  }[];
  readonly errors: readonly object[];
}

async function fixture() {
  const hr = await hrWorld({
    "hr/employeeBulk": employeeBulk,
    "hr/employeeDocuments": employeeDocuments,
    "hr/lifecycleSchedules": lifecycleSchedules,
    "hr/peopleJobs": peopleJobs,
    "hr/peoplePolicy": peoplePolicy,
    "hr/peopleReports": peopleReports,
    "hr/warnings": warnings,
  });
  const staff = await hr.member("staff");
  const staffId = await hr.employee("E001", { userId: staff.userId });
  const insert = (table: string, fields: object) =>
    hr.world.t.run((ctx) =>
      ctx.db.insert(
        table as never,
        { orgId: hr.world.orgA, ...fields } as never,
      ),
    ) as Promise<string>;
  const audit = {
    version: 1,
    createdAt: 0,
    createdByUserId: hr.world.userA,
    updatedAt: 0,
    updatedByUserId: hr.world.userA,
  };
  const employeeRow = (id: Id<"hrEmployees">) =>
    hr.world.t.run((ctx) => ctx.db.get(id));
  const job = (name: string, args: object) =>
    hr.world.t.mutation(
      makeFunctionReference<"mutation">(`hr/peopleJobs:${name}`),
      args as never,
    );
  const run = (step: "CHANGES" | "DOCUMENTS" | "LEAVERS") =>
    job("runOrg", { orgId: hr.world.orgA, step });
  const rolesOf = (userId: Id<"users">) =>
    hr.world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), userId))
        .unique();
      const grants = await ctx.db
        .query("membershipRoles")
        .filter((q) => q.eq(q.field("membershipId"), membership!._id))
        .collect();
      return await Promise.all(
        grants.map(async (grant) => (await ctx.db.get(grant.roleId))!.key),
      );
    });
  const siteCode = (await hr.world.t.run((ctx) =>
    ctx.db.get(hr.world.warehouses.alphaA),
  ))!.code;
  const department = (name: string) =>
    insert("hrDepartments", {
      name,
      nameKey: name.toLowerCase(),
      status: "ACTIVE",
      ...audit,
    }) as Promise<Id<"hrDepartments">>;
  const previewFile = (csv: string, subject = HR_USER) =>
    hr.call(subject, employeeBulk.importPreview, { csv }) as Promise<Preview>;
  /** Saves what the reader saw, as the page does. */
  const importFile = async (
    csv: string,
    seen?: Preview["rows"],
    requestId = hrRequestId(),
  ) =>
    hr.call(HR_USER, employeeBulk.importEmployees, {
      requestId,
      csv,
      seen: (seen ?? (await previewFile(csv)).rows).map(
        ({ code, version, profileVersion }) => ({
          code,
          version,
          ...(profileVersion === undefined ? {} : { profileVersion }),
        }),
      ),
    });
  return {
    ...hr,
    previewFile,
    importFile,
    staff,
    staffId,
    insert,
    audit,
    employeeRow,
    job,
    run,
    rolesOf,
    siteCode,
    department,
  };
}

it("checks a whole CSV before it creates or updates anyone", async () => {
  const f = await fixture();
  await f.department("Packing");
  const csv = (rows: string[]) =>
    [
      "employee_code,display_name,site_code,start_date,department,phone,gender",
      ...rows,
    ].join("\r\n");
  const good = [
    `n100,"Som, Chai",${f.siteCode},2026-12-01,packing,081-234-5678,male`,
    "E001,,,,Packing,,",
  ];
  const bad = csv([...good, `N101,No Dept,${f.siteCode},2026-12-01,Nowhere,,`]);
  const preview = (text: string) =>
    f.call(HR_USER, employeeBulk.importPreview, { csv: text });
  expect(await preview(bad)).toMatchObject({
    ready: false,
    errors: [{ row: 4, code: "REFERENCE_NOT_FOUND", field: "department" }],
    rows: [
      { row: 2, code: "N100", action: "CREATE" },
      { row: 3, code: "E001", action: "UPDATE" },
    ],
  });
  const load = (text: string) => f.importFile(text);
  expect(await load(bad)).toMatchObject({
    error: { code: "IMPORT_ROWS_INVALID", reason: "4:REFERENCE_NOT_FOUND" },
  });
  const people = () =>
    f.world.t.run((ctx) => ctx.db.query("hrEmployees").collect());
  expect(await people()).toHaveLength(1);

  expect(await load(csv(good))).toMatchObject({ created: 1, updated: 1 });
  expect(await people()).toMatchObject([
    // Empty cells keep what is stored.
    { code: "E001", displayName: "Employee E001", userId: f.staff.userId },
    { code: "N100", displayName: "Som, Chai" },
  ]);
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrEmployeeProfiles").collect()),
  ).toMatchObject([{ phone: "081-234-5678", gender: "MALE" }]);
  // The same file again changes nothing in the employment record.
  expect((await preview(csv(["E001,,,,Packing,,"]))).rows).toMatchObject([
    { action: "SAME" },
  ]);
});

it("says what an import would change, and nothing for a file sent again", async () => {
  const f = await fixture();
  await f.department("Packing");
  const csv = [
    "employee_code,department,phone,nickname",
    "E001,Packing,081-234-5678,Som",
  ].join("\n");
  const preview = () => f.call(HR_USER, employeeBulk.importPreview, { csv });
  expect(await preview()).toMatchObject({
    rows: [{ action: "UPDATE", fields: ["department", "nickname", "phone"] }],
  });
  const load = () => f.importFile(csv);
  expect(await load()).toMatchObject({ created: 0, updated: 1 });
  // A page that was reloaded sends the same people as a new request.
  expect(await preview()).toMatchObject({
    rows: [{ action: "SAME", fields: [] }],
  });
  expect(await load()).toMatchObject({ updated: 0, unchanged: 1 });
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrEmployeeProfiles").collect()),
  ).toMatchObject([{ version: 1 }]);
});

it("names everything that is wrong with a row at once", async () => {
  const f = await fixture();
  const answer = await f.call(HR_USER, employeeBulk.importPreview, {
    csv: `employee_code,display_name,site_code,department,position,start_date\nN1,,${f.siteCode},Nowhere,Nobody,`,
  });
  expect(answer).toMatchObject({
    ready: false,
    errors: [
      { row: 2, code: "REFERENCE_NOT_FOUND", field: "department" },
      { row: 2, code: "REFERENCE_NOT_FOUND", field: "position" },
      { row: 2, code: "VALUE_REQUIRED", field: "display_name" },
      { row: 2, code: "VALUE_REQUIRED", field: "start_date" },
    ],
  });
});

it("does not make a second person of a code that lost its zeros", async () => {
  const f = await fixture();
  await f.employee("0012");
  const preview = (code: string) =>
    f.call(HR_USER, employeeBulk.importPreview, {
      csv: `employee_code,display_name,site_code,start_date\n${code},Som,${f.siteCode},2026-12-01`,
    });
  expect(await preview("12")).toMatchObject({
    ready: false,
    errors: [{ row: 2, code: "EMPLOYEE_CODE_ZEROS", value: "0012" }],
  });
  expect(await preview("13")).toMatchObject({
    ready: true,
    rows: [{ action: "CREATE" }],
  });
});

it("tells nobody that a number has a code with zeros at a site they may not see", async () => {
  const f = await fixture();
  const hidden = await f.employee("0012");
  await f.world.t.run((ctx) =>
    ctx.db.patch(hidden, { warehouseId: f.world.warehouses.bravoA }),
  );
  const reader = await f.member("reader", "HR_ADMIN");
  await memberChanges(f.world).onlySites(reader.userId, [
    f.world.warehouses.alphaA,
  ]);
  expect(
    await f.previewFile(
      `employee_code,display_name,site_code,start_date\n12,Som,${f.siteCode},2026-12-01`,
      reader.subject,
    ),
  ).toMatchObject({ ready: true, errors: [], rows: [{ action: "CREATE" }] });
});

it("takes a downloaded list back whatever became of the supervisor and the site", async () => {
  const f = await fixture();
  const boss = await f.member("boss");
  await f.employee("B001", { userId: boss.userId });
  const worker = await f.employee("E002", { supervisorUserId: boss.userId });
  await memberChanges(f.world).suspend(boss.userId);
  await f.world.t.run((ctx) =>
    ctx.db.patch(f.world.warehouses.alphaA, { status: "INACTIVE" }),
  );
  const file = saved(
    await f.call(HR_USER, employeeBulk.exportEmployees, {
      requestId: hrRequestId(),
      includePersonal: true,
    }),
  ).content!;
  expect(file).toContain("B001");
  const preview = await f.previewFile(file);
  expect(preview).toMatchObject({ ready: true, errors: [] });
  expect(preview.rows.map(({ action }) => action)).toEqual([
    "SAME",
    "SAME",
    "SAME",
  ]);
  expect(await f.importFile(file)).toMatchObject({ updated: 0, unchanged: 3 });
  // Personal details have a form of their own, which asks neither.
  const phone = "employee_code,phone,supervisor_code\nE002,0812345678,B001";
  expect(await f.importFile(phone)).toMatchObject({ updated: 1 });
  expect(await f.employeeRow(worker)).toMatchObject({ version: 1 });
  // A change of the job meets the rules of saving a job, as in the form.
  expect(
    await f.previewFile("employee_code,display_name\nE002,New Name"),
  ).toMatchObject({ ready: false });
});

it("keeps a LINE ID whose first zero a spreadsheet dropped", async () => {
  const f = await fixture();
  const file = (id: string) => `employee_code,line_id\nE001,${id}`;
  await f.importFile(file("0812345678"));
  expect(await f.previewFile(file("812345678"))).toMatchObject({
    rows: [{ action: "SAME", fields: [] }],
  });
  expect(await f.previewFile(file("812345679"))).toMatchObject({
    rows: [{ action: "UPDATE", fields: ["line_id"] }],
  });
});

it("compares values as they are stored, so a second space is no change", async () => {
  const f = await fixture();
  const file =
    'employee_code,display_name,nickname,national_id\nE001,Employee  E001,"Som  O",0-1055-36000-01-1';
  expect(await f.previewFile(file)).toMatchObject({
    rows: [{ fields: ["nickname", "national_id"] }],
  });
  await f.importFile(file);
  expect(await f.importFile(file)).toMatchObject({ updated: 0, unchanged: 1 });
  expect(await f.employeeRow(f.staffId)).toMatchObject({ version: 1 });
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrEmployeeProfiles").collect()),
  ).toMatchObject([
    { version: 1, nickname: "Som O", nationalId: "0105536000011" },
  ]);
});

it("saves nothing of a part when somebody in it was changed after the preview", async () => {
  const f = await fixture();
  await f.employee("E002");
  const names = "employee_code,display_name\nE001,One\nE002,Two";
  const seen = (await f.previewFile(names)).rows;
  await f.importFile("employee_code,display_name\nE002,By a colleague");
  expect(await f.importFile(names, seen)).toMatchObject({
    written: false,
    error: { code: "EMPLOYEE_STALE", reason: "E002" },
  });
  expect(await f.employeeRow(f.staffId)).toMatchObject({
    displayName: "Employee E001",
    version: 1,
  });
  expect(await f.importFile(names)).toMatchObject({ updated: 2 });

  // The same for personal details, which have a version of their own.
  const phones = "employee_code,phone\nE001,0812345678";
  const before = (await f.previewFile(phones)).rows;
  expect(before).toMatchObject([{ profileVersion: 0 }]);
  await f.importFile("employee_code,phone\nE001,0899999999");
  expect(await f.importFile(phones, before)).toMatchObject({
    error: { code: "EMPLOYEE_STALE", reason: "E001" },
  });

  // And for a new person whom a colleague added meanwhile.
  const added = `employee_code,display_name,site_code,start_date\nN1,Som,${f.siteCode},2026-12-01`;
  const none = (await f.previewFile(added)).rows;
  expect(none).toMatchObject([{ action: "CREATE", version: 0 }]);
  await f.employee("N1");
  expect(await f.importFile(added, none)).toMatchObject({
    error: { code: "EMPLOYEE_STALE", reason: "N1" },
  });
});

it("says the same numbers when a request is sent again", async () => {
  const f = await fixture();
  const file = `employee_code,display_name,site_code,start_date\nE001,One,,\nN1,Som,${f.siteCode},2026-12-01`;
  const seen = (await f.previewFile(file)).rows;
  const requestId = hrRequestId();
  const first = await f.importFile(file, seen, requestId);
  expect(first).toMatchObject({ replayed: false, created: 1, updated: 1 });
  expect(await f.importFile(file, seen, requestId)).toEqual({
    ...(first as object),
    replayed: true,
  });

  const other = await f.employee("E002");
  const departmentId = await f.department("Packing");
  await f.world.t.run((ctx) => ctx.db.patch(other, { departmentId }));
  const change = {
    requestId: hrRequestId(),
    employees: [
      { id: f.staffId, expectedVersion: 2 },
      { id: other, expectedVersion: 1 },
    ],
    action: { kind: "ASSIGN" as const, departmentId },
  };
  for (const replayed of [false, true])
    expect(await f.call(HR_USER, employeeBulk.update, change)).toMatchObject({
      replayed,
      updated: 1,
    });
  // Who had it already keeps their version.
  expect(await f.employeeRow(other)).toMatchObject({ version: 1 });
});

it("exports a file the import accepts unchanged", async () => {
  const f = await fixture();
  const plain = saved(
    await f.call(HR_USER, employeeBulk.exportEmployees, {
      requestId: hrRequestId(),
      includePersonal: false,
    }),
  );
  expect(csvRecords(plain.content!)![0]).not.toContain("national_id");
  const full = saved(
    await f.call(HR_USER, employeeBulk.exportEmployees, {
      requestId: hrRequestId(),
      includePersonal: true,
    }),
  );
  expect(
    await f.call(HR_USER, employeeBulk.importPreview, { csv: full.content! }),
  ).toMatchObject({ ready: true, rows: [{ code: "E001", action: "SAME" }] });
});

it("moves selected employees together or not at all", async () => {
  const f = await fixture();
  const other = await f.employee("E002");
  const departmentId = await f.department("Packing");
  const move = (version: number) =>
    f.call(HR_USER, employeeBulk.update, {
      requestId: hrRequestId(),
      employees: [
        { id: f.staffId, expectedVersion: 1 },
        { id: other, expectedVersion: version },
      ],
      action: { kind: "ASSIGN", departmentId },
    });
  expect(await move(9)).toMatchObject({
    error: { code: "EMPLOYEE_STALE", reason: "E002" },
  });
  expect(await f.employeeRow(f.staffId)).not.toHaveProperty("departmentId");
  expect(await move(1)).toMatchObject({ updated: 2 });
  for (const id of [f.staffId, other])
    expect(await f.employeeRow(id)).toMatchObject({ departmentId, version: 2 });
});

it("applies a planned transfer on its date and an exit the day after", async () => {
  const f = await fixture();
  const departmentId = await f.department("Packing");
  const plan = (change: object, effectiveDate: string) =>
    f.call(HR_USER, lifecycleSchedules.plan, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      change: change as never,
      effectiveDate,
    });
  const transfer = { kind: "ASSIGNMENT", departmentId };
  expect(await plan(transfer, TODAY)).toMatchObject({
    error: { code: "CHANGE_NOT_FUTURE" },
  });
  const { documentId: transferId } = saved(await plan(transfer, "2026-12-20"));
  const leave = {
    kind: "OFFBOARD",
    separationType: "RESIGNATION",
    reason: "New job",
  };
  // Today is still a working day, so the exit waits for tomorrow.
  const { documentId: exitId } = saved(await plan(leave, TODAY));
  expect(await plan(leave, "2026-12-21")).toMatchObject({
    error: { code: "CHANGE_ALREADY_PLANNED" },
  });
  expect(await f.job("applyChange", { id: transferId })).toEqual({
    skipped: true,
  });
  vi.setSystemTime(Date.now() + DAY);
  expect(await f.job("applyChange", { id: transferId })).toEqual({
    applied: true,
  });
  expect(await f.job("applyChange", { id: exitId })).toEqual({ applied: true });
  // A second run of the job finds nothing left to do.
  expect(await f.job("applyChange", { id: exitId })).toEqual({ skipped: true });
  expect(await f.employeeRow(f.staffId)).toMatchObject({
    departmentId,
    status: "INACTIVE",
    separation: { type: "RESIGNATION", lastWorkingDate: TODAY },
  });
  expect(
    (await f.call(HR_USER, lifecycleSchedules.list, { status: "APPLIED" }))
      .items,
  ).toHaveLength(2);
});

it("does not apply a change whose planner lost HR access", async () => {
  const f = await fixture();
  const departmentId = await f.department("Packing");
  const { documentId } = saved(
    await f.call(HR_USER, lifecycleSchedules.plan, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      change: { kind: "ASSIGNMENT", departmentId },
      effectiveDate: "2026-12-20",
    }),
  );
  await f.world.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) => q.eq(q.field("userId"), f.world.userA))
      .first();
    await ctx.db.patch(membership!._id, { status: "REVOKED" } as never);
  });
  vi.setSystemTime(Date.now() + DAY);
  expect(await f.job("applyChange", { id: documentId })).toMatchObject({
    applied: false,
    code: "SCHEDULE_PLANNER_UNAVAILABLE",
  });
  expect(await f.employeeRow(f.staffId)).not.toHaveProperty("departmentId");
});

it("ends a leaver's HR roles after the grace days, never the membership", async () => {
  const f = await fixture();
  saved(
    await f.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      probationDays: 119,
      maleRetirementAge: 60,
      femaleRetirementAge: 55,
      socialSecurityAge: 60,
      noticeDays: 30,
      leaverAccessDays: 2,
      leaverAccessFrom: "2026-12-01",
      expectedVersion: 0,
    }),
  );
  await f.world.t.run((ctx) =>
    ctx.db.patch(f.staffId, {
      status: "INACTIVE",
      employmentEndDate: "2026-12-18",
      separation: {
        type: "RESIGNATION",
        lastWorkingDate: "2026-12-18",
        reason: "New job",
      },
    }),
  );
  await f.run("LEAVERS");
  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);
  vi.setSystemTime(Date.now() + 2 * DAY);
  await f.run("LEAVERS");
  expect(await f.rolesOf(f.staff.userId)).toEqual([]);
  expect(await f.employeeRow(f.staffId)).toMatchObject({
    userId: f.staff.userId,
  });
  expect(
    await f.world.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .filter((q) => q.eq(q.field("action"), "hr.access.leaverEnded"))
        .collect(),
    ),
  ).toMatchObject([
    { actorKind: "SYSTEM", changes: [{ field: "HR_EMPLOYEE", to: "false" }] },
  ]);
});

it("ends no one's HR access until HR sets a start date, and never past leavers or admins", async () => {
  const f = await fixture();
  const left = {
    status: "INACTIVE",
    employmentEndDate: "2026-12-10",
    separation: {
      type: "RESIGNATION",
      lastWorkingDate: "2026-12-10",
      reason: "New job",
    },
  };
  await f.world.t.run((ctx) => ctx.db.patch(f.staffId, left as never));
  // A record that only carries an end date was never offboarded through HR.
  const legacy = await f.member("legacy");
  await f.employee("E010", {
    userId: legacy.userId,
    status: "INACTIVE",
    employmentEndDate: "2025-03-31",
  });
  const admin = await f.member("admin", "HR_ADMIN");
  await f.employee("E011", { userId: admin.userId, ...left });
  const earlier = await f.member("earlier");
  await f.employee("E012", {
    userId: earlier.userId,
    ...left,
    separation: { ...left.separation, lastWorkingDate: "2026-11-30" },
  });

  // Without a saved policy, or with one that leaves the date out, the job
  // does nothing.
  await f.run("LEAVERS");
  const policy = {
    probationDays: 119,
    maleRetirementAge: 60,
    femaleRetirementAge: 55,
    socialSecurityAge: 60,
    noticeDays: 30,
    leaverAccessDays: 0,
  };
  saved(
    await f.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      ...policy,
      expectedVersion: 0,
    }),
  );
  await f.run("LEAVERS");
  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);

  saved(
    await f.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      ...policy,
      leaverAccessFrom: "2026-12-01",
      expectedVersion: 1,
    }),
  );
  await f.run("LEAVERS");
  expect(await f.rolesOf(f.staff.userId)).toEqual([]);
  expect(await f.rolesOf(legacy.userId)).toEqual(["HR_EMPLOYEE"]);
  expect(await f.rolesOf(admin.userId)).toEqual(["HR_ADMIN"]);
  expect(await f.rolesOf(earlier.userId)).toEqual(["HR_EMPLOYEE"]);
});

it("takes no access once the leavers switch is off again", async () => {
  const f = await fixture();
  const policy = {
    probationDays: 119,
    maleRetirementAge: 60,
    femaleRetirementAge: 55,
    socialSecurityAge: 60,
    noticeDays: 30,
    leaverAccessDays: 0,
  };
  await f.world.t.run((ctx) =>
    ctx.db.patch(f.staffId, {
      status: "INACTIVE",
      employmentEndDate: "2026-12-10",
      separation: {
        type: "RESIGNATION",
        lastWorkingDate: "2026-12-10",
        reason: "New job",
      },
    }),
  );
  saved(
    await f.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      ...policy,
      leaverAccessFrom: "2026-12-01",
      expectedVersion: 0,
    }),
  );
  // Off is the settings page leaving the date out.
  saved(
    await f.call(HR_USER, peoplePolicy.save, {
      requestId: hrRequestId(),
      ...policy,
      expectedVersion: 1,
    }),
  );

  await f.run("LEAVERS");

  expect(await f.rolesOf(f.staff.userId)).toEqual(["HR_EMPLOYEE"]);
  expect(await f.call(HR_USER, peoplePolicy.get, {})).toMatchObject({
    leaverAccessFrom: null,
    version: 2,
  });
});

it("lists probation and retirement that fall due", async () => {
  const f = await fixture();
  const starter = await f.employee("E002", {
    employmentStartDate: "2026-09-15",
  });
  const older = await f.employee("E003");
  await f.insert("hrEmployeeProfiles", {
    employeeId: older,
    gender: "MALE",
    birthDate: "1967-01-10",
    ...f.audit,
  });
  const due = async (kind: "PROBATION" | "RETIREMENT") =>
    ready(await f.call(HR_USER, peoplePolicy.due, { kind, today: TODAY }))
      .items;
  // Long-serving staff without a probation date are not listed.
  expect(await due("PROBATION")).toMatchObject([
    { employeeId: starter, dueDate: "2027-01-11", dateSaved: false },
  ]);
  expect(await due("RETIREMENT")).toMatchObject([
    { employeeId: older, dueDate: "2027-01-10", overdue: false },
  ]);
});

it("shares a document with its owner only when HR allows it", async () => {
  const f = await fixture();
  const other = await f.member("other");
  await f.employee("E002", { userId: other.userId });
  const save = (title: string, visibleToEmployee: boolean, fields = {}) =>
    f.call(HR_USER, employeeDocuments.save, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      type: "WORK_PERMIT",
      title,
      issuedDate: "2026-01-10",
      expiresDate: "2027-01-10",
      attachmentIds: [],
      visibleToEmployee,
      expectedVersion: 0,
      ...fields,
    });
  expect(
    await save("Permit", true, { expiresDate: "2025-01-01" }),
  ).toMatchObject({ error: { code: "DATE_RANGE_INVALID" } });
  saved(await save("Permit", true));
  saved(await save("Background check", false));
  const mine = async (subject: string) =>
    ready(await f.call(subject, employeeDocuments.mine, {})).items;
  expect(await mine(f.staff.subject)).toMatchObject([{ title: "Permit" }]);
  expect(await mine(other.subject)).toEqual([]);
  expect(
    (
      await f.call(HR_USER, employeeDocuments.expiring, {
        until: "2027-01-31",
      })
    ).items,
  ).toHaveLength(2);
  // The daily job warns once per expiry date.
  await f.run("DOCUMENTS");
  await f.run("DOCUMENTS");
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrNotifications").collect()),
  ).toMatchObject([{ event: "DOCUMENT_EXPIRING", title: "Permit" }]);
});

it("stops opening a file once HR takes it off the document", async () => {
  const f = await fixture();
  const attachmentId = await f.world.t.run((ctx) =>
    ctx.db.insert("hrAttachments", {
      orgId: f.world.orgA,
      objectKey: "k",
      fileName: "permit.pdf",
      contentType: "application/pdf",
      size: 10,
      purpose: "EMPLOYEE_DOCUMENT",
      uploadedByUserId: f.world.userA,
      createdAt: 0,
    }),
  );
  const fields = {
    employeeId: f.staffId,
    type: "WORK_PERMIT" as const,
    title: "Permit",
    issuedDate: "2026-01-10",
    expiresDate: "2027-01-10",
    visibleToEmployee: true,
  };
  const { documentId } = saved(
    await f.call(HR_USER, employeeDocuments.save, {
      requestId: hrRequestId(),
      ...fields,
      attachmentIds: [attachmentId],
      expectedVersion: 0,
    }),
  );
  // The test deployment has no file storage, so a file that passes the
  // checks fails when it is signed.
  const open = () =>
    f
      .call(f.staff.subject, employeeDocuments.openOwnFile, {
        documentId: documentId as Id<"hrEmployeeDocuments">,
        attachmentId,
      })
      .catch(() => "SIGNING");
  expect(await open()).toBe("SIGNING");
  saved(
    await f.call(HR_USER, employeeDocuments.save, {
      requestId: hrRequestId(),
      ...fields,
      documentId: documentId as Id<"hrEmployeeDocuments">,
      attachmentIds: [],
      expectedVersion: 1,
    }),
  );
  expect(await open()).toMatchObject({ error: { code: "NOT_FOUND" } });
});

it("issues a numbered warning the employee can acknowledge but not change", async () => {
  const f = await fixture();
  const other = await f.member("other");
  await f.employee("E002", { userId: other.userId });
  const issue = (fields: object = {}) =>
    f.call(HR_USER, warnings.issue, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      level: "WRITTEN",
      incidentDate: "2026-12-18",
      subject: "Late three times",
      details: "Arrived after 09:00 on three days.",
      witness: "Shift lead",
      attachmentIds: [],
      penalty: { from: "2026-12-01", to: "2026-12-18", points: 3 },
      ...fields,
    });
  expect(await issue({ incidentDate: "2026-12-20" })).toMatchObject({
    error: { code: "DATE_INVALID" },
  });
  expect(await issue({ level: "SUSPENSION" })).toMatchObject({
    error: { code: "SUSPENSION_DATES_REQUIRED" },
  });
  const first = saved(await issue());
  expect(first.number).toBe("WL-202612-0001");
  const warningId = first.documentId as Id<"hrWarningLetters">;
  const second = saved(await issue({ level: "VERBAL" }));
  expect(second.number).toBe("WL-202612-0002");

  const letters = ready(await f.call(f.staff.subject, warnings.mine, {})).items;
  expect(letters).toHaveLength(2);
  expect(letters[0]).not.toHaveProperty("penalty");
  const acknowledge = (subject: string) =>
    f.call(subject, warnings.acknowledge, {
      requestId: hrRequestId(),
      warningId,
      expectedVersion: 1,
      statement: "The bus was late.",
    });
  expect(await acknowledge(other.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  saved(await acknowledge(f.staff.subject));
  expect(
    ready(await f.call(HR_USER, warnings.detail, { warningId })),
  ).toMatchObject({
    status: "ACKNOWLEDGED",
    employeeStatement: "The bus was late.",
    validUntil: "2027-12-17",
    penalty: { points: 3 },
    // A letter written later the same day is not an earlier warning.
    earlier: [],
  });
  // Nor is one written after the offence: both offences came first.
  expect(
    ready(
      await f.call(HR_USER, warnings.detail, {
        warningId: second.documentId as Id<"hrWarningLetters">,
      }),
    ),
  ).toMatchObject({ earlier: [] });
  const third = saved(
    await issue({ level: "VERBAL", incidentDate: TODAY, penalty: undefined }),
  );
  expect(
    ready(
      await f.call(HR_USER, warnings.detail, {
        warningId: third.documentId as Id<"hrWarningLetters">,
      }),
    )
      .earlier.map((item: { number: string }) => item.number)
      .sort(),
  ).toEqual(["WL-202612-0001", "WL-202612-0002"]);
  saved(
    await f.call(HR_USER, warnings.cancel, {
      requestId: hrRequestId(),
      warningId,
      expectedVersion: 2,
      reason: "Wrong person",
    }),
  );
  expect(
    ready(
      await f.call(HR_USER, peopleReports.report, {
        report: "WARNINGS",
        from: TODAY,
        to: TODAY,
      }),
    ).rows,
  ).toMatchObject([
    { number: "WL-202612-0001", status: "CANCELLED", acknowledged: "YES" },
    { number: "WL-202612-0002", status: "ISSUED", acknowledged: "NO" },
    { number: "WL-202612-0003", status: "ISSUED", acknowledged: "NO" },
  ]);
});
