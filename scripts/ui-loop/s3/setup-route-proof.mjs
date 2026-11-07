// Exactly one armed fg-error catalogue -> designated product SPA transition.
// SDK objects and immutable document identity survive; no auth call/token read.
export function installSetupRouteObserver() {
  let proof;
  Object.defineProperty(globalThis, "__s3SetupRouteProof", {
    value: (args) => {
      const { sessionId, orgId, token, initialUrl, finalUrl, bind } = args;
      const descriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        "__s3DocumentToken",
      );
      const clerk = globalThis.Clerk,
        client = clerk?.client,
        sessions = client?.sessions;
      const matching = Array.isArray(sessions)
        ? sessions.filter((s) => s?.id === sessionId)
        : [];
      const owned = matching.length === 1 ? matching[0] : undefined;
      if (
        !sessionId ||
        !orgId ||
        descriptor?.value !== token ||
        descriptor.writable !== false ||
        descriptor.configurable !== false ||
        !owned ||
        clerk.session?.id !== sessionId ||
        owned.lastActiveOrganizationId !== orgId ||
        location.href !== (bind ? initialUrl : finalUrl)
      )
        return false;
      const now = {
        clerk,
        client,
        sessions,
        owned,
        active: clerk.session,
        sessionId,
        orgId,
        token,
        initialUrl,
        finalUrl,
      };
      if (bind) {
        if (proof) return false;
        proof = now;
        return true;
      }
      return Boolean(
        proof && Object.keys(now).every((k) => now[k] === proof[k]),
      );
    },
  });
}
export async function observeSetupRoute(args) {
  return (
    (await globalThis.__s3DocumentReady) === true &&
    globalThis.__s3SetupRouteProof?.(args) === true
  );
}
