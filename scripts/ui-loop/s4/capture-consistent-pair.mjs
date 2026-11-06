// Capture-only retries. Callers supply real browser observations and persistence.
// No navigation, auth, data mutation, or scoring is performed here.
export async function captureConsistentPair({
  waitUntilReady,
  readState,
  ready,
  readAria,
  screenshot,
  observe,
  retainAttempt,
  accept,
  attempts = 3,
}) {
  const records = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await waitUntilReady();
    } catch (error) {
      // The named gate refused before any PNG. Preserve its actual timeout
      // observations without publishing an image or treating later ARIA as pixels.
      const before = await readState();
      const beforeAria = await readAria();
      await retainAttempt(
        {
          attempt,
          accepted: false,
          reason: "Named capture state did not become ready",
          before,
          error: error instanceof Error ? error.message : String(error),
        },
        { beforeAria },
      );
      throw error;
    }
    const stop = await observe();
    let stopped = false;
    let retained = false;
    const assets = {};
    const finishObservation = async () => {
      stopped = true;
      return stop();
    };
    try {
      const beforeAria = await readAria();
      assets.beforeAria = beforeAria;
      // Nothing awaits between the final semantic gate and the screenshot call.
      const before = await readState();
      if (!ready(before)) {
        const observation = await finishObservation();
        const record = {
          attempt,
          before,
          observation,
          accepted: false,
          reason: "State changed before screenshot",
        };
        records.push(record);
        retained = true;
        await retainAttempt(record, assets);
        continue;
      }
      const png = await screenshot();
      assets.png = png;
      const aria = await readAria();
      assets.aria = aria;
      const after = await readState();
      const observation = await finishObservation();
      const accepted =
        ready(after) &&
        JSON.stringify(before) === JSON.stringify(after) &&
        beforeAria === aria &&
        !observation.pendingSeen &&
        !observation.textChanged;
      const record = {
        attempt,
        before,
        after,
        observation,
        accepted,
        ...(accepted
          ? {}
          : {
              reason:
                "Named semantic state or accessibility content changed during capture",
            }),
      };
      records.push(record);
      retained = true;
      await retainAttempt(record, assets);
      if (accepted) {
        await accept({ png, aria });
        return records;
      }
    } catch (error) {
      // An infrastructure error is not a state transition: retain what exists
      // and abort, rather than retrying navigation or publishing partial assets.
      if (!retained) {
        await retainAttempt(
          {
            attempt,
            accepted: false,
            reason: "Capture operation failed",
            error: error instanceof Error ? error.message : String(error),
          },
          assets,
        );
      }
      throw error;
    } finally {
      if (!stopped) await stop();
    }
  }
  throw new Error(
    `No consistent PNG/ARIA pair after ${attempts} capture-only attempts`,
  );
}
