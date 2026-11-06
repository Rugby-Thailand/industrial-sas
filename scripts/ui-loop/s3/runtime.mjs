// Read-only server QA: real app history and browser-local drafts. Run under shared lock.
import { expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { withSession } from "./session.mjs";
const loop = process.argv[2];
if (!loop || !/^[\w-]+$/.test(loop)) throw Error("Expected loop identifier");
const dir = `output/ui-loop/s3/loop-${loop}`;
mkdirSync(dir, { recursive: true });
const results = [];
const only = process.env.UI_LOOP_RUNTIME_ONLY;
await withSession(async ({ browser, context, base, fixture }) => {
  const auth = await context.storageState();
  const product = `/en/finished-goods/products/${fixture.s3.product}`;
  const origin =
    "/en/finished-goods?fg=" +
    encodeURIComponent(JSON.stringify({ search: "DEMO" })) +
    "#s3-origin";
  async function run(name, fn) {
    if (only && !name.includes(only)) return;
    const ctx = await browser.newContext({
      storageState: auth,
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    const errors = [];
    const historyTrace = [];
    if (process.env.UI_LOOP_TRACE_HISTORY === "true") {
      await page.exposeBinding("__s3HistoryTrace", (_, entry) => {
        historyTrace.push(entry);
      });
      await page.addInitScript(() => {
        const record = (event, args = []) => {
          void window.__s3HistoryTrace({
            at: Date.now(),
            event,
            args,
            path: location.pathname + location.search + location.hash,
            length: history.length,
            stateKeys: Object.keys(history.state ?? {}),
          });
        };
        for (const method of [
          "pushState",
          "replaceState",
          "go",
          "back",
          "forward",
        ]) {
          const original = history[method].bind(history);
          history[method] = (...args) => {
            record(method, method === "go" ? args : []);
            return original(...args);
          };
        }
        addEventListener("popstate", () => record("popstate"));
        addEventListener("DOMContentLoaded", () => record("DOMContentLoaded"));
      });
    }
    page.on("pageerror", (e) => errors.push(e.message));
    await page.routeWebSocket(
      /(?:127\.0\.0\.1|localhost):3370\/api\//,
      (ws) => {
        const server = ws.connectToServer();
        ws.onMessage((message) => {
          if (JSON.parse(message).type === "Mutation") {
            errors.push("Read-only runtime refused an unexpected mutation");
            ws.close();
            return;
          }
          server.send(message);
        });
        server.onMessage((message) => ws.send(message));
      },
    );
    try {
      await fn(page);
      expect(errors).toEqual([]);
      results.push({ name, passed: true, pageErrors: errors, historyTrace });
    } catch (error) {
      results.push({
        name,
        passed: false,
        error: String(error.message).slice(0, 900),
        pageErrors: errors,
        historyTrace,
      });
      await page
        .screenshot({ path: `${dir}/runtime-${results.length}-failed.png` })
        .catch(() => {});
    } finally {
      await ctx.close();
    }
  }
  const goto = async (page, path) => {
    await page.goto(base + path);
    await expect(page.locator("main h1")).toBeVisible();
  };
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });
  const newProduct = async (page) => {
    await goto(page, origin);
    await page
      .getByRole("link", { name: "Add finished good", exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: "SKU", exact: true }),
    ).toBeVisible();
  };
  await run(
    "Direct new-product header Back uses the safe catalogue parent",
    async (page) => {
      await goto(page, "/en/finished-goods/new");
      await button(page, "Back").click();
      await expect(page).toHaveURL(base + "/en/finished-goods");
    },
  );
  await run(
    "Pristine product Cancel restores query/hash origin and consumes its entry before next Back",
    async (page) => {
      const earlier = "/en/finished-goods#s3-earlier";
      await goto(page, earlier);
      await newProduct(page);
      await button(page, "Cancel").click();
      await expect(page).toHaveURL(base + origin);
      await page.goBack();
      await expect(page).toHaveURL(base + earlier);
    },
  );
  for (const [task, identity] of [
    ["measure", "unmeasured"],
    ["storage", "ready"],
    ["move", "stored"],
    ["stack", "stored"],
  ]) {
    await run(
      `Direct ${task} header Back restores its safe pallet parent`,
      async (page) => {
        const pallet = `/en/finished-goods/pallets/${fixture.s3[identity]}`;
        await goto(page, `${pallet}/${task}`);
        await button(page, "Back").click();
        await expect(page).toHaveURL(base + pallet);
      },
    );
  }
  await run(
    "Valid move preview retains local reason after refresh and header Back restores the unit",
    async (page) => {
      const pallet = `/en/finished-goods/pallets/${fixture.s3.stored}`;
      await goto(page, pallet);
      await goto(page, pallet + "/move");
      const reason = page.getByRole("textbox", {
        name: "Reason (optional)",
        exact: true,
      });
      await reason.fill("S3-LOCAL-MOVE-PREVIEW");
      await page.reload();
      await expect(reason).toHaveValue("S3-LOCAL-MOVE-PREVIEW");
      await button(page, "Back").click();
      await expect(page).toHaveURL(base + pallet);
    },
  );
  await run(
    "Stack limits guard native Back, retain canceled draft and clear after reverting",
    async (page) => {
      const pallet = `/en/finished-goods/pallets/${fixture.s3.stored}`;
      await goto(page, pallet);
      await goto(page, pallet + "/stack");
      const checkbox = page
        .getByRole("checkbox", {
          name: "May support another pallet",
          exact: true,
        })
        .first();
      await expect(checkbox).toBeVisible();
      const initial = await checkbox.isChecked();
      await checkbox.setChecked(!initial);
      await page.goBack();
      const guard = page.getByRole("dialog", {
        name: "Save changes before leaving?",
        exact: true,
      });
      await expect(guard).toBeVisible();
      await guard
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(guard).toHaveCount(0);
      await expect(checkbox).toBeChecked({ checked: !initial });
      await checkbox.setChecked(initial);
      await page.goBack();
      await expect(page).toHaveURL(base + pallet);
    },
  );
  await run(
    "Dirty product Cancel opens confirmation; native Back retains form values",
    async (page) => {
      await newProduct(page);
      await page
        .getByRole("textbox", { name: "SKU", exact: true })
        .fill("S3-LOCAL-DRAFT");
      await button(page, "Cancel").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.getByRole("textbox", { name: "SKU", exact: true }),
      ).toHaveValue("S3-LOCAL-DRAFT");
    },
  );
  await run(
    "Product draft survives refresh and explicit discard restores origin",
    async (page) => {
      await newProduct(page);
      await page
        .getByRole("textbox", { name: "SKU", exact: true })
        .fill("S3-REFRESH-DRAFT");
      await page.reload();
      await expect(
        page.getByRole("textbox", { name: "SKU", exact: true }),
      ).toHaveValue("S3-REFRESH-DRAFT");
      await button(page, "Cancel").click();
      await button(page, "Discard changes").click();
      await expect(page).toHaveURL(base + origin);
    },
  );
  await run(
    "Product dirty discard without refresh restores origin",
    async (page) => {
      await newProduct(page);
      await page
        .getByRole("textbox", { name: "SKU", exact: true })
        .fill("S3-DISCARD-DRAFT");
      await button(page, "Cancel").click();
      await button(page, "Discard changes").click();
      await expect(page).toHaveURL(base + origin);
    },
  );
  await run(
    "Catalogue filters dismiss on native Back without losing search",
    async (page) => {
      await goto(page, origin);
      await button(page, "Filters").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.getByRole("textbox", { name: "Search finished goods" }),
      ).toHaveValue("DEMO");
      await expect(page).toHaveURL(base + origin);
    },
  );
  async function packingReview(page) {
    await goto(page, product);
    await goto(page, product + "/packing");
    await button(page, "Exact measurements (optional)").click();
    for (const [name, value] of [
      ["Batch total quantity", "50"],
      ["Quantity per pallet", "50"],
      ["Length (m)", "1"],
      ["Width (m)", "1"],
      ["Height (m)", "1"],
    ])
      await page.getByRole("spinbutton", { name, exact: true }).fill(value);
    await page.getByRole("checkbox", { name: /I checked this unit/ }).check();
    await button(page, "Review and create").click();
    await expect(
      page.getByRole("dialog", { name: "Review storage units" }),
    ).toBeVisible();
  }
  await run(
    "Packing review Back, Forward and refresh preserve the retained measured draft",
    async (page) => {
      await packingReview(page);
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.getByRole("spinbutton", {
          name: "Batch total quantity",
          exact: true,
        }),
      ).toHaveValue("50");
      await page.goForward();
      await expect(
        page.getByRole("dialog", { name: "Review storage units" }),
      ).toBeVisible();
      await page.goBack();
      await page.reload();
      await expect(
        page.getByRole("spinbutton", {
          name: "Batch total quantity",
          exact: true,
        }),
      ).toHaveValue("50");
    },
  );
  await run(
    "Packing review explicit Close consumes entry before next Back",
    async (page) => {
      await packingReview(page);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Close", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(base + product);
    },
  );
  await run(
    "Batch manager Forward after conditional closure removes its invisible foreground entry",
    async (page) => {
      const batchProduct = `/en/finished-goods/products/${fixture.s3.createdProduct}`;
      await goto(page, origin);
      await goto(page, batchProduct);
      const batch = page
        .locator("main article")
        .filter({ hasText: "DEMO-R26-CREATED" });
      await batch.getByRole("button", { name: /View storage/ }).click();
      await expect(
        page.getByRole("dialog", { name: "Batch details" }),
      ).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(base + batchProduct);
      await page.goForward();
      await expect(page).toHaveURL(base + batchProduct);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(base + origin);
    },
  );
});
const evidence = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  checkedAt: new Date().toISOString(),
  serverWrites: 0,
  persona: "admin",
  locale: "en",
  viewport: "phone",
  only: only ?? null,
  results,
  limits: [
    "No worker-permission browser persona",
    "No physical camera or software keyboard",
    "Pending/completion mutations require separately owned disposable records; not established by this read-only batch",
  ],
};
writeFileSync(
  `${dir}/runtime-qa.json`,
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      passed: results.filter((r) => r.passed).length,
      total: results.length,
      failed: results.filter((r) => !r.passed),
    },
    null,
    2,
  ),
);
if (results.some((r) => !r.passed)) process.exitCode = 1;
