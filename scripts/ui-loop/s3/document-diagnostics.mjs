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
export function observeOwnedSdk({ sessionId, documentToken, suppliedToken }) {
  const clerk = globalThis.Clerk;
  const documentTokenMatches = globalThis.__s3DocumentToken === documentToken;
  const ownedSessionMatches =
    typeof sessionId === "string" && clerk?.session?.id === sessionId;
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
        clerk.session.lastActiveToken?.getRawString?.() === suppliedToken;
    } catch {
      /* unavailable, never print */
    }
  }
  return {
    documentTokenMatches,
    ownedSessionMatches,
    suppliedTokenPresent:
      typeof suppliedToken === "string" && suppliedToken.length > 0,
    suppliedTokenMatches,
    sessionMinter: typeof configured === "boolean" ? configured : null,
  };
}
