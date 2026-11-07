import { recordSetupDiagnostic } from "./setup-diagnostics.mjs";
// Owned HTTP handlers only; no network/auth/close operations are invented here.
const purposes = new Set([
  "sign-in",
  "auth",
  "environment-touch",
  "auth-cache-write",
  "session-touch",
]);
const errorType = (error) =>
  ["TimeoutError", "AbortError", "TypeError", "Error"].includes(error?.name)
    ? error.name
    : "OtherError";
export function createAuthDrain(accounting, diagnostic = () => {}) {
  const pending = new Set(),
    deliveries = [],
    cancellations = [];
  let frozen = false,
    cancellationSequence = 0,
    rejected = false;
  const emit = (record) => {
    try {
      diagnostic({
        kind: "auth-handler-lifecycle",
        ...record,
        diagnosticTiming: recordSetupDiagnostic(
          accounting,
          "http-lifecycle",
          record,
        ),
      });
    } catch {
      accounting.uncertain("Auth drain diagnostic callback failed");
    }
  };
  return {
    get frozen() {
      return frozen;
    },
    freeze() {
      frozen = true;
      accounting.freezeAuth();
    },
    track(run) {
      const task = Promise.resolve().then(run);
      pending.add(task);
      task.then(
        () => pending.delete(task),
        () => {
          pending.delete(task);
          rejected = true;
          accounting.uncertain("Owned HTTP handler rejected");
        },
      );
      return task;
    },
    delivered(purpose, sequence) {
      if (frozen || !purposes.has(purpose)) throw Error("Auth delivery frozen");
      const record = {
        purpose,
        deliverySequence: sequence,
        phase: "fetch",
        responseComplete: false,
        fulfilled: false,
      };
      deliveries.push(record);
      emit(record);
      return {
        phase(phase) {
          if (
            !["body", "session-identity", "accounted", "fulfill"].includes(
              phase,
            )
          )
            throw Error("Unknown auth phase");
          record.phase = phase;
          if (phase === "accounted") record.responseComplete = true;
          emit(record);
        },
        complete() {
          record.phase = "complete";
          record.fulfilled = true;
          emit(record);
        },
        fail(error) {
          record.errorType = errorType(error);
          emit(record);
        },
      };
    },
    async cancel(purpose, abort) {
      if (!frozen || !purposes.has(purpose))
        throw Error("Invalid shutdown cancellation");
      const record = {
        purpose,
        cancellationSequence: ++cancellationSequence,
        phase: "not-sent",
        abortConfirmed: false,
      };
      cancellations.push(record);
      emit(record);
      try {
        await abort();
        record.abortConfirmed = true;
        emit(record);
      } catch (error) {
        record.errorType = errorType(error);
        emit(record);
        accounting.uncertain("Not-sent auth abort unconfirmed");
        throw error;
      }
    },
    async drain(deadlineMs = 5000) {
      this.freeze();
      let timer;
      const settle = async () => {
        while (pending.size) await Promise.allSettled([...pending]);
        return !rejected &&
          deliveries.every(
            (entry) => entry.responseComplete && entry.fulfilled,
          ) &&
          cancellations.every((entry) => entry.abortConfirmed)
          ? null
          : "AuthHandlerIncomplete";
      };
      let failure;
      try {
        failure = await Promise.race([
          settle(),
          new Promise((resolve) => {
            timer = setTimeout(
              () => resolve("AuthDrainDeadlineExceeded"),
              deadlineMs,
            );
          }),
        ]);
      } catch {
        failure = "AuthDrainRejected";
      } finally {
        clearTimeout(timer);
      }
      if (failure) accounting.uncertain("Owned auth drain incomplete");
      emit({ phase: "drain", failure, pendingHandlers: pending.size });
      return failure;
    },
    summary() {
      return {
        frozen,
        pendingHandlers: pending.size,
        deliveries: deliveries.map((v) => ({ ...v })),
        cancellations: cancellations.map((v) => ({ ...v })),
      };
    },
  };
}
