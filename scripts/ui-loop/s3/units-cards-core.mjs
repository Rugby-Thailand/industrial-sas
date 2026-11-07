// Trusted exact initial-state batch only. No setup/after steps, read faults or writes.
import { assertExactEntryPlan } from "./units-cards-plan.mjs";
import { captureOwnedState } from "./capture-owned-core.mjs";
import { calibrationResultPassed } from "./calibration-core.mjs";
export async function runUnitsCards(
  session,
  { out, privateOut, axeSource, results, assertHealthy },
  capture = captureOwnedState,
) {
  const plan = session.unitsCardsPlan;
  assertExactEntryPlan(plan);
  assertHealthy();
  const storageState = await session.context.storageState(); // In memory only.
  for (const shot of plan.shots) {
    assertHealthy();
    const result = await capture(
      { ...session, storageState },
      shot.screen,
      shot,
      { out, privateOut, axeSource, unitsCardsRole: shot.role },
    );
    results.push({
      ...result,
      role: shot.role,
      coverage: shot.coverage,
      label: shot.label,
      passed: calibrationResultPassed(
        plan.operation === "setup-series" && shot.screen.id === "fg-error"
          ? { ...result, consoleErrors: result.unexpectedConsoleErrors }
          : result,
        shot,
      ),
    });
    assertHealthy();
    if (!results.at(-1).passed)
      throw Error("Units/cards capture failed; stopping exact operation");
  }
}
