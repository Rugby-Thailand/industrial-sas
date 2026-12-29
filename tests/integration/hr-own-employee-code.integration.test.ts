/**
 * Payslip imports and employee files find a record by its employee code. A
 * person who manages employees must not move a colleague's code to the record
 * their own account opens, unless nobody else could do it for them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as employeeBulk from "../../convex/hr/employeeBulk";
import * as payslips from "../../convex/hr/payslips";
import { assignmentChangeFields } from "../../convex/hr/schema/people";
import * as setup from "../../convex/hr/setup";
import { PAYSLIP_CSV_HEADER } from "../../convex/model/hr/payslip";
import { POLICY_PRESET, thailandDefaults } from "../../convex/model/hr/policy";
import { HR_USER, hrRequestId, hrWorld, saved } from "../fixtures/hr-backend";
import { payslipPdf } from "../fixtures/payslip-pdf";

const NOW = Date.UTC(2026, 9, 12, 3);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.stubEnv("HR_PAYSLIP_PRIVATE_STORAGE_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** The fixture administrator is E2; `peer` is E1 and may manage employees too. */
async function people(peerRole = "HR_ADMIN") {
  const hr = await hrWorld({
    "hr/employeeBulk": employeeBulk,
    "hr/payslips": payslips,
    "hr/setup": setup,
  });
  const { world, call } = hr;
  const peer = await hr.member("peer", peerRole);
  const peerId = await hr.employee("E1", { userId: peer.userId });
  const ownId = await hr.employee("E2", { userId: world.userA });
  const read = (id: Id<"hrEmployees">) =>
    world.t.run((ctx) => ctx.db.get(id)) as Promise<Doc<"hrEmployees">>;
  /** The full record with some fields replaced, as the form sends it. */
  const save = async (
    id: Id<"hrEmployees">,
    changes: Parameters<typeof draftOf>[1],
    subject = HR_USER,
  ) =>
    await call(subject, setup.saveEmployee, {
      requestId: hrRequestId(),
      ...draftOf(await read(id), changes),
    });
  const create = async (code: string, userId?: Id<"users">) =>
    await call(HR_USER, setup.saveEmployee, {
      requestId: hrRequestId(),
      warehouseId: world.warehouses.alphaA,
      code,
      displayName: "New record",
      employmentStartDate: "2026-01-01",
      status: "ACTIVE",
      ...(userId && { userId }),
    });
  return { ...hr, peer, peerId, ownId, read, save, create };
}

const draftOf = (
  stored: Doc<"hrEmployees">,
  {
    userId,
    ...changes
  }: {
    readonly code?: string;
    readonly displayName?: string;
    /** Null takes the account off the record. */
    readonly userId?: Id<"users"> | null;
  },
) => {
  const linked = userId === undefined ? stored.userId : userId;
  return {
    employeeId: stored._id,
    expectedVersion: stored.version,
    warehouseId: stored.warehouseId,
    code: stored.code,
    displayName: stored.displayName,
    employmentStartDate: stored.employmentStartDate,
    status: stored.status,
    ...(linked && { userId: linked }),
    ...changes,
  };
};

const refused = (code: string, field: string) => ({
  written: false,
  error: { code, field },
});

describe("the employee code of one's own record", () => {
  it("stays while somebody else manages employees too, so an import cannot reach it", async () => {
    const f = await people();
    saved(await f.save(f.peerId, { code: "TMP" }));
    for (const code of ["E1", " e1 ", "E3"])
      expect(await f.save(f.ownId, { code })).toMatchObject(
        refused("EMPLOYEE_OWN_CODE_NOT_ALONE", "code"),
      );
    expect(await f.read(f.ownId)).toMatchObject({ code: "E2", version: 1 });

    // Anything else in it, and the code in another spelling, still saves.
    saved(await f.save(f.ownId, { code: " e2 ", displayName: "Renamed" }));
    // The other manager may change it.
    saved(await f.save(f.ownId, { code: "E3" }, f.peer.subject));
  });

  it("cannot be taken over by a new record linked to oneself", async () => {
    const f = await people();
    saved(await f.save(f.ownId, { userId: null }));
    saved(await f.save(f.peerId, { code: "TMP" }));
    expect(await f.create("E1", f.world.userA)).toMatchObject(
      refused("EMPLOYEE_SELF_LINK_NOT_ALONE", "userId"),
    );
    // Without the link it is an ordinary new record, and linking it later is
    // refused as for any other record.
    const id = saved(await f.create("E1")).documentId as Id<"hrEmployees">;
    expect(await f.save(id, { userId: f.world.userA })).toMatchObject(
      refused("EMPLOYEE_SELF_LINK_NOT_ALONE", "userId"),
    );
    // Neither is the freed record of one's own given the code and taken back.
    saved(await f.save(id, { code: "E4" }));
    saved(await f.save(f.ownId, { code: "E1" }));
    expect(await f.save(f.ownId, { userId: f.world.userA })).toMatchObject(
      refused("EMPLOYEE_SELF_LINK_NOT_ALONE", "userId"),
    );
  });

  it("keeps the colleague's imported payslip out of one's own list", async () => {
    const f = await people();
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrPolicyVersions", {
        orgId: f.world.orgA,
        capability: "PAYSLIPS",
        config: { ...thailandDefaults(), requireFileHash: false },
        effectiveDate: "2026-10-01",
        version: 1,
        draftVersion: 1,
        preset: POLICY_PRESET,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: NOW,
        activatedByUserId: f.world.userA,
      }),
    );
    saved(await f.save(f.peerId, { code: "TMP" }));
    await f.save(f.ownId, { code: "E1" });
    const staged = await f.call(f.peer.subject, payslips.stage, {
      requestId: hrRequestId(),
      from: "2026-10-01",
      to: "2026-10-31",
      sourceName: "Payroll.csv",
      sourceConfirmed: true,
      csv: `${PAYSLIP_CSV_HEADER}\nE1,2026-10-01,2026-10-31,2026-10-30,30000.00,1000.00,29000.00`,
      documents: [{ employeeCode: "E1", base64: btoa(payslipPdf("E1")) }],
    });
    // Nobody has the code any more, so the import says so and stops.
    expect(staged).toMatchObject({
      written: false,
      error: { code: "PAYSLIP_EMPLOYEE_UNKNOWN" },
    });
  });

  it("may be changed by the only person who manages employees, and is recorded", async () => {
    const f = await people("HR_EMPLOYEE");
    saved(await f.save(f.ownId, { code: "E9" }));
    saved(await f.save(f.ownId, { userId: null }));
    const id = saved(await f.create("E5", f.world.userA))
      .documentId as Id<"hrEmployees">;
    const history = async (employeeId: Id<"hrEmployees">) =>
      (
        await f.world.t.run((ctx) =>
          ctx.db
            .query("auditEvents")
            .filter((q) => q.eq(q.field("entityId"), employeeId))
            .collect(),
        )
      ).flatMap((event) => event.changes ?? []);
    expect(await history(f.ownId)).toContainEqual(
      expect.objectContaining({ field: "code", from: '"E2"', to: '"E9"' }),
    );
    expect(await history(id)).toContainEqual(
      expect.objectContaining({
        field: "userId",
        to: JSON.stringify(f.world.userA),
      }),
    );
  });
});

describe("the other commands that save employee records", () => {
  it("change neither the code nor the linked account", async () => {
    // Selected records and planned changes send these fields and no others.
    for (const field of ["code", "userId"])
      expect(Object.keys(assignmentChangeFields)).not.toContain(field);

    // A file finds the record by its code, or makes one without an account.
    const f = await people();
    saved(await f.save(f.peerId, { code: "TMP" }));
    saved(
      await f.call(HR_USER, employeeBulk.importEmployees, {
        requestId: hrRequestId(),
        csv: [
          "employee_code,display_name,site_code,start_date",
          "E2,Renamed by file,,",
          `E1,New by file,${await siteCode(f)},2026-01-01`,
        ].join("\n"),
        seen: [
          { code: "E2", version: 1 },
          { code: "E1", version: 0 },
        ],
      }),
    );
    const linked = await f.world.t.run((ctx) =>
      ctx.db
        .query("hrEmployees")
        .filter((q) => q.eq(q.field("userId"), f.world.userA))
        .collect(),
    );
    expect(linked.map(({ code }) => code)).toEqual(["E2"]);
  });
});

const siteCode = (f: Awaited<ReturnType<typeof people>>) =>
  f.world.t.run(
    async (ctx) => (await ctx.db.get(f.world.warehouses.alphaA))!.code,
  );
