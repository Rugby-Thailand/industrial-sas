import { assertSetupShot } from "./setup-series-plan.mjs";
import { localStateCheckpoint } from "./setup-local-state.mjs";
const localized = (v, locale) =>
  typeof v === "object" && v !== null ? v[locale] : v;
// No caller-provided action or terminal mutation. Only the pinned ordered steps.
export async function runSetupSteps(page, shot, session, context) {
  assertSetupShot(shot);
  session.setupDiagnosticStart?.();
  const trace = [];
  await localStateCheckpoint(page);
  for (const [index, step] of shot.screen.steps.entries()) {
    if (
      page.url() !==
      (shot.entry.foreground && index > shot.entry.foreground.openingStep
        ? await session.setupCaptureUrl(context)
        : session.base +
          (index && shot.screen.id === "fg-error" ? shot.finalPath : shot.path))
    )
      throw Error("Setup URL changed before planned step");
    const [kind, value] = Object.entries(step)[0];
    const target = (v) => setupTarget(page, v, shot.locale).first();
    const opensForeground = shot.entry.foreground?.openingStep === index;
    if (opensForeground) await session.armSetupForeground(context, index);
    if (shot.screen.id === "fg-error" && index === 0) {
      const link = page.locator(`main a[href="${shot.finalPath}"]`);
      if ((await link.count()) !== 1)
        throw Error("Exact designated product link is not unique");
      await session.armSetupTransition(context);
      await link.click({ timeout: 30_000 });
      await page.waitForURL(session.base + shot.finalPath, { timeout: 30_000 });
      await session.finishSetupTransition(context);
    } else
      switch (kind) {
        case "click":
          await target(value).click({ timeout: 30_000 });
          break;
        case "fill":
          await target(value[0]).fill(localized(value[1], shot.locale));
          if (
            (await target(value[0]).inputValue()) !==
            localized(value[1], shot.locale)
          )
            throw Error(
              "Setup input readback differs from exact manifest value",
            );
          break;
        case "scroll":
          await target(value).scrollIntoViewIfNeeded();
          break;
        case "wait":
          await page.waitForTimeout(value);
          break;
        case "waitFor":
          await target(value).waitFor({ state: "visible", timeout: 60_000 });
          break;
        default:
          throw Error("Unplanned setup action");
      }
    if (opensForeground) await session.finishSetupForeground(context);
    await localStateCheckpoint(page);
    const foregrounds = await page.locator('[role="dialog"]:visible').count();
    if (foregrounds > shot.entry.foregroundEntriesMaximum)
      throw Error("Setup foreground ceiling exceeded");
    trace.push({ index, kind, foregrounds, completed: true });
  }
  return trace;
}
export async function restoreSetupLocalState(page, deadlineMs = 5000) {
  let timer;
  try {
    return await Promise.race([
      localStateCheckpoint(page, true),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Local-state restore deadline")),
          deadlineMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Selector comes only from the hash-pinned manifest; arm checks uniqueness before click.
export function setupTarget(page, v, locale) {
  return typeof v === "string"
    ? page.locator(v)
    : v.text
      ? page.getByText(localized(v.text, locale))
      : page.getByRole(v.role, {
          name: localized(v.name, locale),
          exact: false,
        });
}
