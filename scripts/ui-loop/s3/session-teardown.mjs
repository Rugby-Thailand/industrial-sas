// A stuck browser must not prevent cleanup of the exact owned auth identities.
async function boundedClose(close, deadlineMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve()
        .then(close)
        .then(
          () => null,
          () => "CloseRejected",
        ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve("CloseDeadlineExceeded"), deadlineMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function closeOwnedContext(
  context,
  accounting,
  deadlineMs = 5000,
) {
  const failure = await boundedClose(() => context.close(), deadlineMs);
  if (failure) {
    accounting.uncertain("Owned context closure was not confirmed");
    throw Error(failure);
  }
}

export async function closeOwnedRuntime({
  contexts,
  browser,
  ownedAuth,
  sessionId,
  accounting,
  closeDeadlineMs = 5000,
}) {
  const failures = [];
  const close = async (resource, operation) => {
    const name = await boundedClose(operation, closeDeadlineMs);
    if (name) {
      failures.push({ resource, name });
      // Sticky before auth cleanup begins, even if the close later settles.
      accounting.uncertain(`Owned ${resource} closure was not confirmed`);
    }
  };
  await Promise.all(
    contexts.map((context) => close("context", () => context.close())),
  );
  await close("browser", () => browser.close());
  // This step runs after timeout/rejection as well as successful browser close.
  // Ownership is supplied only by the recorded ticket/sign-in response.
  try {
    failures.push(...(await ownedAuth.close(sessionId)));
  } catch {
    failures.push({ resource: "auth", name: "OwnedCleanupUnconfirmed" });
    accounting.uncertain("Owned auth cleanup did not complete");
  }
  return failures;
}
