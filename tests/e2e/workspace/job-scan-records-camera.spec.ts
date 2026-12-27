import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { barcodePreviewUrl as url } from "../support/barcodePreview";

async function installCamera(page: Page) {
  await page.evaluate(() => {
    window.barcodeFixtureStreams = [];
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext("2d")!;

    const mediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: mediaDevices,
    });
    Object.defineProperty(mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const stream = canvas.captureStream(12);
        window.barcodeFixtureStreams.push(stream);
        let frame = 0;
        const timer = window.setInterval(() => {
          if (!stream.active) {
            window.clearInterval(timer);
            return;
          }
          context.fillStyle = frame++ % 2 ? "#164e63" : "#0e7490";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = "white";
          context.font = "28px sans-serif";
          context.fillText(`Frame ${frame}`, 40, 70);
        }, 100);
        return stream;
      },
    });
  });
}

function activeCameraTracks(page: Page) {
  return page.evaluate(
    () =>
      window.barcodeFixtureStreams
        .flatMap((stream) => stream.getTracks())
        .filter((track) => track.readyState === "live").length,
  );
}

function writeCalls(page: Page) {
  return page.evaluate(() =>
    window.barcodePreview.calls.filter((call) => call.kind === "save"),
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto(`${url}/?screen=records`);
  await expect(page.getByText("FO001")).toBeVisible();
  await installCamera(page);
});

test("saved-record ticket photo search uses the real shutter, preserves retake Back, replaces on retake, and runs a scoped exact search", async ({
  page,
}) => {
  await page.evaluate(() => {
    window.barcodePreview.calls.length = 0;
    window.barcodePreview.config.holdTicketPhotoRead = true;
    window.barcodePreview.config.ticketPhotoReads = [
      {
        ok: true,
        candidates: { factoryOrder: "FO001", productBarcodeText: "PRODUCT-A" },
      },
      {
        ok: true,
        candidates: { factoryOrder: "FO002", productBarcodeText: "PRODUCT-B" },
      },
    ];
  });

  await page
    .getByRole("button", { name: "Search by ticket photo", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Search by ticket photo" });
  const shutter = dialog.getByRole("button", {
    name: "Take photo",
    exact: true,
  });
  await expect(shutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);

  await shutter.click();

  // The captured preview appears before the AI response settles.
  await expect(
    dialog.getByRole("img", { name: "Ticket photo to search" }),
  ).toBeVisible();
  await expect(dialog.getByText("Reading ticket…")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Job No." })).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);

  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(window.barcodePreview.config.releaseTicketPhotoRead),
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    window.barcodePreview.config.releaseTicketPhotoRead?.();
  });

  const jobInput = dialog.getByRole("textbox", { name: "Job No." });
  await expect(jobInput).toHaveValue("FO001");
  await jobInput.fill("FO001-CHECKED");

  const retake = dialog.getByRole("button", {
    name: "Retake photo",
    exact: true,
  });
  await retake.click();
  const retakeDialog = page.getByRole("dialog", { name: "Retake photo" });
  const retakeShutter = retakeDialog.getByRole("button", {
    name: "Take photo",
    exact: true,
  });
  await expect(retakeShutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);

  // Back from retake restores the reviewed photo, corrected code, and focus.
  await page.goBack();
  await expect(retakeDialog).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(
    dialog.getByRole("img", { name: "Ticket photo to search" }),
  ).toBeVisible();
  await expect(jobInput).toHaveValue("FO001-CHECKED");
  await expect(retake).toBeFocused();

  // Capturing a replacement photo through the real retake shutter replaces the review.
  await retake.click();
  await expect(retakeShutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);
  await retakeShutter.click();

  await expect(retakeDialog).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(jobInput).toHaveValue("FO002");

  const aiCalls = await page.evaluate(() =>
    window.barcodePreview.calls.filter(
      (call) => call.kind === "finishedGoods/jobScans:readJobTicketForSearch",
    ),
  );
  expect(aiCalls).toHaveLength(2);
  for (const call of aiCalls) {
    const args = call.args as { imageDataUrl?: string };
    expect(args.imageDataUrl).toMatch(/^data:image\/jpeg;base64,/);
  }

  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("FO002")).toBeVisible();
  await expect(page.getByText("FO001")).toHaveCount(0);

  const listCalls = await page.evaluate(() =>
    window.barcodePreview.calls.filter(
      (call) => call.kind === "finishedGoods/jobScans:listJobScans",
    ),
  );
  expect(listCalls.at(-1)?.args).toMatchObject({
    warehouseId: "demo-warehouse",
    filter: "ALL",
    search: "FO002",
    searchField: "factoryOrder",
    exactCode: true,
  });
  expect(await writeCalls(page)).toEqual([]);
});

test("single-record set and change location Photo AI use the real shutter and guard remap review with Back and zero writes", async ({
  page,
}) => {
  // Set location on an unmapped record.
  await page
    .getByRole("button", { name: "Set location for FO001", exact: true })
    .click();
  const setPicker = page.getByRole("dialog", { name: "Set location" });
  await setPicker
    .getByRole("button", { name: "Photo AI", exact: true })
    .click();
  const aiDialog = page.getByRole("dialog", { name: "Read a location label" });
  const shutter = aiDialog.getByRole("button", {
    name: "Take location photo",
    exact: true,
  });
  await expect(shutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);

  await shutter.click();
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  const code = aiDialog.getByRole("textbox", { name: "Review location code" });
  await expect(code).toHaveValue("F2-L28-18");

  // Retake Back preserves the edited code and releases its stream.
  await code.fill("F2-DRAFT");
  await aiDialog
    .getByRole("button", { name: "Take another photo", exact: true })
    .click();
  const retakeDialog = page.getByRole("dialog", { name: "Take another photo" });
  await expect(
    retakeDialog.getByRole("button", {
      name: "Take location photo",
      exact: true,
    }),
  ).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);
  await page.goBack();
  await expect(retakeDialog).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(code).toHaveValue("F2-DRAFT");

  await code.fill("F2-L28-18");
  await aiDialog
    .getByRole("button", { name: "Use this code", exact: true })
    .click();

  const remapReview = page.getByRole("dialog", {
    name: "Review location change for 1 ticket",
  });
  await expect(remapReview).toBeVisible();
  await expect(remapReview).toContainText("FO001");
  await expect(remapReview).toContainText("F2-L28-18");
  expect(await writeCalls(page)).toEqual([]);

  await page.goBack();
  await expect(remapReview).toHaveCount(0);
  await expect(setPicker).toBeVisible();
  await page.goBack();
  await expect(setPicker).toHaveCount(0);
  expect(await writeCalls(page)).toEqual([]);

  // Change location on a mapped record.
  // The radio itself is only for screen readers: a person taps its words.
  await page.getByText("Location set", { exact: true }).click();
  await expect(
    page.getByRole("radio", { name: "Location set", exact: true }),
  ).toBeChecked();
  await expect(page.getByText("FO002")).toBeVisible();
  await page
    .getByRole("button", { name: "Change location for FO002", exact: true })
    .click();
  const changePicker = page.getByRole("dialog", { name: "Change location" });
  await changePicker
    .getByRole("button", { name: "Photo AI", exact: true })
    .click();
  await expect(shutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);
  await shutter.click();
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(code).toHaveValue("F2-L28-18");
  await aiDialog
    .getByRole("button", { name: "Use this code", exact: true })
    .click();

  await expect(remapReview).toBeVisible();
  await expect(remapReview).toContainText("FO002");
  await expect(remapReview).toContainText("F1-L1");
  await expect(remapReview).toContainText("F2-L28-18");
  expect(await writeCalls(page)).toEqual([]);

  await page.goBack();
  await expect(remapReview).toHaveCount(0);
  await expect(changePicker).toBeVisible();
  await page.goBack();
  await expect(changePicker).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  expect(await writeCalls(page)).toEqual([]);
});

test("bulk record location Photo AI keeps one stream from QR to Photo AI and exits remap review via Back without writing", async ({
  page,
}) => {
  await page.getByRole("checkbox", { name: "Select FO001" }).check();
  await page.getByRole("checkbox", { name: "Select FO003" }).check();
  await page
    .getByRole("button", { name: "Set location for 2 records", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Set location" });
  await expect(picker).toContainText("2 records selected");

  await picker.getByRole("button", { name: "Scan code", exact: true }).click();
  const qr = page.getByRole("dialog", { name: "Scan code", exact: true });
  await expect.poll(() => activeCameraTracks(page)).toBe(1);

  await qr.getByRole("button", { name: "Photo AI", exact: true }).click();
  const aiDialog = page.getByRole("dialog", { name: "Read a location label" });
  const shutter = aiDialog.getByRole("button", {
    name: "Take location photo",
    exact: true,
  });
  await expect(shutter).toBeEnabled();
  await expect.poll(() => activeCameraTracks(page)).toBe(1);

  await shutter.click();
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(
    aiDialog.getByRole("textbox", { name: "Review location code" }),
  ).toHaveValue("F2-L28-18");
  await aiDialog
    .getByRole("button", { name: "Use this code", exact: true })
    .click();

  const remapReview = page.getByRole("dialog", {
    name: "Review location change for 2 tickets",
  });
  await expect(remapReview).toBeVisible();
  await expect(remapReview).toContainText("FO001");
  await expect(remapReview).toContainText("FO003");
  await expect(remapReview).toContainText("F2-L28-18");
  expect(await writeCalls(page)).toEqual([]);

  await page.goBack();
  await expect(remapReview).toHaveCount(0);
  await expect(picker).toBeVisible();
  await page.goBack();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => activeCameraTracks(page)).toBe(0);
  await expect(
    page.getByRole("checkbox", { name: "Select FO001" }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select FO003" }),
  ).toBeChecked();
  expect(await writeCalls(page)).toEqual([]);
});
