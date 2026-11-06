// Every owned closer is attempted, even after another closer fails or stalls.
// A deadline is an uncertainty result, never evidence that a resource closed.
export async function bounded(operation, ms = 10000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Owned resource deadline exceeded")),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function drainOwned({
  contexts,
  revokeSession,
  closeBrowser,
  transport,
  guard,
  timeoutMs = 10000,
}) {
  const failures = [];
  const attempt = async (name, fn) => {
    try {
      await bounded(fn, timeoutMs);
      return true;
    } catch {
      failures.push(name);
      return false;
    }
  };
  const closed = await Promise.all(
    contexts.map((context, index) =>
      attempt(`context-${index}`, () => context.close()),
    ),
  );
  const sessionRevoked = await attempt("owned-session", revokeSession);
  const browserClosed = await attempt("owned-browser", closeBrowser);
  const http = await transport.drain(timeoutMs);
  const closures = {
    contextsClosed: closed.every(Boolean),
    sessionRevoked,
    browserClosed,
    inFlightHttp: http.inFlightHttp,
  };
  return { ...closures, failures, ...guard.assessDrain(closures) };
}
