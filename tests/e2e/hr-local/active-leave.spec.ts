import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { loadHrEnvironment } from "../../../scripts/lib/hr-e2e-env.mjs";
import { choosePageWorkplace, convexAs, expect, test } from "./fixtures";

/** Starts the reason of every request this test sends. */
const TRAINING = "TRAIN active leave";

// Illustrative local policy only. All setup writes use shipping authenticated
// public handlers; no fake actor, auth, response, or shared policy is used.
test("active illustrative leave submits in UI and claimed dates lock the real roster; self approval stays refused", async ({
  page,
}, info) => {
  const env = loadHrEnvironment();
  expect(env.NEXT_PUBLIC_CONVEX_URL).toBe("http://127.0.0.1:3320");
  expect(env.ALLOW_LOCAL_TEST_SEED).toBe("true");
  await page.goto("/en/hr/requests?kind=leave");
  const api = await convexAs(page);
  const query = async (name: string, args = {}) => {
    const out = await api.query(name, args);
    expect(out.ok).toBe(true);
    return out.value;
  };
  const write = async (name: string, args: Record<string, unknown>) => {
    const out = await api.mutation(name, { requestId: randomUUID(), ...args });
    expect(out.ok).toBe(true);
    expect(out.value, JSON.stringify(out.value)).toMatchObject({
      written: true,
    });
    return out.value;
  };
  let self = await query("hr/leave:self");
  let policy = await query("hr/policies:current", { capability: "LEAVE" });
  const today = self.today as string;
  if (!policy.active) {
    // Readiness covers all synthetic employees retained by preceding acceptance.
    for (const row of policy.employees) {
      const employee = (
        await query("hr/setup:employee", { employeeId: row.id })
      ).employee;
      if (!employee.schedule || employee.schedule.workDays.length > 6) {
        const fields: Record<string, unknown> = {
          employeeId: employee.id,
          expectedVersion: employee.version,
          warehouseId: employee.siteId,
          code: employee.code,
          displayName: employee.displayName,
          employmentStartDate: employee.employmentStartDate,
          status: employee.status,
          schedule: {
            workDays: [1, 2, 3, 4, 5],
            startTime: "08:30",
            endTime: "17:30",
            endsNextDay: false,
            breakMinutes: 60,
          },
        };
        for (const key of [
          "supervisorUserId",
          "employmentEndDate",
          "departmentId",
          "positionId",
          "branchId",
          "levelId",
          "employmentType",
          "probationEndDate",
          "probationConfirmedDate",
        ])
          if (employee[key] !== undefined) fields[key] = employee[key];
        if (employee.linkedUserId) fields.userId = employee.linkedUserId;
        await write("hr/setup:saveEmployee", fields);
      }
      for (const [type, granted] of [
        ["ANNUAL", 6],
        ["SICK", 30],
        ["PERSONAL", 3],
        ["MILITARY", 60],
      ] as const) {
        const previous = row.accounts.find(
          (a: { type: string }) => a.type === type,
        );
        if (!previous)
          await write("hr/policies:reconcileOpening", {
            employeeId: row.id,
            type,
            asOf: today,
            granted,
            used: 0,
            reserved: 0,
            paidUsed: 0,
            paidReserved: 0,
            sourceReference:
              "ILLUSTRATIVE LOCAL TRAINING FIXTURE — no legal entitlement assertion",
            expectedVersion: 0,
          });
      }
    }
    const sites = [
      ...new Set(
        policy.employees.map((e: { warehouseId: string }) => e.warehouseId),
      ),
    ];
    for (const warehouseId of sites) {
      const dates = Array.from(
        { length: 12 },
        (_, i) => `${today.slice(0, 4)}-01-${String(i + 1).padStart(2, "0")}`,
      );
      dates.push(`${today.slice(0, 4)}-05-01`);
      for (const date of dates)
        await write("hr/setup:saveHoliday", {
          warehouseId,
          date,
          name: "ILLUSTRATIVE training holiday",
        });
    }
    await write("hr/policies:saveDraft", {
      capability: "LEAVE",
      expectedVersion: policy.draft.version,
      effectiveDate: today,
      config: policy.draft.config,
    });
    policy = await query("hr/policies:current", { capability: "LEAVE" });
    expect(policy.blockers).toEqual([]);
    await write("hr/policies:activate", {
      capability: "LEAVE",
      expectedVersion: policy.draft.version,
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
    });
  }
  self = await query("hr/leave:self");
  expect(self.gate).toBeNull();
  // The account has six days a year. Take back what earlier runs asked for, or
  // the seventh run finds no day left.
  for (const old of self.requests)
    if (old.status === "PENDING" && old.reason?.startsWith(TRAINING))
      await write("hr/leave:cancel", {
        leaveRequestId: old._id,
        expectedVersion: old.version,
      });
  self = await query("hr/leave:self");
  const before = self.accounts.find(
    (a: { type: string }) => a.type === "ANNUAL",
  );
  const reason = `${TRAINING} ${randomUUID().slice(0, 8)}`;
  let date = "";
  for (let offset = 14; offset < 35; offset++) {
    const candidate = new Date(`${today}T00:00:00Z`);
    candidate.setUTCDate(candidate.getUTCDate() + offset);
    const iso = candidate.toISOString().slice(0, 10);
    const preview = await query("hr/leave:preview", {
      type: "ANNUAL",
      from: iso,
      to: iso,
      reason,
    });
    if (preview.ok && preview.days === 1) {
      date = iso;
      break;
    }
  }
  expect(date).not.toBe("");
  await page.goto(`/en/hr/requests?kind=leave&date=${date}`);
  await page
    .getByRole("combobox", { name: "Type of leave", exact: true })
    .click();
  await page.getByRole("option", { name: /^Annual leave/ }).click();
  await expect(page.getByText(/1 day of leave/)).toBeVisible();
  await page.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await query("hr/leave:self")).requests.find(
          (r: { reason: string }) => r.reason === reason,
        )?.status,
    )
    .toBe("PENDING");
  self = await query("hr/leave:self");
  const request = self.requests.find(
    (r: { reason: string }) => r.reason === reason,
  );
  const reserved = self.accounts.find(
    (a: { type: string }) => a.type === "ANNUAL",
  );
  expect(reserved.used).toBe(before.used);
  expect(reserved.reserved).toBe(before.reserved + 1);
  const employee = (
    await query("hr/setup:employee", { employeeId: self.employeeId })
  ).employee;
  const warehouseId = employee.siteId;
  await page.goto(`/en/hr/shifts?week=${date}`);
  await choosePageWorkplace(page, warehouseId);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(
      new Date(`${date}T00:00:00Z`),
    );
  const spoken = `${part({ weekday: "long" })} ${part({ day: "numeric", month: "long" })}`;
  // Not a pattern: the seeded name holds brackets.
  const locked = page.getByRole("button", {
    name: `${employee.displayName}, ${spoken}, On leave`,
  });
  await locked.click();
  await expect(locked).not.toHaveAttribute("aria-pressed");
  await expect(
    page.getByText("On leave. Change the leave first.", { exact: true }),
  ).toBeVisible();
  const roster = await query("hr/roster:roster", {
    warehouseId,
    month: date.slice(0, 7),
    search: employee.code,
    // By page, as the screen reads it: whole lists stop at 50 people, and
    // every run of this suite leaves some behind.
    pageSize: 20,
  });
  const cell = roster.page
    .find((e: { id: string }) => e.id === self.employeeId)
    .cells.find((c: { date: string }) => c.date === date);
  expect(cell.lock).toBe("LEAVE_CLAIMED");
  const refusal = await api.mutation("hr/roster:assignRoster", {
    requestId: randomUUID(),
    warehouseId,
    action: { kind: "OFF" },
    cells: [
      { employeeId: self.employeeId, date, expectedRevision: cell.revision },
    ],
  });
  expect(refusal.value).toMatchObject({
    written: false,
    error: { code: "ROSTER_DAY_LEAVE_CLAIMED" },
  });
  const approval = await api.mutation("hr/leave:decide", {
    requestId: randomUUID(),
    leaveRequestId: request._id,
    expectedVersion: request.version,
    decision: "APPROVE",
  });
  expect(approval.value).toMatchObject({
    written: false,
    error: { code: "SELF_REVIEW" },
  });
  await page.goto("/en/hr/requests?view=sent");
  await page.reload();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  const after = await query("hr/leave:self");
  expect(
    after.requests.find((r: { reason: string }) => r.reason === reason).status,
  ).toBe("PENDING");
  const balance = (a: typeof before) => ({
    used: a.used,
    reserved: a.reserved,
    granted: a.granted,
  });
  writeFileSync(
    info.outputPath("active-leave.json"),
    JSON.stringify(
      {
        illustrative: true,
        date,
        before: balance(before),
        after: balance(
          after.accounts.find((a: { type: string }) => a.type === "ANNUAL"),
        ),
        lock: cell.lock,
        rosterRefusal: refusal.value.error.code,
        approval:
          "BLOCKED: SELF_REVIEW, only one verified real account authorized",
        status: "PENDING",
        uiSubmitted: true,
      },
      null,
      2,
    ),
  );
  info.annotations.push({
    type: "acceptance-gap",
    description:
      "Approval/balance consumption/attendance proof BLOCKED: second verified real reviewer unavailable. Submission and claim locking passed only.",
  });
});
