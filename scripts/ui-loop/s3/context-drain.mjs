import { assertExactEntryPlan } from "./units-cards-plan.mjs";
import { assertCalibrationPlan } from "./calibration-plan.mjs";
// Finite visual-operation scoped lifetimes; shared accounting/caps are never copied/reset.
import { createAuthDrain } from "./auth-drain.mjs";
import { closeOwnedContext } from "./session-teardown.mjs";
export function createScopedAuthDrains(
  accounting,
  diagnostic = () => {},
  calibrationPlan,
) {
  if (calibrationPlan) {
    if (
      ["units-cards", "initial-series", "setup-series"].includes(
        calibrationPlan.operation,
      )
    )
      assertExactEntryPlan(calibrationPlan);
    else assertCalibrationPlan(calibrationPlan);
  }
  const maximumScopes = calibrationPlan ? calibrationPlan.contexts : 3;
  const scopes = [];
  let frozen = false;
  const freeze = () => {
    frozen = true;
    accounting.freezeAuth();
    for (const scope of scopes) scope.drain.freeze();
  };
  return {
    createScope() {
      if (frozen || scopes.length >= maximumScopes)
        throw Error("Focus drain scope exhausted");
      let localFrozen = false;
      const number = scopes.length + 1;
      const scopedAccounting = {
        ...accounting,
        freezeAuth() {
          localFrozen = true;
        },
        authStart(path) {
          if (localFrozen) throw Error("Context auth delivery frozen");
          return accounting.authStart(path);
        },
        forward(entry, send, canSend) {
          if (localFrozen) throw Error("Context business delivery frozen");
          return accounting.forward(entry, send, canSend);
        },
      };
      const drain = createAuthDrain(scopedAccounting, (event) =>
        diagnostic({ ...event, context: number }),
      );
      const scope = {
        accounting: scopedAccounting,
        drain,
        number,
        context: undefined,
        closing: undefined,
      };
      scopes.push(scope);
      return scope;
    },
    bind(scope, context) {
      if (
        !scopes.includes(scope) ||
        scope.context ||
        scopes.some((s) => s.context === context)
      )
        throw Error("Unowned context drain binding");
      scope.context = context;
    },
    close(context, deadlineMs = 5000) {
      const scope = scopes.find((s) => s.context === context);
      if (!scope) throw Error("Cannot drain unowned context");
      if (scope.closing) return scope.closing;
      scope.drain.freeze();
      scope.closing = (async () => {
        let failure;
        try {
          failure = await scope.drain.drain(deadlineMs);
        } catch {
          accounting.uncertain("Context drain rejected");
          failure = "AuthDrainRejected";
        }
        // Always close transport after drain failure, then settle cancellations.
        try {
          await closeOwnedContext(context, accounting, deadlineMs);
        } catch {
          failure ??= "ContextCloseUnconfirmed";
        }
        try {
          const after = await scope.drain.drain(deadlineMs);
          failure ??= after;
        } catch {
          accounting.uncertain("Context drain rejected");
          failure ??= "AuthDrainRejected";
        }
        if (
          failure ||
          accounting.state.refusals.length ||
          accounting.state.uncertainties.length
        )
          throw Error("Scoped auth teardown unsafe");
      })();
      return scope.closing;
    },
    freeze,
    async drain(deadlineMs = 5000) {
      freeze();
      const results = await Promise.allSettled(
        scopes.map((s) => s.drain.drain(deadlineMs)),
      );
      if (results.some((r) => r.status === "rejected" || r.value)) {
        accounting.uncertain("Scoped final auth drain incomplete");
        return "AuthHandlerIncomplete";
      }
      return null;
    },
    summary() {
      const summaries = scopes.map((s) => ({
        ...s.drain.summary(),
        context: s.number,
      }));
      return {
        frozen,
        pendingHandlers: summaries.reduce((n, s) => n + s.pendingHandlers, 0),
        deliveries: summaries.flatMap((s) =>
          s.deliveries.map((d) => ({ ...d, context: s.context })),
        ),
        cancellations: summaries.flatMap((s) =>
          s.cancellations.map((c) => ({ ...c, context: s.context })),
        ),
        contexts: summaries,
      };
    },
  };
}
