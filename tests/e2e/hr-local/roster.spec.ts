import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect, convexAs } from "./fixtures";
import { localRun, readHrFixture } from "./setup";

async function site(page: Page, warehouseId = readHrFixture().warehouseId) {
  const api = await convexAs(page);
  const access = (await api.query("hr/access:display")).value;
  const chosen = access.sites.find(
    (row: { id: string }) => row.id === warehouseId,
  );
  expect(chosen).toBeDefined();
  const selector = page.getByRole("combobox", {
    name: "Workplace",
    exact: true,
  });
  await selector.click();
  await page
    .getByRole("option", {
      name: `${chosen.code} · ${chosen.name}`,
      exact: true,
    })
    .click();
  return { api, warehouseId };
}

test("roster fixed shift UI saves and reloads while pristine Cancel consumes its entry", async ({
  page,
}) => {
  const code = `QA-${randomUUID().slice(0, 8)}`.toUpperCase();
  const origin = "/en/hr/settings?section=organization#shift-origin";
  await page.goto(origin);
  await page.getByRole("link", { name: "Shift list", exact: true }).click();
  const { api, warehouseId } = await site(page);
  await page.getByRole("button", { name: "Add shift", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add shift", exact: true });
  await dialog.getByLabel(/^Shift code(?: \*)?$/).fill(code);
  await dialog
    .getByLabel(/^Shift name(?: \*)?$/)
    .fill("Synthetic morning shift");
  await dialog.getByLabel(/^Start(?: \*)?$/).fill("08:00");
  await dialog.getByLabel(/^End(?: \*)?$/).fill("17:00");
  await dialog
    .getByRole("spinbutton", { name: "Unpaid break (minutes)", exact: true })
    .fill("60");
  await dialog.getByRole("button", { name: "Save shift", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("button", { name: new RegExp(`^Edit shift ${code} `) }),
  ).toBeVisible();
  const shifts = (await api.query("hr/roster:shifts", { warehouseId })).value
    .items;
  expect(
    shifts.find((row: { code: string }) => row.code === code),
  ).toMatchObject({
    startTime: "08:00",
    endTime: "17:00",
    breakMinutes: 60,
    version: 1,
  });
  await page.getByRole("button", { name: "Add shift", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${origin.replace(/[?]/g, "\\?")}$`));
});

test("the week sets a shift, Off and Usual, undoes one, and lets go of a day that was recorded meanwhile", async ({
  page,
}, info) => {
  // The real roster intentionally refuses sites above 50 employees before
  // search. Repeated employee acceptance runs must not exhaust this fixture.
  const isolated = localRun("staging/hrDemo:createLocalTestSite", {
    sourceWarehouseId: readHrFixture().warehouseId,
    code: `TRAIN-E2E-${randomUUID()}`,
    confirmation: "LOCAL_HR_FIXTURES_V1",
  }) as { warehouseId: string; sourceEmployeeCountAtLeast: number };
  await info.attach("isolated-roster-fixture", {
    body: JSON.stringify({
      sourceEmployeeCountAtLeast: isolated.sourceEmployeeCountAtLeast,
      rosterEmployeeLimit: 50,
      deletes: 0,
    }),
    contentType: "application/json",
  });
  // The old address keeps its query and lands on the week.
  await page.goto("/en/hr/roster?qa=baseline&week=2026-10-19");
  await expect(page).toHaveURL(
    /\/en\/hr\/shifts\?qa=baseline&week=2026-10-19$/,
  );
  const { api, warehouseId } = await site(page, isolated.warehouseId);
  const code = `GRID-${randomUUID().slice(0, 8)}`;
  const assignments: Record<string, string> = {};
  for (const [endpoint, key] of [
    ["hr/org:listDepartments", "departmentId"],
    ["hr/org:listPositions", "positionId"],
  ] as const) {
    const active = (await api.query(endpoint)).value.items.find(
      (row: { status: string }) => row.status === "ACTIVE",
    );
    if (active) assignments[key] = active.id;
  }
  const created = await api.mutation("hr/setup:saveEmployee", {
    requestId: randomUUID(),
    warehouseId,
    code,
    displayName: code,
    employmentStartDate: "2026-01-01",
    status: "ACTIVE",
    ...assignments,
    schedule: {
      workDays: [1, 2, 3, 4, 5, 6, 7],
      startTime: "09:00",
      endTime: "18:00",
      endsNextDay: false,
      breakMinutes: 60,
    },
  });
  expect(created.value.written).toBe(true);
  const employeeId = created.value.documentId;
  const shiftCode = `RS-${randomUUID().slice(0, 8)}`.toUpperCase();
  const shift = await api.mutation("hr/roster:saveShift", {
    requestId: randomUUID(),
    warehouseId,
    code: shiftCode,
    name: "Synthetic roster shift",
    color: "teal",
    status: "ACTIVE",
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
    breakMinutes: 60,
  });
  expect(shift.value.written).toBe(true);
  const prepare = async () => {
    // The site is part of the address; only the first visit has to choose it.
    if (!new URL(page.url()).searchParams.has("site"))
      await site(page, warehouseId);
    await expect(name).toBeVisible();
  };
  const name = page.getByRole("button", {
    name: `Choose the working days of ${code}`,
    exact: true,
  });
  await prepare();
  const bar = page.getByRole("group", { name: "Set the shift", exact: true });
  const cell = (day: string) =>
    page.getByRole("button", { name: new RegExp(`^${code}, \\w+ ${day},`) });
  const read = async (date: string) => {
    const roster = (
      await api.query("hr/roster:roster", {
        warehouseId,
        month: "2026-10",
        search: code,
      })
    ).value;
    return roster.employees
      .find((row: { id: string }) => row.id === employeeId)
      .cells.find((entry: { date: string }) => entry.date === date);
  };
  for (const [choice, expected] of [
    [
      "Synthetic roster shift",
      { assignment: { kind: "SHIFT", code: shiftCode }, revision: 1 },
    ],
    [
      "Off",
      {
        assignment: { kind: "OFF" },
        plan: { kind: "NONWORKING", reason: "OFF" },
        revision: 2,
      },
    ],
    [
      "Usual",
      {
        assignment: null,
        plan: { kind: "SCHEDULED", startTime: "09:00" },
        revision: 3,
      },
    ],
  ] as const) {
    for (const day of ["21 October", "22 October"]) await cell(day).click();
    await expect(bar.getByRole("status")).toHaveText("2 days");
    await bar.getByRole("button", { name: choice, exact: true }).click();
    await expect(page.getByText("1 person planned")).toBeVisible();
    await expect(bar).toBeHidden();
    for (const date of ["2026-10-21", "2026-10-22"])
      expect(await read(date)).toMatchObject(expected);
    await page.reload();
    await prepare();
  }
  await cell("22 October").click();
  await bar.getByRole("button", { name: "Off", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Undone", { exact: true })).toBeVisible();
  expect(await read("2026-10-22")).toMatchObject({
    assignment: null,
    revision: 5,
  });
  await cell("21 October").click();
  await cell("22 October").click();
  const recorded = await api.mutation("hr/review:disposeDay", {
    requestId: randomUUID(),
    employeeId,
    businessDate: "2026-10-21",
    expectedRevision: 0,
    disposition: "ABSENT",
    reason: "Synthetic locked selection acceptance",
  });
  expect(recorded.value.written).toBe(true);
  await expect(cell("21 October")).toHaveAccessibleName(
    /Already worked\. Tap to correct it\.$/,
  );
  await expect(bar.getByRole("status")).toHaveText("1 day");
  await bar.getByRole("button", { name: "Off", exact: true }).click();
  await expect(bar).toBeHidden();
  expect(await read("2026-10-21")).toMatchObject({
    revision: 3,
    lock: "RECORDED",
    assignment: null,
  });
  expect(await read("2026-10-22")).toMatchObject({
    revision: 6,
    assignment: { kind: "OFF" },
  });
});
