// Exactly eight initial-state captures. No setup/after steps, read faults or writes.
import { assertCalibrationPlan } from "./calibration-plan.mjs";
import { captureOwnedState } from "./capture-owned-core.mjs";
export function calibrationResultPassed(result, shot) {
  const p = result.presentation;
  return (
    !result.error &&
    result.png?.width === shot.width * shot.deviceScaleFactor &&
    result.png.height === shot.height * shot.deviceScaleFactor &&
    result.overflowPx === 0 &&
    result.consoleErrors?.length === 0 &&
    Array.isArray(result.axe) &&
    !result.axe.some((v) => ["serious", "critical"].includes(v.impact)) &&
    result.semanticStability?.matches === true &&
    result.semanticStability.exactUrl === true &&
    p?.width === shot.width &&
    p.height === shot.height &&
    p.deviceScaleFactor === shot.deviceScaleFactor &&
    p.dark === (shot.theme === "dark") &&
    p.lang === shot.locale
  );
}
export async function runCalibration(
  session,
  { out, privateOut, axeSource, results, assertHealthy },
  capture = captureOwnedState,
) {
  const plan = session.calibrationPlan;
  assertCalibrationPlan(plan);
  assertHealthy();
  const storageState = await session.context.storageState(); // In memory only.
  for (const shot of plan.shots) {
    assertHealthy();
    const result = await capture(
      { ...session, storageState },
      shot.screen,
      shot,
      { out, privateOut, axeSource, calibrationRole: shot.role },
    );
    results.push({
      ...result,
      role: shot.role,
      passed: calibrationResultPassed(result, shot),
    });
    assertHealthy();
    if (!results.at(-1).passed)
      throw Error("Calibration capture failed; stopping exact operation");
  }
}
