// COORDINATOR ONLY: execute inside the designated snapshot/restore lock window.
// This bounded pass exercises product + packing pending/completion, optionally
// reserving its one newly owned unit. Root owns snapshot restoration.
import { expect } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { withSession } from "./session.mjs";
import { captureReserved } from "./reserved-captures.mjs";
import { emptyPosition, emptyFloor } from "./destination-eligibility.mjs";
const [loop, locale, viewport] = process.argv.slice(2);
if (
  !/^[0-9]+$/.test(loop ?? "") ||
  !["th", "en"].includes(locale) ||
  !["phone", "desktop"].includes(viewport)
)
  throw Error("Expected numeric loop, th|en, phone|desktop");
if (
  process.env.UI_LOOP_S3_SNAPSHOT_WINDOW !== "open" ||
  !process.env.UI_LOOP_S3_SNAPSHOT_ID
)
  throw Error("Root snapshot window is required; no mutations authorized");
const owner = readFileSync("/tmp/industrial-sas-ui-heavy.owner", "utf8");
if (!owner.trim()) throw Error("Missing root heavy-lock ownership");
const reservePosition = process.env.UI_LOOP_S3_RESERVE_POSITION;
const reserveZone = process.env.UI_LOOP_S3_RESERVE_ZONE;
if (reservePosition && reserveZone)
  throw Error("Designate exactly one position or one empty floor zone");
const reserveRequested = Boolean(reservePosition || reserveZone);
const proposal = reserveRequested
  ? JSON.parse(
      readFileSync("output/ui-loop/s3/destination-proposal.json", "utf8"),
    )
  : undefined;
const proposedDestination = proposal?.candidates.find((c) =>
  reservePosition
    ? c.supportPositionId === reservePosition
    : c.zoneId === reserveZone && !c.supportPositionId && !c.supportPalletId,
);
if (reserveRequested && !proposedDestination)
  throw Error("Requested destination is not in the reviewed proposal");
if (
  reserveRequested &&
  (!proposal.selectorsVerified ||
    proposal.selectorDestinationKey !==
      `${proposedDestination.zoneId}:${reservePosition ?? "floor"}`)
)
  throw Error("Exact reservation selectors are not verified");
const run = `UIL3-20261106-${loop}-${locale}-${viewport}`;
// The existing saveProduct handler canonicalizes SKU to uppercase. Preserve
// the designated run marker in the name/lot and record its persisted SKU form.
const enteredSku = run + "-P01";
const persistedSku = enteredSku.toUpperCase();
const dir = resolve(`output/ui-loop/s3/mutation-${run}`);
mkdirSync(dir, { recursive: true });
const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
const fg = (key) => messages.FinishedGoods.copy[key];
const report = {
  run,
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  snapshotId: process.env.UI_LOOP_S3_SNAPSHOT_ID,
  locale,
  viewport,
  enteredSku,
  persistedSku,
  destinations: [],
  products: [],
  batches: [],
  units: [],
  placements: [],
  requests: [],
  responses: [],
  safeToRestore: false,
  checks: [],
  pending: [],
  sessionsClosed: false,
  cleanup:
    "Root owns restore and canonical verification; not run by this process",
};
const save = () =>
  writeFileSync(`${dir}/run.json`, JSON.stringify(report, null, 2) + "\n");
const buildSource = JSON.parse(
  readFileSync(`output/ui-loop/s3/loop-${loop}/build-source.json`, "utf8"),
);
const sha = (data) => createHash("sha256").update(data).digest("hex");
function verifyBuild() {
  if (
    readFileSync(".next-loop/BUILD_ID", "utf8").trim() !==
      buildSource.buildId ||
    Object.entries(buildSource.files).some(
      ([path, hash]) => sha(readFileSync(path)) !== hash,
    )
  )
    throw Error("Runtime source differs from recorded production build");
}
verifyBuild();
report.buildId = buildSource.buildId;
report.buildFingerprint = sha(JSON.stringify(buildSource));
save();
try {
  await withSession(
    async ({ browser, context, page, base, query, fixture }) => {
      if (proposal && proposal.warehouseId !== fixture.warehouseId)
        throw Error("Destination warehouse mismatch");
      async function verifiedDestination(palletId) {
        const listed = await query("finishedGoods/workflow:recommend", {
          palletId,
          view: "list",
        });
        const candidate =
          listed.ok &&
          listed.value.candidates.find(
            (c) =>
              c.zoneId === proposedDestination.zoneId &&
              c.supportPositionId === reservePosition &&
              !c.supportPalletId,
          );
        if (
          !candidate ||
          candidate.measuredAreaPartial ||
          !candidate.checks.boundary ||
          !candidate.checks.height ||
          !candidate.checks.collision ||
          candidate.checks.storageCondition === "MISMATCH"
        )
          throw Error("Exact reviewed position is no longer eligible");
        const zone = await query("finishedGoods/workflow:recommendationZone", {
          palletId,
          zoneId: candidate.zoneId,
        });
        if (
          !zone.ok ||
          !zone.value ||
          !(reservePosition
            ? emptyPosition(candidate, zone.value)
            : emptyFloor(candidate, zone.value))
        )
          throw Error("Exact reviewed destination is not freshly empty");
        return { ...candidate, ...zone.value };
      }
      if (reserveRequested) {
        report.destinationBaseline = await verifiedDestination(
          fixture.s3.ready,
        );
        save();
      }
      let authorizedReservation;
      await page.setViewportSize(
        viewport === "phone"
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
      );
      await page.emulateMedia({
        colorScheme: locale === "th" ? "light" : "dark",
      });
      const existing = await query("finishedGoods/workflow:list", {});
      if (
        !existing.ok ||
        existing.value.products.some(
          (p) =>
            p.sku.toUpperCase().startsWith(run.toUpperCase()) ||
            p.name.startsWith(run),
        )
      )
        throw Error("Run prefix is not absent");
      const allowed = new Set([
        "finishedGoods/workflow:saveProduct",
        "finishedGoods/batches:commitBatch",
        ...(reserveRequested ? ["finishedGoods/workflow:reserve"] : []),
      ]);
      let held = null;
      let release = null;
      let forwardPending = false;
      await page.routeWebSocket(
        /(?:127\.0\.0\.1|localhost):3370\/api\//,
        (ws) => {
          const server = ws.connectToServer();
          const refuse = (message) => {
            report.transportRefusal = message;
            save();
            ws.close();
          };
          ws.onMessage((message) => {
            const parsed = JSON.parse(message);
            if (parsed.type === "Mutation") {
              const path = parsed.udfPath.replace(".js:", ":");
              const args = parsed.args[0];
              if (args.warehouseId !== fixture.warehouseId)
                return refuse("Warehouse ownership refusal");
              if (!allowed.has(path))
                return refuse(`Unexpected mutation ${path}`);
              if (
                path.endsWith(":saveProduct") &&
                (args.productId ||
                  args.sku !== enteredSku ||
                  args.name !== run + " product")
              )
                return refuse("Product ownership refusal");
              if (
                path.endsWith(":commitBatch") &&
                (args.productId !== report.products[0] ||
                  args.lot !== run + "-B01" ||
                  args.batchId ||
                  args.totalQuantity !== 1 ||
                  !Array.isArray(args.packages) ||
                  args.packages.length !== 1 ||
                  args.packages[0].quantity !== 1)
              )
                return refuse("Batch ownership refusal");
              if (
                path.endsWith(":reserve") &&
                (!authorizedReservation ||
                  args.palletId !== report.units[0]?.id ||
                  args.supportPalletId ||
                  Object.entries(authorizedReservation).some(
                    ([key, value]) => args[key] !== value,
                  ))
              )
                return refuse("Reservation ownership or geometry refusal");
              report.requests.push({
                path,
                requestId: args.requestId,
                transportRequestId: parsed.requestId,
              });
              if (report.requests.filter((r) => r.path === path).length > 1)
                return refuse("No write retries allowed in this pass");
              held = { message, requestId: parsed.requestId, path };
              report.pending = [
                { path, requestId: parsed.requestId, forwarded: false },
              ];
              save();
              release = () => {
                forwardPending = true;
                report.pending[0].forwarded = true;
                save();
                server.send(message);
              };
              return;
            }
            server.send(message);
          });
          server.onMessage((message) => {
            const parsed = JSON.parse(message);
            if (
              parsed.type === "MutationResponse" &&
              held?.requestId === parsed.requestId
            ) {
              report.responses.push({
                path: held.path,
                transportRequestId: parsed.requestId,
                response: parsed,
              });
              report.pending = [];
              forwardPending = false;
              save();
            }
            ws.send(message);
          });
        },
      );
      const button = (name) => page.getByRole("button", { name, exact: true });
      async function pendingCheck(kind) {
        await expect.poll(() => held?.path ?? "").toContain(kind);
        const url = page.url();
        await page.goBack();
        await expect(page).toHaveURL(url);
        await page.screenshot({
          path: `${dir}/${kind}-pending.png`,
          animations: "disabled",
        });
        report.checks.push({
          name: kind + " blocks native Back while write is held",
          passed: true,
          kind: "real mutation request held before backend delivery",
        });
        save();
        release();
      }
      try {
        await page.goto(base + `/${locale}/finished-goods`);
        await page
          .getByRole("link", { name: fg("add-finished-good"), exact: true })
          .click();
        await page
          .getByRole("textbox", { name: fg("sku"), exact: true })
          .fill(enteredSku);
        await page
          .getByRole("textbox", { name: fg("product-name"), exact: true })
          .fill(run + " product");
        await button(fg("next-packing")).click();
        await pendingCheck("saveProduct");
        await expect(page).toHaveURL(/\/products\/[^/]+\/packing/);
        const productId = new URL(page.url()).pathname.split("/").at(-2);
        report.products.push(productId);
        held = null;
        save();
        const product = await query("finishedGoods/workflow:getProduct", {
          productId,
        });
        if (
          !product.ok ||
          product.value.sku !== persistedSku ||
          product.value.name !== run + " product"
        )
          throw Error("Created product readback mismatch");
        report.checks.push({
          name: "Product completion reaches owned packing route and saved data reads back",
          passed: true,
        });
        save();
        await button(fg("exact-measurements-optional")).click();
        await page
          .getByRole("spinbutton", {
            name: fg("batch-total-quantity"),
            exact: true,
          })
          .fill("1");
        await page
          .getByRole("spinbutton", {
            name:
              fg("quantity-per") +
              (locale === "th" ? "" : " ") +
              fg("pallet-4bb673").toLowerCase(),
            exact: true,
          })
          .fill("1");
        await page
          .getByRole("textbox", { name: fg("batch-lot-optional"), exact: true })
          .fill(run + "-B01");
        for (const key of ["length", "width", "height"])
          await page
            .getByRole("spinbutton", {
              name: fg(key) + " (" + fg("m") + ")",
              exact: true,
            })
            .fill("1");
        await page
          .getByRole("checkbox", {
            name: fg(
              "i-checked-this-unit-s-actual-outer-dimensions-including-its-base-and-pac",
            ),
            exact: true,
          })
          .check();
        await button(fg("review-and-create")).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await page.goBack();
        await expect(dialog).toHaveCount(0);
        await expect(
          page.getByRole("spinbutton", {
            name: fg("batch-total-quantity"),
            exact: true,
          }),
        ).toHaveValue("1");
        await button(fg("review-and-create")).click();
        await dialog
          .getByRole("button", {
            name: locale === "en" ? /^Confirm create / : /^ยืนยันสร้าง /,
          })
          .click();
        await pendingCheck("commitBatch");
        await expect(
          page.getByRole("heading", {
            name: fg("storage-units-created"),
            exact: true,
          }),
        ).toBeVisible({ timeout: 30000 });
        const batches = await query(
          "finishedGoods/batches:pageProductBatches",
          {
            productId,
            pageSize: 20,
          },
        );
        if (
          !batches.ok ||
          batches.value.status !== "ready" ||
          batches.value.page.length !== 1
        )
          throw Error("Expected exactly one owned batch");
        const batchId = batches.value.page[0].batch._id;
        report.batches.push(batchId);
        save();
        const detail = await query("finishedGoods/batches:getBatch", {
          batchId,
        });
        if (
          !detail.ok ||
          detail.value.batch.productId !== productId ||
          detail.value.batch.lot !== run + "-B01"
        )
          throw Error("Batch ownership readback mismatch");
        const rows = await query("finishedGoods/workflow:list", {});
        if (!rows.ok) throw Error("Unit readback failed");
        const units = rows.value.pallets.filter(
          (p) => p.productId === productId,
        );
        if (units.length !== 1 || units[0].preparationBatchId !== batchId)
          throw Error("Expected exactly one owned generated unit");
        report.units.push(
          ...units.map((p) => ({
            id: p._id,
            code: p.code,
            batchId: p.preparationBatchId,
          })),
        );
        save();
        await page.screenshot({
          path: `${dir}/packing-completed.png`,
          animations: "disabled",
        });
        await page.reload();
        await expect(
          page.getByRole("heading", {
            name: fg("storage-units-created"),
            exact: true,
          }),
        ).toBeVisible();
        report.checks.push({
          name: "Packing creates exactly one owned batch/unit and terminal completion survives refresh",
          passed: true,
        });
        await page.goBack();
        await expect(page).toHaveURL(base + `/${locale}/finished-goods`);
        await expect(page.getByRole("dialog")).toHaveCount(0);
        report.checks.push({
          name: "Completed product and packing entries do not reopen on the next native Back",
          passed: true,
        });
        save();
        if (reserveRequested) {
          const unitId = report.units[0].id;
          const destination = await verifiedDestination(unitId);
          report.destinations.push(destination);
          authorizedReservation = Object.fromEntries(
            ["zoneId", "supportPositionId", "xMm", "yMm", "rotation"].map(
              (key) => [key, destination[key]],
            ),
          );
          save();
          await page.goto(
            `${base}/${locale}/finished-goods/pallets/${unitId}/storage`,
          );
          const search = page.getByRole("textbox", {
            name:
              locale === "en" ? "Search storage locations" : "ค้นหาจุดจัดเก็บ",
            exact: true,
          });
          await search.fill(
            destination.supportLabel ??
              destination.supportCode ??
              destination.locationName,
          );
          const option = page
            .getByRole("region", { name: fg("location-options"), exact: true })
            .getByRole("button")
            .filter({ hasText: destination.locationName })
            .filter({
              hasText:
                destination.supportLabel ??
                destination.supportCode ??
                destination.locationName,
            });
          await expect(option).toHaveCount(1);
          await option.click();
          held = null;
          await button(fg("reserve-this-position")).click();
          await pendingCheck("reserve");
          await expect(page).toHaveURL(
            `${base}/${locale}/finished-goods/pallets/${unitId}`,
          );
          const saved = await query("finishedGoods/workflow:getPallet", {
            palletId: unitId,
          });
          if (
            !saved.ok ||
            saved.value.pallet.status !== "RESERVED" ||
            !saved.value.destination ||
            saved.value.placement?.supportPositionId !== reservePosition ||
            saved.value.placement?.zoneId !== destination.zoneId
          )
            throw Error("Owned reservation readback mismatch");
          report.placements.push(saved.value.placement._id);
          report.checks.push({
            name: "Owned reservation pending Back and actual completion/readback",
            passed: true,
          });
          save();
          report.supplementalCapture = await captureReserved({
            browser,
            context,
            base,
            unitId,
            dir,
            provenance: {
              sourceCommit: report.sourceCommit,
              buildId: report.buildId,
              buildFingerprint: report.buildFingerprint,
              snapshotId: report.snapshotId,
              run,
              loop: Number(loop),
              stage: 3,
            },
          });
          verifyBuild();
          save();
        }
        if (forwardPending || report.pending.length)
          throw Error("Unexpected pending operation at close");
      } finally {
        // Never leave a delivered write unresolved when root starts restoring.
        if (forwardPending) {
          await expect
            .poll(() => forwardPending, { timeout: 60000 })
            .toBe(false);
        }
        report.pending = []; // An unforwarded request dies with this browser.
        report.safeToRestore = !forwardPending;
        save();
      }
    },
    {
      onClosed: () => {
        report.sessionsClosed = true;
        save();
      },
    },
  );
  report.finished = true;
  save();
} catch (error) {
  report.error = String(error.message).replace(
    /__clerk_ticket=[^&\s]+/g,
    "__clerk_ticket=[redacted]",
  );
  report.finished = false;
  save();
  process.exitCode = 1;
}
console.log(
  JSON.stringify(
    {
      run,
      finished: report.finished,
      checks: report.checks,
      counts: {
        products: report.products.length,
        batches: report.batches.length,
        units: report.units.length,
      },
      sessionsClosed: report.sessionsClosed,
      error: report.error,
    },
    null,
    2,
  ),
);
