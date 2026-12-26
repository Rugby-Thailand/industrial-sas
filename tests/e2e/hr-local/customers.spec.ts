import { execFileSync } from "node:child_process";
import { loadHrEnvironment } from "../../../scripts/lib/hr-e2e-env.mjs";
import { randomUUID } from "node:crypto";
import type { Page, WebSocketRoute } from "@playwright/test";

import { test, expect, convexAs } from "./fixtures";
import { readHrFixture } from "./setup";

/*
 * Customers v1 against the real local app, Convex functions and Clerk session
 * (plan acceptance 1 and 7). The seeded organization administrator holds the
 * customer grants because new organizations are seeded with them.
 */

async function controlCustomerConnection(page: Page) {
  let client: WebSocketRoute | undefined;
  let blocked = false;
  await page.routeWebSocket("ws://127.0.0.1:3320/**", (socket) => {
    if (blocked) {
      void socket.close();
      return;
    }
    client = socket;
    socket.connectToServer();
  });
  return {
    async disconnect() {
      expect(client).toBeDefined();
      blocked = true;
      await client!.close();
    },
    reconnect() {
      blocked = false;
    },
  };
}

test.describe("customers on a 390px phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("both Thai customer notices leave the phone toolbar visible during a server disconnect", async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    const api = await convexAs(page);
    const ticket = `NOTICE-${randomUUID().slice(0, 8)}`;
    const saved = await api.mutation("finishedGoods/jobScans:saveJobScans", {
      requestId: randomUUID(),
      warehouseId: readHrFixture().warehouseId,
      locationText: "Dock",
      items: [
        {
          source: "MANUAL",
          customer: ticket,
          factoryOrder: ticket,
          productBarcodeText: ticket,
        },
      ],
    });
    expect(saved.value.written).toBe(true);

    const network = await controlCustomerConnection(page);
    await page.goto("/th/master-data/customers");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const backlog = page.getByTestId("customer-review-banner");
    const connection = page.getByTestId("connection-notice");
    const search = page.getByRole("searchbox");
    const add = page.getByTestId("new-customer-action");
    await expect(backlog).toBeVisible();
    await expect(connection).toHaveCount(0);
    await network.disconnect();
    await expect(connection).toBeVisible();

    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 740 });
      const [strip, review, searchField, addAction] = await Promise.all([
        connection.boundingBox(),
        backlog.boundingBox(),
        search.boundingBox(),
        add.boundingBox(),
      ]);
      expect(strip?.height).toBeLessThanOrEqual(64);
      expect(review?.height).toBeGreaterThanOrEqual(48);
      expect(review?.height).toBeLessThanOrEqual(64);
      const gap = review!.y - (addAction!.y + addAction!.height);
      expect(strip!.height + review!.height + gap).toBeLessThanOrEqual(144);
      expect(searchField!.y + searchField!.height).toBeLessThan(review!.y);
      expect(addAction!.y + addAction!.height).toBeLessThan(740);
      expect(
        await page
          .getByRole("main")
          .evaluate((main) => main.scrollWidth <= main.clientWidth),
      ).toBe(true);
    }

    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator('[data-slot="sidebar-inset"]')).toHaveCSS(
      "overflow-y",
      "auto",
    );
    await expect(page.getByRole("main")).toHaveCSS("overflow-y", "visible");

    network.reconnect();
    await expect(connection).toHaveCount(0);
    await expect(backlog).toBeVisible();
  });

  test("the compact connection strip protects a queued customer edit until it saves once", async ({
    page,
  }) => {
    const api = await convexAs(page);
    const before = `Before reconnect ${randomUUID().slice(0, 8)}`;
    const after = `After reconnect ${randomUUID().slice(0, 8)}`;
    const created = await api.mutation("customers/writes:createCustomer", {
      requestId: randomUUID(),
      name: before,
    });
    expect(created.ok && created.value.ok).toBe(true);
    const customerId = created.value.customerId;
    const network = await controlCustomerConnection(page);

    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`/en/master-data/customers/${customerId}/edit`);
    const name = page.getByRole("textbox", { name: /Customer name/ });
    await expect(name).toHaveValue(before);
    await name.fill(after);
    await network.disconnect();
    const strip = page.getByTestId("connection-notice");
    await expect(
      strip.getByRole("button", { name: "Reload page" }),
    ).toBeEnabled();

    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(
      strip.getByRole("button", { name: "Save pending" }),
    ).toBeDisabled();
    expect((await strip.boundingBox())?.height).toBeLessThanOrEqual(64);

    network.reconnect();
    await expect(
      page.getByRole("heading", { level: 1, name: after, exact: true }),
    ).toBeVisible();
    await expect(strip).toHaveCount(0);
    const verifier = await convexAs(page);
    const stored = await verifier.query("customers/catalogue:getCustomer", {
      customerId,
    });
    expect(stored.ok).toBe(true);
    expect(stored.value).toMatchObject({ name: after, version: 2 });
  });

  test("a Thai name-only customer saves in under 10 seconds and survives reload", async ({
    page,
  }, info) => {
    test.setTimeout(420_000);
    const name = `บริษัท ทดสอบ ${randomUUID().slice(0, 6)} จำกัด`;
    // The local server is `next dev`, which compiles a route on its first
    // request. Open one customer's page first, so the timed save measures
    // the save rather than a one-off compile a production build never does.
    const api = await convexAs(page);
    const warm = await api.mutation("customers/writes:createCustomer", {
      requestId: randomUUID(),
      name: `Warm-up ${randomUUID().slice(0, 6)}`,
    });
    expect(warm.ok && warm.value.ok).toBe(true);
    // Untimed warm-up: a first compile on a busy machine can take minutes.
    await page.goto(`/th/master-data/customers/${warm.value.customerId}`, {
      waitUntil: "domcontentloaded",
      timeout: 240_000,
    });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
      timeout: 240_000,
    });
    await page.goto("/th/master-data/customers/new");
    const field = page.getByRole("textbox", { name: /ชื่อลูกค้า/ });
    await expect(field).toBeEditable();
    const started = Date.now();
    await field.fill(name);
    await page
      .getByRole("button", { name: "บันทึกลูกค้า", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible();
    const elapsedMs = Date.now() - started;
    info.annotations.push({
      type: "customer-name-only-save-ms",
      description: String(elapsedMs),
    });
    expect(elapsedMs).toBeLessThan(10_000);
    const customerId = page.url().split("/").pop()!.split(/[?#]/)[0]!;
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible();
    // A fresh token: the warm-up on a busy machine can outlast the first.
    const verifier = await convexAs(page);
    const stored = await verifier.query("customers/catalogue:getCustomer", {
      customerId,
    });
    expect(stored.ok).toBe(true);
    expect(stored.value).toMatchObject({ name, status: "ACTIVE" });
    expect(stored.value).not.toHaveProperty("legalNameTh");
  });

  test("Back after a refused edit keeps the draft behind a discard prompt", async ({
    page,
  }) => {
    const api = await convexAs(page);
    const created = await api.mutation("customers/writes:createCustomer", {
      requestId: randomUUID(),
      name: `Conflict ${randomUUID().slice(0, 6)}`,
    });
    expect(created.ok && created.value.ok).toBe(true);
    const customerId = created.value.customerId as string;
    await page.goto(`/en/master-data/customers/${customerId}`);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    const nameField = page.getByRole("textbox", { name: /Customer name/ });
    await expect(nameField).toBeEditable();
    // Someone else saves first, so this editor's version is stale.
    const elsewhere = await api.mutation("customers/writes:updateCustomer", {
      requestId: randomUUID(),
      customerId,
      expectedVersion: 1,
      name: "Renamed elsewhere",
    });
    expect(elsewhere.ok && elsewhere.value.ok).toBe(true);
    await nameField.fill("Renamed on the phone");
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(page.getByTestId("customer-version-conflict")).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(
      `/en/master-data/customers/${customerId}/edit`,
    );
    await page
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(nameField).toHaveValue("Renamed on the phone");
    await expect(page.getByTestId("customer-version-conflict")).toBeVisible();
  });
});

test("a reviewer links a captured ticket name and the next ticket uses the saved alias", async ({
  page,
}) => {
  const api = await convexAs(page);
  const suffix = randomUUID().slice(0, 8);
  const name = `Packaging ${suffix}`;
  const captured = `Intake ${suffix}`;
  const warehouseId = readHrFixture().warehouseId;
  const created = await api.mutation("customers/writes:createCustomer", {
    requestId: randomUUID(),
    name,
  });
  expect(created.value.ok).toBe(true);
  const save = async (order: string) => {
    const result = await (
      await convexAs(page)
    ).mutation("finishedGoods/jobScans:saveJobScans", {
      requestId: randomUUID(),
      warehouseId,
      locationText: "Dock",
      items: [
        {
          source: "MANUAL",
          customer: captured,
          factoryOrder: order,
          productBarcodeText: order,
        },
      ],
    });
    expect(result.value.written).toBe(true);
  };
  await save(`REVIEW-${suffix}`);
  await page.goto("/en/master-data/customers/review");
  const group = page.getByRole("article", { name: captured, exact: true });
  await expect(
    page.getByRole("heading", { name: "Names to review" }),
  ).toBeVisible();
  // Each batch is bounded and the fixture may already contain other warehouses.
  await expect(async () => {
    if (await group.isVisible()) return;
    await page
      .getByRole("navigation", { name: "Names to review" })
      .getByRole("button", { name: "Next page" })
      .click({ timeout: 1500 });
    await expect(group).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45000 });
  await group
    .getByRole("button", { name: /Choose (another )?customer/i })
    .click();
  const picker = page.getByRole("dialog");
  await picker
    .getByRole("searchbox", { name: "Search customer name or code" })
    .fill(name);
  await picker.getByRole("button", { name: new RegExp(name) }).click();
  await group.getByRole("checkbox").check();
  await group
    .getByRole("button", { name: "Link 1 ticket", exact: true })
    .click();
  await expect(group).toHaveCount(0);
  await save(`AUTO-${suffix}`);
  await page.goto(`/en/master-data/customers/${created.value.customerId}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(
    page
      .getByText(`REVIEW-${suffix}`, { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    page
      .getByText(`AUTO-${suffix}`, { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Customer workspace sections" })
    .getByRole("button", { name: "Details", exact: true })
    .click();
  await expect(
    page.getByText(captured, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
});

test("pausing and resuming automatic linking keeps a deleted ticket out of customer activity", async ({
  page,
}) => {
  const env = loadHrEnvironment();
  const { warehouseId } = readHrFixture();
  const name = `Pause rehearsal ${randomUUID()}`;
  const api = await convexAs(page);
  const created = await api.mutation("customers/writes:createCustomer", {
    requestId: randomUUID(),
    name,
  });
  expect(created.value.ok).toBe(true);
  const customerId = created.value.customerId;
  const save = async () => {
    const label = randomUUID();
    const result = await api.mutation("finishedGoods/jobScans:saveJobScans", {
      warehouseId,
      requestId: randomUUID(),
      locationText: "Dock",
      items: [
        {
          source: "MANUAL",
          customer: name,
          factoryOrder: label,
          productBarcodeText: label,
        },
      ],
    });
    expect(result.value.written).toBe(true);
    return result.value.documentId;
  };
  const latest = async () => {
    const result = await api.query(
      "customers/linking:listCustomerActivitySummaries",
      { customerIds: [customerId] },
    );
    expect(result.ok).toBe(true);
    return result.value.summaries[0]?.latestJob?.jobScanId;
  };
  const pauseFlag = "CUSTOMER_AUTO_LINK_PAUSED";
  const setMode = (paused: boolean) =>
    execFileSync(
      process.execPath,
      [
        "node_modules/convex/bin/main.js",
        "env",
        ...(paused ? ["set", pauseFlag, "true"] : ["remove", pauseFlag]),
      ],
      { env, stdio: "pipe" },
    );
  const before = await save();
  expect(await latest()).toBe(before);
  setMode(true);
  try {
    await save();
    expect(await latest()).toBe(before);
    const deleted = await api.mutation(
      "finishedGoods/jobScans:deleteJobScans",
      {
        warehouseId,
        requestId: randomUUID(),
        ids: [before],
        expectedVersions: [{ id: before, version: 1 }],
      },
    );
    expect(deleted.value.written).toBe(true);
    expect(await latest()).toBeUndefined();
  } finally {
    setMode(false);
  }
  const resumed = await save();
  expect(await latest()).toBe(resumed);
});
