// Diagnostics only: these static names and comparisons never grant permission.
export const clerkAppQueryKeys = Object.freeze([
  "__clerk_status",
  "__clerk_created_session",
  "__clerk_invitation_token",
  "__clerk_ticket",
  "__clerk_modal_state",
  "__clerk_handshake",
  "__clerk_handshake_nonce",
  "__clerk_help",
  "__clerk_netlify_cache_bust",
  "__clerk_synced",
  "redirect_url",
]);
const safeKeys = (keys) =>
  [
    ...new Set(
      keys.map((key) => (clerkAppQueryKeys.includes(key) ? key : "[redacted]")),
    ),
  ].sort();
export function compareDiagnosticUrls(requestUrl, referenceUrl) {
  if (typeof referenceUrl !== "string") return { available: false };
  try {
    const request = new URL(requestUrl),
      reference = new URL(referenceUrl);
    const a = request.searchParams,
      b = reference.searchParams;
    const requestKeys = [...a.keys()],
      referenceKeys = [...b.keys()];
    const requestDuplicateKeys =
      new Set(requestKeys).size !== requestKeys.length;
    const referenceDuplicateKeys =
      new Set(referenceKeys).size !== referenceKeys.length;
    const added = requestKeys.filter((k) => !b.has(k));
    const missing = referenceKeys.filter((k) => !a.has(k));
    const changed = requestKeys.filter(
      (k) =>
        b.has(k) && JSON.stringify(a.getAll(k)) !== JSON.stringify(b.getAll(k)),
    );
    return {
      available: true,
      sameOrigin: request.origin === reference.origin,
      samePath: request.pathname === reference.pathname,
      rawUrlEqual: requestUrl === referenceUrl,
      rawQueryEqual: request.search === reference.search,
      decodedQueryEqual:
        !requestDuplicateKeys &&
        !referenceDuplicateKeys &&
        !added.length &&
        !missing.length &&
        !changed.length,
      requestDuplicateKeys,
      referenceDuplicateKeys,
      addedKeys: safeKeys(added),
      missingKeys: safeKeys(missing),
      changedKeys: safeKeys(changed),
    };
  } catch {
    return { available: false };
  }
}
// Executed in the owned frame. No token/JWT/string is returned or persisted.
// Pinned SDK #V7990–8020 and rw4222 only read these values; no getToken call.
export function observeOwnedSdk({
  sessionId,
  documentToken,
  suppliedToken,
  orgId,
  expectedUrl,
  expectedTabState,
  bindingKey,
  bindSdk = false,
  bindingPurpose = "token",
  routeProof,
  setupRouteProof,
  setupForegroundProof,
}) {
  const clerk = globalThis.Clerk;
  const documentTokenMatches = globalThis.__s3DocumentToken === documentToken;
  const activeSessionMatches =
    typeof sessionId === "string" && clerk?.session?.id === sessionId;
  const entries =
    typeof sessionId === "string" && Array.isArray(clerk?.client?.sessions)
      ? clerk.client.sessions.filter((session) => session?.id === sessionId)
      : [];
  const duplicateOwnedClientSession = entries.length > 1;
  const ownedClientSessionMatches = entries.length === 1;
  const owned = duplicateOwnedClientSession
    ? undefined
    : ownedClientSessionMatches
      ? entries[0]
      : activeSessionMatches
        ? clerk.session
        : undefined;
  const ownedSessionMatches = Boolean(owned);
  const ownedOrganizationMatches =
    typeof orgId === "string" && owned?.lastActiveOrganizationId === orgId;
  const urlMatches =
    typeof expectedUrl === "string" &&
    globalThis.location?.href === expectedUrl;
  let tabState;
  try {
    if (typeof globalThis.document?.hasFocus === "function")
      tabState = document.hasFocus()
        ? "focused"
        : document.visibilityState === "visible"
          ? "visible"
          : document.visibilityState === "hidden"
            ? "hidden"
            : undefined;
  } catch {
    /* unavailable */
  }
  const tabStateMatches =
    typeof expectedTabState === "string" && tabState === expectedTabState;
  const configured = clerk?.__internal_environment?.authConfig?.sessionMinter;
  let suppliedTokenMatches = false;
  if (
    documentTokenMatches &&
    ownedSessionMatches &&
    typeof suppliedToken === "string" &&
    suppliedToken.length > 0
  ) {
    try {
      suppliedTokenMatches =
        owned.lastActiveToken?.getRawString?.() === suppliedToken;
    } catch {
      /* unavailable, never print */
    }
  }
  const sdkBindingMatches =
    typeof bindingKey === "string" &&
    ownedClientSessionMatches &&
    globalThis.__s3MatchOwnedSdkBinding?.(
      bindingKey,
      bindSdk,
      clerk,
      clerk.client,
      owned,
      owned.lastActiveToken,
      bindingPurpose,
    ) === true &&
    (!routeProof ||
      globalThis.__s3ObserveCompatibilityRoute?.(routeProof) === true) &&
    (!setupRouteProof ||
      globalThis.__s3SetupRouteProof?.(setupRouteProof) === true) &&
    (!setupForegroundProof ||
      globalThis.__s3SetupForegroundProof?.(setupForegroundProof) ===
        expectedUrl);
  // Missing diagnostic key is not evidence that capture failed to bind or that
  // an SDK reference changed. This observer never creates a diagnostic binding.
  const sdkBindingReason =
    typeof bindingKey !== "string"
      ? "binding-key-absent"
      : !ownedClientSessionMatches
        ? "owned-session-unavailable"
        : (globalThis.__s3OwnedSdkBindingReason?.(
            bindingKey,
            clerk,
            clerk.client,
            owned,
            owned.lastActiveToken,
            bindingPurpose,
          ) ?? "observer-unavailable");
  return {
    sdkBindingMatches,
    sdkBindingReason,
    documentTokenMatches,
    activeSessionMatches,
    ownedClientSessionMatches,
    duplicateOwnedClientSession,
    ownedSessionMatches,
    ownedOrganizationMatches,
    urlMatches,
    tabStateMatches,
    suppliedTokenPresent:
      typeof suppliedToken === "string" && suppliedToken.length > 0,
    suppliedTokenMatches,
    sessionMinter: typeof configured === "boolean" ? configured : null,
  };
}

// Only exact public static routes; all other path segments and all query/hash
// values remain private. This classification never admits a route.
export function classifyDocumentPath(url) {
  try {
    const path = new URL(url).pathname;
    return [
      "/th/sign-in",
      "/th/finished-goods",
      "/th/master-data/storage-layouts",
    ].includes(path)
      ? path
      : "[redacted]";
  } catch {
    return "[redacted]";
  }
}
export async function observeDocumentIdentity(expectedToken) {
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "__s3DocumentToken",
  );
  const immutableDocumentTokenMatch =
    typeof expectedToken === "string" &&
    Boolean(descriptor) &&
    descriptor.value === expectedToken &&
    descriptor.writable === false &&
    descriptor.configurable === false;
  let timer;
  let documentReady = null;
  try {
    const ready = await Promise.race([
      Promise.resolve(globalThis.__s3DocumentReady),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 250);
      }),
    ]);
    documentReady = typeof ready === "boolean" ? ready : null;
  } catch {
    /* unknown; never print */
  } finally {
    clearTimeout(timer);
  }
  return { immutableDocumentTokenMatch, documentReady };
}
