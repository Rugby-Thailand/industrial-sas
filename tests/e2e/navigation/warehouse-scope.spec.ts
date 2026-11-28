import { expect, test, type Page } from "@playwright/test";

// Synthetic warehouses FX-A/B/C (navigation preview Convex stub); the real
// WorkspaceProvider, warehouse store, DesktopShell and ScopedWarehouseGate.
const HUB = "/en/finished-goods";
const TASK = "/en/finished-goods/fixture-scope-task";
const STORE_KEY = "industrial-sas.warehouse";

async function ready(page: Page) {
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
}

async function chooseAtHub(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Current warehouse" }).click();
  await page.getByRole("option", { name: label }).click();
}

test.describe("warehouse-bound links", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "The desktop sidebar holds the hub selector; 320px is covered below.",
  );

  test("two tabs: another tab's hub switch never rebinds a linked task, its save or its chrome", async ({
    context,
  }) => {
    const hub = await context.newPage();
    await hub.goto(HUB);
    await ready(hub);
    await chooseAtHub(hub, "FX-A · Fixture A");
    await expect(hub.getByTestId("shared-warehouse")).toHaveText("fx-a");

    const task = await context.newPage();
    const linked = `${TASK}?warehouseId=fx-b`;
    await task.goto(linked);
    await ready(task);
    await expect(task.getByTestId("bound-warehouse")).toHaveText("fx-b");
    const sidebar = task.getByTestId("sidebar-warehouse");
    await expect(sidebar).toContainText("Warehouse for this page");
    await expect(sidebar).toContainText("FX-B · Fixture B");
    await expect(sidebar).not.toContainText("Current warehouse");
    await expect(sidebar.getByRole("combobox")).toHaveCount(0);
    await expect(task.getByTestId("header-warehouse")).toHaveAttribute(
      "data-linked",
      "",
    );
    await task.getByRole("textbox", { name: "Fixture note" }).fill("draft");

    // The other tab switches its shared warehouse at the hub.
    await chooseAtHub(hub, "FX-C · Fixture C");
    await expect(hub.getByTestId("shared-warehouse")).toHaveText("fx-c");
    expect(
      await task.evaluate((key) => localStorage.getItem(key), STORE_KEY),
    ).toBe("fx-c");

    // No prompt, no rebinding, the draft and the page's warehouse stay.
    await expect(task.getByRole("dialog")).toHaveCount(0);
    await expect(task.getByTestId("bound-warehouse")).toHaveText("fx-b");
    await expect(
      task.getByRole("textbox", { name: "Fixture note" }),
    ).toHaveValue("draft");
    await expect(sidebar).toContainText("FX-B · Fixture B");

    const save = task.waitForRequest(
      (request) =>
        request.url().endsWith("/fixture-save") && request.method() === "POST",
    );
    await task.getByRole("button", { name: "Save fixture" }).click();
    expect((await save).postDataJSON()).toEqual({
      kind: "scope-task",
      warehouseId: "fx-b",
      note: "draft",
    });
    await expect(task.getByText("Saved in fx-b")).toBeVisible();
    expect(new URL(task.url()).search).toBe("?warehouseId=fx-b");

    // Leaving for the hub adopts the deferred choice; Back reopens the link.
    await task.getByTestId("sidebar-warehouse-hub").click();
    await expect(task).toHaveURL(new RegExp(`${HUB}$`));
    await expect(task.getByTestId("shared-warehouse")).toHaveText("fx-c");
    await task.goBack();
    await ready(task);
    expect(new URL(task.url()).pathname + new URL(task.url()).search).toBe(
      linked,
    );
    await expect(task.getByTestId("bound-warehouse")).toHaveText("fx-b");
  });

  for (const [label, query] of [
    ["unknown", "?warehouseId=fx-gone"],
    ["blank", "?warehouseId="],
    ["repeated", "?warehouseId=fx-b&warehouseId=fx-b"],
  ] as const) {
    test(`a ${label} warehouse link is refused, never opened in the shared warehouse`, async ({
      page,
    }) => {
      await page.goto(HUB);
      await ready(page);
      await chooseAtHub(page, "FX-A · Fixture A");
      await page.goto(`${TASK}${query}`);
      await ready(page);
      await expect(
        page.getByTestId("scoped-warehouse-unavailable"),
      ).toBeVisible();
      await expect(page.getByTestId("bound-warehouse")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Save fixture" }),
      ).toHaveCount(0);
    });
  }

  test("Customer: an unavailable concrete scope offers no scan; an available one links fully scoped", async ({
    page,
  }) => {
    await page.goto(HUB);
    await ready(page);
    await chooseAtHub(page, "FX-A · Fixture A");
    await page.goto(
      "/en/master-data/customers/fixture-scope?warehouse=fx-gone",
    );
    await ready(page);
    await expect(page.getByText("Warehouse unavailable")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Scan job ticket", exact: true }),
    ).toHaveCount(0);
    await page.goto("/en/master-data/customers/fixture-scope?warehouse=fx-b");
    await ready(page);
    await expect(
      page.getByRole("link", { name: "Scan job ticket", exact: true }),
    ).toHaveAttribute(
      "href",
      "/en/finished-goods/scan?customer=fixture-scope&warehouseId=fx-b",
    );
    // Starting a scan changed nothing shared.
    expect(
      await page.evaluate((key) => localStorage.getItem(key), STORE_KEY),
    ).toBe("fx-a");
  });
});

for (const locale of ["en", "th"] as const) {
  test(`${locale} 320px: the header names the linked warehouse, stably, without a selector`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/${locale}/finished-goods`);
    await ready(page);
    await page.evaluate((key) => localStorage.setItem(key, "fx-a"), STORE_KEY);
    await page.goto(
      `/${locale}/finished-goods/fixture-scope-task?warehouseId=fx-b`,
    );
    await ready(page);
    const header = page.getByTestId("header-warehouse");
    await expect(header).toBeVisible();
    await expect(header).toHaveAttribute("data-linked", "");
    await expect(header).toHaveAttribute("title", "FX-B · Fixture B");
    await expect(header).toContainText("FX-B");
    await expect(header).not.toContainText("FX-A");
    await expect(page.getByRole("combobox")).toHaveCount(0);
    const box = await header.boundingBox();
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(320);
    // Stable across a reload.
    await page.reload();
    await ready(page);
    await expect(header).toHaveAttribute("title", "FX-B · Fixture B");
    expect(await header.boundingBox()).toEqual(box);
  });
}
