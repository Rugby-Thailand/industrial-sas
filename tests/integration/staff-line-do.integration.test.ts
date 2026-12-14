import { describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  ADMIN,
  LINE_A,
  LINE_B,
  MEMBER_B,
  fixture,
  type Fixture,
} from "./staff-line-fixture";

/*
 * PR 7 · Do: action buttons → confirm card → the web's own mutation through
 * runAsMember. Only LINE's HTTP API is mocked; every handler is real.
 */

const SCHEDULE = {
  workDays: [1, 2, 3, 4, 5],
  startTime: "08:30",
  endTime: "17:30",
  endsNextDay: false,
  breakMinutes: 60,
};
const LEAVE_DATE = "2026-12-02";
const CORRECTION_DATE = "2026-11-27";
let seq = 0;
const rid = () => `staff-line-do-${++seq}`;

async function written(
  f: Fixture,
  identity: { subject: string; org_id: string },
  run: (t: ReturnType<Fixture["t"]["withIdentity"]>) => Promise<unknown>,
) {
  const outcome = (await run(f.t.withIdentity(identity))) as {
    ok: boolean;
    value: { written?: boolean; documentId?: string; previewHash?: string };
  };
  expect(outcome, JSON.stringify(outcome)).toMatchObject({ ok: true });
  if ("written" in outcome.value)
    expect(outcome.value.written, JSON.stringify(outcome)).toBe(true);
  return outcome.value;
}

interface World {
  f: Fixture;
  requestId: Id<"procurementRequests">;
  leaveId: string;
  correctionId: string;
  employeeB: string;
  announcementId: Id<"hrAnnouncements">;
}

async function world(): Promise<World> {
  const f = await fixture();
  await f.t.mutation(internal.procurement.provision.enableForOrganization, {
    orgId: f.world.orgA,
    policyOwnerUserId: f.world.userA,
  });
  await f.linkA();
  await f.bindDirectly(LINE_B, f.membershipB);
  const { world: w, t } = f;
  const orgId = w.orgA,
    warehouseId = w.warehouses.alphaA;
  const stamps = {
    createdAt: 1,
    updatedAt: 1,
    createdByUserId: w.userA,
    updatedByUserId: w.userA,
  };
  const requestId = await t.run(async (ctx) => {
    await ctx.db.patch("users", w.userA, { preferredLocale: "en" });
    await ctx.db.patch("memberships", f.membershipA, { scopeMode: "ORG_WIDE" });
    await ctx.db.insert("membershipRoles", {
      orgId,
      membershipId: f.membershipB,
      roleId: f.auth.rolesA.get("HR_EMPLOYEE")!,
      grantedAt: 0,
    });
    // A purchase request someone else raised, routed to the admin.
    const requester = await ctx.db.insert("users", {
      clerkUserId: "requester",
      displayName: "Nattaya",
      status: "ACTIVE",
    });
    const requestId = await ctx.db.insert("procurementRequests", {
      orgId,
      number: "PR-000042",
      sequence: 42,
      revision: 1,
      version: 2,
      status: "SUBMITTED",
      title: "Steel sheet",
      department: "Packing",
      departmentKey: "packing",
      category: "Supplies",
      categoryKey: "supplies",
      currency: "THB",
      destinationWarehouseId: warehouseId,
      destination: "Alpha",
      lines: [],
      nextLineNumber: 1,
      totalMinor: 1840000,
      requesterUserId: requester,
      preparerUserId: requester,
      editorUserIds: [requester],
      createdByUserId: requester,
      updatedByUserId: requester,
      createdAt: 1,
      updatedAt: 2,
      route: {
        policyVersion: 1,
        matchedBy: "POLICY_OWNER",
        approverUserIds: [w.userA],
      },
    });
    await ctx.db.insert("procurementApprovalAssignments", {
      orgId,
      requestId,
      revision: 1,
      approverUserId: w.userA,
      state: "OPEN",
      assignedAt: 2,
    });
    for (const date of [
      "2026-01-01",
      "2026-01-02",
      "2026-02-02",
      "2026-03-02",
      "2026-04-06",
      "2026-04-13",
      "2026-04-14",
      "2026-04-15",
      "2026-05-01",
      "2026-05-04",
      "2026-06-03",
      "2026-07-28",
      "2026-08-12",
    ])
      await ctx.db.insert("hrHolidays", {
        orgId,
        warehouseId,
        date,
        name: "Company holiday",
        createdAt: 1,
        createdByUserId: w.userA,
      });
    return requestId;
  });

  // Member B works for the admin; leave and a time correction go through the web.
  const employee = await written(f, ADMIN, (t) =>
    t.mutation(api.hr.setup.saveEmployee, {
      requestId: rid(),
      warehouseId,
      code: "TEAM",
      displayName: "Team member",
      userId: f.b.userId,
      supervisorUserId: w.userA,
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      schedule: SCHEDULE,
    }),
  );
  await written(f, ADMIN, (t) =>
    t.mutation(api.hr.policies.saveDraft, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 0,
      effectiveDate: "2026-11-30",
      config: thailandDefaults(),
    }),
  );
  for (const [type, granted] of [
    ["ANNUAL", 6],
    ["SICK", 30],
    ["PERSONAL", 3],
    ["MILITARY", 60],
  ] as const)
    await written(f, ADMIN, (t) =>
      t.mutation(api.hr.policies.reconcileOpening, {
        requestId: rid(),
        employeeId: employee.documentId!,
        type,
        asOf: "2026-11-30",
        granted,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        sourceReference: "Signed HR source register",
        expectedVersion: 0,
      }),
    );
  await written(f, ADMIN, (t) =>
    t.mutation(api.hr.policies.activate, {
      requestId: rid(),
      capability: "LEAVE",
      expectedVersion: 1,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    }),
  );
  const draft = {
    type: "ANNUAL" as const,
    from: LEAVE_DATE,
    to: LEAVE_DATE,
    reason: "Family day",
  };
  const preview = await written(f, MEMBER_B, (t) =>
    t.query(api.hr.leave.preview, draft),
  );
  const leave = await written(f, MEMBER_B, (t) =>
    t.mutation(api.hr.leave.submit, {
      requestId: rid(),
      expectedPreviewHash: preview.previewHash!,
      ...draft,
    }),
  );
  const correction = await written(f, MEMBER_B, (t) =>
    t.mutation(api.hr.self.submitCorrection, {
      requestId: rid(),
      businessDate: CORRECTION_DATE,
      start: { minute: 510, nextDay: false },
      end: { minute: 1050, nextDay: false },
      reason: "Forgot to clock a completed shift",
    }),
  );
  for (const value of [leave, correction]) expect(value.written).toBe(true);
  // Added after the leave policy is active, which would need its setup too.
  const announcementId = await t.run(async (ctx) => {
    // The admin's own employee record and an announcement to acknowledge.
    const own = await ctx.db.insert("hrEmployees", {
      orgId,
      warehouseId,
      userId: w.userA,
      code: "OWN",
      displayName: "Own",
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    const announcementId = await ctx.db.insert("hrAnnouncements", {
      orgId,
      title: "Safety rules",
      body: "Read me",
      pinned: false,
      audience: { mode: "ORGANIZATION", warehouseIds: [] },
      acknowledgmentRequired: true,
      status: "PUBLISHED",
      version: 1,
      publishedAt: 1,
      publishedVersion: 1,
      ...stamps,
    });
    await ctx.db.insert("hrAnnouncementRecipients", {
      orgId,
      announcementId,
      employeeId: own,
      employeeName: "Own",
      employeeCode: "OWN",
      contentVersion: 1,
      pinned: false,
      publishedAt: 1,
      warehouseId,
    });
    return announcementId;
  });
  return {
    f,
    requestId,
    leaveId: leave.documentId!,
    correctionId: correction.documentId!,
    employeeB: employee.documentId!,
    announcementId,
  };
}

const lastReply = (f: Fixture) => JSON.stringify(f.line.replies.at(-1));
async function tap(f: Fixture, data: string, line = LINE_A) {
  const before = f.line.replies.length;
  await f.post([f.postback(line, data)]);
  expect(f.line.replies.length, data).toBe(before + 1);
  return lastReply(f);
}
async function type(f: Fixture, text: string) {
  const before = f.line.replies.length;
  await f.post([f.text(LINE_A, text)]);
  expect(f.line.replies.length).toBe(before + 1);
  return lastReply(f);
}
const confirmOf = (body: string) => /"data":"(confirm=[^"]+)"/.exec(body)![1]!;
const cancelOf = (body: string) => /"data":"(cancel=[^"]+)"/.exec(body)![1]!;
const pr = (w: World) =>
  w.f.t.run((ctx) => ctx.db.get("procurementRequests", w.requestId));
const tokens = (f: Fixture) =>
  f.t.run((ctx) => ctx.db.query("chatConfirmTokens").collect());
const lineAudits = (f: Fixture, action: string) =>
  f.t.run(async (ctx) =>
    (await ctx.db.query("auditEvents").collect()).filter(
      (row) =>
        row.action === action && row.outcome === "ALLOWED" && row.channel,
    ),
  );

/** OpenRouter classifies every typed question as this intent. */
function classifyAs(intent: Record<string, unknown>) {
  vi.stubEnv("OPENROUTER_API_KEY", "mock");
  vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
  const line = fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) =>
      url.startsWith("https://openrouter.ai/")
        ? Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    topic: "purchaseApprovals",
                    tool: "waiting.approvals",
                    choices: [],
                    date: false,
                    ...intent,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 8, completion_tokens: 4, cost: 0.001 },
          })
        : line(url, init),
    ),
  );
}

describe("Staff LINE Do", () => {
  it("approves a purchase request from the approvals list, once, via LINE", async () => {
    const w = await world();
    const { f } = w;
    const list = await tap(f, "ask=waiting.approvals");
    expect(list).toContain(`do=pr.approve:${w.requestId}`);
    expect(list).toContain(`do=pr.reject:${w.requestId}`);
    expect(list).toContain('"inputOption":"openKeyboard"');
    expect(list).toContain('"fillInText":"Reason: "');
    // Leave and corrections waiting for the same person carry their buttons too.
    expect(list).toContain(`do=leave.approve:${w.leaveId}`);
    expect(list).toContain(
      `do=correction.certify:${w.employeeB}~${CORRECTION_DATE}`,
    );

    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    expect(card).toContain("Confirm to save");
    expect(card).toContain("Approve PR-000042?");
    expect(card).toContain("THB 18,400.00");
    const [row] = await tokens(f);
    // Only what the action needs; never message text.
    expect(row).toMatchObject({
      action: "pr.approve",
      recordId: w.requestId,
      revision: 1,
      version: 2,
    });
    expect(row!.reason).toBeUndefined();

    const done = await tap(f, confirmOf(card));
    expect(done).toContain("Approved");
    expect(done).toContain("History: Fixture A, via LINE");
    expect((await pr(w))!.status).toBe("APPROVED");
    const decisions = await f.t.run((ctx) =>
      ctx.db.query("procurementRequestDecisions").collect(),
    );
    expect(decisions).toMatchObject([
      { outcome: "APPROVED", channel: "LINE", actorUserId: f.world.userA },
    ]);
    const detail = await f.t
      .withIdentity(ADMIN)
      .query(api.procurement.approvals.getAssigned, {
        purchaseRequestId: w.requestId,
      });
    expect(JSON.stringify(detail)).toContain('"channel":"LINE"');

    // Double tap: the card was used.
    expect(await tap(f, confirmOf(card))).toContain(
      "This card is no longer active",
    );
    expect(
      await f.t.run((ctx) =>
        ctx.db.query("procurementRequestDecisions").collect(),
      ),
    ).toHaveLength(1);
    expect(JSON.stringify(await f.work())).not.toMatch(/confirm=|Reason/);
  });

  it("never stores a card's token, only its hash", async () => {
    const w = await world();
    const { f } = w;
    // What the work rows hold while each reply is sent.
    const line = fetch;
    let stored = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        if (String(input).endsWith("/v2/bot/message/reply"))
          stored = JSON.stringify(await f.work());
        return line(input, init);
      }),
    );
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    const token = confirmOf(card).slice("confirm=".length);
    expect(stored).toContain("Approve PR-000042?");
    expect(stored).not.toContain(token);
    expect(JSON.stringify(await tokens(f))).not.toContain(token);

    // The Confirm tap waits for its run holding the token's hash.
    await f.deliver([f.postback(LINE_A, confirmOf(card))]);
    expect(JSON.stringify(await f.work())).not.toContain(token);
    expect((await f.work()).at(-1)!.act).toMatch(/^confirm=#[0-9a-f]{64}$/);
    await f.drain();
    expect(lastReply(f)).toContain("Approved");
  });

  it("approves a leave request and the history shows via LINE", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=leave.approve:${w.leaveId}`);
    expect(card).toContain("Approve leave for Team member?");
    expect(await tap(f, confirmOf(card))).toContain("via LINE");
    const leave = await f.t.run((ctx) =>
      ctx.db.get("hrLeaveRequests", w.leaveId as Id<"hrLeaveRequests">),
    );
    expect(leave!.status).toBe("APPROVED");
    expect(await lineAudits(f, "hr.leave.decide")).toMatchObject([
      { channel: "LINE", actorUserId: f.world.userA },
    ]);
  });

  it("requires a typed reason to return a leave request", async () => {
    const w = await world();
    const { f } = w;
    // The keyboard opens with "Reason: " and the reply asks for it.
    const prompt = await tap(f, `do=leave.return:${w.leaveId}`);
    expect(prompt).toContain(
      "Type the reason for returning leave for Team member",
    );
    expect(prompt).not.toContain("confirm=");
    expect(await type(f, "Reason: ")).toContain("A reason is required");
    const card = await type(f, "Reason: Short staffed that week");
    expect(card).toContain("Return leave for Team member?");
    expect(card).toContain("Reason: Short staffed that week");
    expect(await tap(f, confirmOf(card))).toContain("Returned");
    const leave = await f.t.run((ctx) =>
      ctx.db.get("hrLeaveRequests", w.leaveId as Id<"hrLeaveRequests">),
    );
    expect(leave).toMatchObject({ status: "RETURNED" });
    expect(leave!.history.at(-1)).toMatchObject({
      reason: "Short staffed that week",
    });
    expect(await tokens(f)).toEqual([]);
  });

  it("certifies a time correction and acknowledges an announcement", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(
      f,
      `do=correction.certify:${w.employeeB}~${CORRECTION_DATE}`,
    );
    expect(card).toContain("Certify time correction for Team member?");
    expect(await tap(f, confirmOf(card))).toContain("Certified");
    const correction = await f.t.run((ctx) =>
      ctx.db.get(
        "hrCorrectionRequests",
        w.correctionId as Id<"hrCorrectionRequests">,
      ),
    );
    expect(correction!.status).not.toBe("PENDING");
    expect(await lineAudits(f, "hr.correction.decide")).toHaveLength(1);

    const news = await tap(f, "ask=myHr.announcements");
    expect(news).toContain(`do=announcement.acknowledge:${w.announcementId}`);
    const ack = await tap(f, `do=announcement.acknowledge:${w.announcementId}`);
    expect(await tap(f, confirmOf(ack))).toContain("Acknowledged");
    expect(await lineAudits(f, "hr.announcements.recordReceipt")).toHaveLength(
      1,
    );
    const [receipt] = await f.t.run((ctx) =>
      ctx.db.query("hrAnnouncementRecipients").collect(),
    );
    expect(receipt!.acknowledgedAt).toBeDefined();
  });

  it("rejects a purchase request with the reason on the card", async () => {
    const w = await world();
    const { f } = w;
    expect(await tap(f, `do=pr.reject:${w.requestId}`)).toContain(
      "Type the reason for rejecting PR-000042",
    );
    const card = await type(f, "Reason: Over budget");
    expect(card).toContain("Reject PR-000042?");
    expect(card).toContain("Reason: Over budget");
    expect(await tap(f, confirmOf(card))).toContain("Rejected");
    expect(
      await f.t.run((ctx) =>
        ctx.db.query("procurementRequestDecisions").collect(),
      ),
    ).toMatchObject([
      { outcome: "REJECTED", reason: "Over budget", channel: "LINE" },
    ]);
  });

  it("gives a typed reason to the latest Return tap, whichever runs last", async () => {
    const w = await world();
    const { f } = w;
    await f.deliver([f.postback(LINE_A, `do=leave.return:${w.leaveId}`)]);
    await f.deliver([f.postback(LINE_A, `do=pr.return:${w.requestId}`)]);
    // The later tap's reply runs first; the earlier one's runs after it.
    const later = (await f.work()).at(-1)!;
    expect(later.act).toBe(`do=pr.return:${w.requestId}`);
    await f.t.action(internal.staffLine.worker.deliver, {
      orgId: f.world.orgA,
      workId: later._id,
    });
    await f.drain();
    const card = await type(f, "Reason: Wrong quantity");
    expect(card).toContain("Return PR-000042?");
    expect(await tap(f, confirmOf(card))).toContain("Returned");
    expect((await pr(w))!.status).toBe("RETURNED");
  });

  it("waits for no reason when the Return tap has no right", async () => {
    const w = await world();
    const { f } = w;
    await f.t.run(async (ctx) => {
      const roleId = f.auth.rolesA.get("ORG_ADMIN")!;
      await ctx.db.patch("roles", roleId, { seeded: false });
      await ctx.db.insert("roleChatLevels", {
        orgId: f.world.orgA,
        roleId,
        topic: "purchaseApprovals",
        level: "ask",
      });
    });
    expect(await tap(f, `do=pr.return:${w.requestId}`)).toContain("No access");
    expect(await tokens(f)).toEqual([]);
  });

  it("names the action alone when the record is gone", async () => {
    const w = await world();
    const missing = await tap(w.f, "do=pr.approve:gone1");
    expect(missing).toContain(`"text":"Can't approve"`);
    expect(await tokens(w.f)).toEqual([]);
  });

  it("cancels, and a cancelled card can't be confirmed", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    expect(await tap(f, cancelOf(card))).toContain("Nothing was saved.");
    expect(await tap(f, confirmOf(card))).toContain("no longer active");
    expect((await pr(w))!.status).toBe("SUBMITTED");
  });

  it("refuses a late tap after 10 minutes", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    await f.step(10 * 60_000 + 1);
    expect(await tokens(f)).toEqual([]);
    expect(await tap(f, confirmOf(card))).toContain("no longer active");
    expect((await pr(w))!.status).toBe("SUBMITTED");
  });

  it("refuses a forwarded card tapped from another LINE", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    // Member B reads Thai: "This card is no longer active".
    expect(await tap(f, confirmOf(card), LINE_B)).toContain(
      "การ์ดนี้หมดอายุแล้ว",
    );
    expect((await pr(w))!.status).toBe("SUBMITTED");
    // The card still works for the person it was shown to.
    expect(await tap(f, confirmOf(card))).toContain("via LINE");
  });

  it("shows Changed since and a fresh card when the record changed", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    await f.t.run((ctx) =>
      ctx.db.patch("procurementRequests", w.requestId, {
        version: 3,
        title: "Steel sheet 1.5 mm",
      }),
    );
    const changed = await tap(f, confirmOf(card));
    expect(changed).toContain("Changed since");
    expect(changed).toContain("Steel sheet 1.5 mm");
    expect((await pr(w))!.status).toBe("SUBMITTED");
    expect(confirmOf(changed)).not.toBe(confirmOf(card));
    expect(await tap(f, confirmOf(changed))).toContain("Approved");
  });

  it("rechecks the right at the tap", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=pr.approve:${w.requestId}`);
    await f.t.run(async (ctx) => {
      const roleId = f.auth.rolesA.get("ORG_ADMIN")!;
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (
          row.roleId === roleId &&
          row.permissionCode === CODE.purchaseApprovals.approve
        )
          await ctx.db.delete("rolePermissions", row._id);
    });
    expect(await tap(f, confirmOf(card))).toContain("No access");
    expect((await pr(w))!.status).toBe("SUBMITTED");
  });

  it("shows the web's refusal words in Not saved", async () => {
    const w = await world();
    const { f } = w;
    const card = await tap(f, `do=leave.approve:${w.leaveId}`);
    // Attendance recorded on the leave day after the card was shown.
    await f.t.run((ctx) =>
      ctx.db.insert("hrAttendanceDays", {
        orgId: f.world.orgA,
        warehouseId: f.world.warehouses.alphaA,
        employeeId: w.employeeB as Id<"hrEmployees">,
        businessDate: LEAVE_DATE,
        plan: { kind: "SCHEDULED", breakMinutes: 60 },
        clockInAt: Date.UTC(2026, 11, 2, 1, 30),
        open: true,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const body = await tap(f, confirmOf(card));
    expect(body).toContain("Can't approve leave for Team member");
    expect(body).toContain(
      "Attendance is already recorded on these dates. Ask HR to reconcile it.",
    );
    const leave = await f.t.run((ctx) =>
      ctx.db.get("hrLeaveRequests", w.leaveId as Id<"hrLeaveRequests">),
    );
    expect(leave!.status).toBe("PENDING");
  });

  it("answers web-only changes with Open in Yongkit", async () => {
    const f = await fixture();
    await f.linkA();
    vi.stubEnv("OPENROUTER_API_KEY", "mock");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
    const line = fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) =>
        url.startsWith("https://openrouter.ai/")
          ? Response.json({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      tool: "handoff.correction",
                      topic: "myHr",
                      argument: "2026-11-27",
                      choices: [],
                      date: false,
                      action: "none",
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 8, completion_tokens: 4, cost: 0.001 },
            })
          : line(url, init),
      ),
    );
    const body = await type(f, "Fix my time on 2026-11-27");
    expect(body).toContain("Ask to correct a time?");
    expect(body).toContain("/hr/time/2026-11-27");
  });

  it("answers a typed approve with the confirm card straight away", async () => {
    const w = await world();
    const { f } = w;
    classifyAs({ argument: "PR-000042", action: "approve" });
    const card = await type(f, "approve PR-000042");
    expect(card).toContain("Confirm to save");
    expect(card).toContain("Approve PR-000042?");
    expect(card).not.toContain("do=pr.approve");
    expect(await tokens(f)).toMatchObject([
      { action: "pr.approve", recordId: w.requestId, version: 2 },
    ]);
    expect(await tap(f, confirmOf(card))).toContain("via LINE");
    expect((await pr(w))!.status).toBe("APPROVED");
    expect(
      await f.t.run((ctx) =>
        ctx.db.query("procurementRequestDecisions").collect(),
      ),
    ).toMatchObject([{ outcome: "APPROVED", channel: "LINE" }]);
    expect(JSON.stringify(await f.work())).not.toMatch(/confirm=|approve PR/);
  });

  it("asks for the reason for a typed return, then confirms it", async () => {
    const w = await world();
    const { f } = w;
    classifyAs({ argument: "PR-000042", action: "return" });
    const prompt = await type(f, "return PR-000042");
    expect(prompt).toContain("Type the reason for returning PR-000042");
    expect(prompt).not.toContain("confirm=");
    const card = await type(f, "Reason: Wrong quantity");
    expect(card).toContain("Return PR-000042?");
    expect(card).toContain("Reason: Wrong quantity");
    expect(await tap(f, confirmOf(card))).toContain("Returned");
    expect((await pr(w))!.status).toBe("RETURNED");
  });

  it("lists the records when a typed approve can't name one", async () => {
    const w = await world();
    const { f } = w;
    // Team member has both a leave request and a time correction waiting.
    classifyAs({ argument: "Team member", action: "approve" });
    const both = await type(f, "approve Team member");
    expect(both).not.toContain("Confirm to save");
    expect(both).toContain(`do=leave.approve:${w.leaveId}`);
    expect(both).toContain("do=correction.certify:");
    expect(both).not.toContain("do=pr.approve");
    classifyAs({ argument: "PR-999999", action: "approve" });
    const unknown = await type(f, "approve PR-999999");
    expect(unknown).toContain("No matching items");
    expect(unknown).not.toContain("Confirm to save");
    expect(await tokens(f)).toEqual([]);
    expect((await pr(w))!.status).toBe("SUBMITTED");
  });

  it("refuses a typed approve without the chat action level", async () => {
    const w = await world();
    const { f } = w;
    // Chat levels apply to custom roles: read approvals in chat, no actions.
    await f.t.run(async (ctx) => {
      const roleId = f.auth.rolesA.get("ORG_ADMIN")!;
      await ctx.db.patch("roles", roleId, { seeded: false });
      await ctx.db.insert("roleChatLevels", {
        orgId: f.world.orgA,
        roleId,
        topic: "purchaseApprovals",
        level: "ask",
      });
    });
    classifyAs({ argument: "PR-000042", action: "approve" });
    const body = await type(f, "approve PR-000042");
    expect(body).toContain("No access");
    expect(body).toContain("in chat.");
    expect(await tokens(f)).toEqual([]);
    expect((await pr(w))!.status).toBe("SUBMITTED");
  });
});
