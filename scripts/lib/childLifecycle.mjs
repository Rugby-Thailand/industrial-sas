const DEFAULT_GRACE_MS = 5_000;

const hasExited = (child) =>
  child.exitCode !== null || child.signalCode !== null;

function stopChild(
  child,
  { signal = "SIGTERM", graceMs = DEFAULT_GRACE_MS } = {},
) {
  return new Promise((resolve) => {
    let killTimer;

    const finish = () => {
      clearTimeout(killTimer);
      child.off("close", finish);
      resolve();
    };

    child.once("close", finish);

    if (hasExited(child)) {
      finish();
      return;
    }

    try {
      child.kill(signal);
    } catch {
      // Reaped between the check and the call. `close` still arrives.
    }

    killTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Gone in the meantime; `close` resolves us.
      }
    }, graceMs);
    killTimer.unref();
  });
}

export function createChildRegistry() {
  const children = new Set();

  return {
    track(child) {
      children.add(child);
      child.once("close", () => children.delete(child));
      return child;
    },

    size: () => children.size,

    async stopAll(options) {
      await Promise.all(
        [...children].map((child) => stopChild(child, options)),
      );
    },
  };
}
