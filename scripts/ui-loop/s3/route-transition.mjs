// Compatibility-only passive SDK reference proof. No auth call or JWT access.
export function installCompatibilityRouteObserver() {
  let snapshot;
  Object.defineProperty(globalThis, "__s3ObserveCompatibilityRoute", {
    value: ({ sessionId, orgId, documentToken, expectedUrl, bind }) => {
      const descriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        "__s3DocumentToken",
      );
      const clerk = globalThis.Clerk;
      const client = clerk?.client;
      const sessions = client?.sessions;
      const matches = Array.isArray(sessions)
        ? sessions.filter((entry) => entry?.id === sessionId)
        : [];
      const owned = matches.length === 1 ? matches[0] : undefined;
      const active = clerk?.session;
      if (
        typeof sessionId !== "string" ||
        !sessionId ||
        typeof orgId !== "string" ||
        !orgId ||
        typeof documentToken !== "string" ||
        descriptor?.value !== documentToken ||
        descriptor.writable !== false ||
        descriptor.configurable !== false ||
        globalThis.location?.href !== expectedUrl ||
        !owned ||
        active?.id !== sessionId ||
        owned.lastActiveOrganizationId !== orgId
      )
        return false;
      const now = {
        clerk,
        client,
        sessions,
        owned,
        active,
        sessionId,
        orgId,
        documentToken,
        expectedUrl,
      };
      if (bind) {
        if (snapshot) return false;
        snapshot = now;
        return true;
      }
      return Boolean(
        snapshot && Object.keys(now).every((key) => snapshot[key] === now[key]),
      );
    },
  });
}
export async function observeCompatibilityRoute(args) {
  if ((await globalThis.__s3DocumentReady) !== true) return false;
  return globalThis.__s3ObserveCompatibilityRoute?.(args) === true;
}
