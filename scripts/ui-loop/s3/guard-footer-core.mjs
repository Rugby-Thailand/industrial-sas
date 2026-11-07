// Actual caller actions, not a screenshot mock. OFFLINE preparation only.
// The route bridge must implement the separately reviewed exact route witness;
// no generic session bypass, page WebSocket route, or shared signIn is used here.
import { assertGuardCase } from "./guard-footer-plan.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { localStateCheckpoint } from "./setup-local-state.mjs";
const sku = "S3-UNSAVED-DRAFT";
async function value(page, plan) {
  const field = page.getByRole("textbox", {
    name: plan.labels.sku,
    exact: true,
  });
  if ((await field.inputValue()) !== sku)
    throw Error("Caller draft was not retained");
}
export async function inspectCallerFooter(page, plan) {
  assertGuardCase(plan);
  const dialog = page.getByRole("dialog");
  if ((await dialog.count()) !== 1) throw Error("Caller foreground ambiguous");
  const controls = dialog.locator("button:visible:not(:disabled)");
  const count = await controls.count();
  if (count < 2 || count > 4) throw Error("Unexpected caller footer controls");
  const rects = await controls.evaluateAll((nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect(),
        s = getComputedStyle(node);
      return {
        label: node.textContent?.trim() || node.getAttribute("aria-label"),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        visible: r.width > 0 && r.height > 0,
        fontSize: s.fontSize,
      };
    }),
  );
  if (
    rects.some(
      (r) =>
        !r.visible ||
        r.x < 0 ||
        r.x + r.width > plan.width + 1 ||
        r.y < 0 ||
        r.y + r.height > plan.height + 1,
    )
  )
    throw Error("Caller action outside viewport");
  const tabs = [];
  await controls.first().focus();
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    const focused = await dialog.evaluate((node) => {
      const active = document.activeElement,
        r = active?.getBoundingClientRect();
      return {
        inside: node.contains(active),
        visible: !!r && r.width > 0 && r.height > 0,
        label:
          active?.textContent?.trim() || active?.getAttribute("aria-label"),
        focusVisible: active?.matches(":focus-visible") === true,
      };
    });
    if (!focused.inside || !focused.visible || !focused.focusVisible)
      throw Error("Caller keyboard focus escaped or invisible");
    tabs.push({ key, ...focused });
  }
  return { target: plan.target, rects, tabs };
}
export async function runGuardFooterCase(
  page,
  plan,
  { routes, pending, capture, assertHealthy },
) {
  assertGuardCase(plan);
  assertHealthy();
  const result = {
    role: plan.role,
    target: plan.target,
    checkpoints: [],
    businessDeliveries: 0,
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialogButton = (name) =>
    page.getByRole("dialog").getByRole("button", { name, exact: true });
  const noDialog = () =>
    page.getByRole("dialog").waitFor({ state: "hidden", timeout: 10000 });
  const returnedFocus = async (name, expected) => {
    const actual = await page.evaluate(() => {
      const el = document.activeElement,
        r = el?.getBoundingClientRect();
      return {
        tag: el?.tagName ?? null,
        label: el?.textContent?.trim() || el?.getAttribute("aria-label") || "",
        visible: !!r && r.width > 0 && r.height > 0,
        insideDialog: !!el?.closest('[role="dialog"]'),
        insideMain: !!el?.closest("main"),
      };
    });
    const restored = expected
      ? await expected.evaluate((el) => document.activeElement === el)
      : null;
    (result.returnFocus ??= []).push({
      phase: name,
      ...actual,
      expectedOpenerRestored: restored,
    });
    if (expected && (!restored || !actual.visible || actual.insideDialog))
      throw Error("Caller Close did not restore visible opener focus");
  };
  const check = async (name) => {
    assertHealthy();
    await localStateCheckpoint(page);
    result.checkpoints.push(name);
  };
  await routes.initial(page);
  if (plan.id === "packing-review-back-close") {
    await routes.next(page, "goto");
    const setup = loadSetupBatch(3).shots.find(
      (s) =>
        s.screen.id === "fg-packing-review" &&
        s.locale === plan.locale &&
        s.viewport === plan.viewport,
    );
    // Same frozen step sequence, with only the separately pinned origin query/hash.
    // This adapter does not use runSetupSteps' exact initial URL check; each action
    // below is enumerated from the matching hashed setup definition.
    for (const step of setup.screen.steps) {
      const [kind, arg] = Object.entries(step)[0];
      const label = (v) => (typeof v === "object" ? v[plan.locale] : v);
      const target = (v) =>
        typeof v === "string"
          ? page.locator(v).first()
          : page.getByRole(v.role, { name: label(v.name) }).first();
      if (kind === "fill") await target(arg[0]).fill(label(arg[1]));
      else if (kind === "click") await target(arg).click();
      else if (kind === "waitFor") await target(arg).waitFor();
      else throw Error("Unexpected packing review step");
    }
    result.footer = await inspectCallerFooter(page, plan);
    await capture(page, result);
    await check("packing-review-open");
    await page.goBack();
    await noDialog();
    await returnedFocus("packing-native-back", button(plan.labels.review));
    await routes.assertCurrent(page);
    const total = page.getByRole("spinbutton", {
      name:
        plan.locale === "th"
          ? "จำนวนสินค้ารวมของชุดนี้"
          : "Batch total quantity",
    });
    if ((await total.inputValue()) !== "50")
      throw Error("Packing Back lost quantity");
    await button(plan.labels.review).click();
    await dialogButton(plan.labels.close).click();
    await noDialog();
    await returnedFocus("packing-close", button(plan.labels.review));
    await routes.next(page, "back");
    await check("packing-close-next-back");
  } else {
    if (plan.id !== "product-global-pending-guard")
      await routes.next(page, "goto");
    await routes.next(page, "editor-link");
    await page
      .getByRole("textbox", { name: plan.labels.sku, exact: true })
      .fill(sku);
    if (plan.storageFailure) {
      const lease = await localStateCheckpoint(page);
      if (lease.entries[0].failedWrites < 1 || lease.entries[0].writes !== 0)
        throw Error("Global guard storage-failure precondition absent");
    }
    if (plan.unsentPending) {
      if (!pending) throw Error("Exact unsent interception absent");
      pending.arm();
      await button(plan.labels.saveDraft).click();
      await pending.waitHeld();
      await page.goBack();
      await page.getByTestId("navigation-guard-pending").waitFor();
      if (await dialogButton(plan.labels.guardDiscard).isEnabled())
        throw Error("Pending discard is enabled");
      result.footer = await inspectCallerFooter(page, plan);
      await capture(page, result);
      await dialogButton(plan.labels.guardKeep).click();
      await noDialog();
      await returnedFocus("global-keep");
      await value(page, plan);
      await routes.assertCurrent(page);
      await page.goBack();
      await page.getByTestId("navigation-guard-pending").waitFor();
      await dialogButton(plan.labels.guardClose).click();
      await noDialog();
      await returnedFocus("global-pending-close");
      await routes.assertCurrent(page);
      await page.goBack();
      await page.getByTestId("navigation-guard-pending").waitFor();
      await dialogButton(plan.labels.guardKeep).click();
      await noDialog();
      await returnedFocus("global-keep");
      await routes.assertCurrent(page);
      await pending.rejectLocally();
      await button(plan.labels.saveDraft).waitFor();
      if (!(await button(plan.labels.saveDraft).isEnabled()))
        throw Error("Unsent pending state did not settle");
      result.pending = pending.summary();
      if (!result.pending.settled || result.pending.businessDeliveries !== 0)
        throw Error("Unsent cleanup incomplete");
      await check("pending-kept-closed-rejected-locally");
    } else if (plan.storageFailure) {
      await page.goBack();
      await page.getByRole("dialog").waitFor();
      result.footer = await inspectCallerFooter(page, plan);
      await capture(page, result);
      await dialogButton(plan.labels.guardKeep).click();
      await noDialog();
      await returnedFocus("global-keep");
      await value(page, plan);
      await routes.assertCurrent(page);
      await routes.armNext(page);
      await page.goBack();
      await page.getByRole("dialog").waitFor();
      await dialogButton(plan.labels.guardDiscard).click();
      await routes.settleNext(page);
      await noDialog();
      await routes.next(page, "back");
      await check("global-keep-discard-next-back");
    } else {
      await button(plan.labels.cancel).click();
      await page.getByRole("dialog").waitFor();
      result.footer = await inspectCallerFooter(page, plan);
      await capture(page, result);
      if (plan.id === "product-own-cancel-keep-discard") {
        await dialogButton(plan.labels.continue).click();
        await noDialog();
        await returnedFocus("product-continue", button(plan.labels.cancel));
        await value(page, plan);
        await button(plan.labels.cancel).click();
        await routes.armNext(page);
        await dialogButton(plan.labels.discard).click();
        await routes.settleNext(page);
        await noDialog();
        await routes.next(page, "back");
        await check("caller-keep-discard-next-back");
      } else {
        await dialogButton(plan.labels.close).click();
        await noDialog();
        await returnedFocus("product-close", button(plan.labels.cancel));
        await value(page, plan);
        await routes.next(page, "back");
        if (plan.id === "product-forward-remount-retained") {
          await routes.next(page, "forward");
          await value(page, plan);
          await routes.next(page, "reload");
          await value(page, plan);
          await routes.next(page, "back");
        }
        await routes.next(page, "back");
        await check("caller-close-next-back-forward-remount");
      }
    }
  }
  result.routes = routes.summary();
  if (!result.routes.complete) throw Error("Guard route plan incomplete");
  assertHealthy();
  return result;
}
