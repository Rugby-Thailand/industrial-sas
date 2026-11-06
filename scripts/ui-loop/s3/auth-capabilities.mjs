export const SESSION_TOUCH_INTENTS = Object.freeze([
  "select_org",
  "select_session",
  "focus",
]);
// Two explicit owned-auth capabilities; no general prior-URL or token allowance.
export function matchesOwnedTicketRemoval(
  requestUrl,
  initialUrl,
  currentUrl,
  ticket,
) {
  if (typeof ticket !== "string" || !ticket || requestUrl !== initialUrl)
    return false;
  try {
    const initial = new URL(initialUrl),
      current = new URL(currentUrl);
    if (
      initial.origin !== current.origin ||
      initial.pathname !== current.pathname ||
      [initial, current].some(
        (url) =>
          url.username ||
          url.password ||
          url.hash ||
          new Set(url.searchParams.keys()).size !==
            [...url.searchParams.keys()].length,
      )
    )
      return false;
    if (
      initial.searchParams.getAll("__clerk_ticket").length !== 1 ||
      initial.searchParams.get("__clerk_ticket") !== ticket ||
      current.searchParams.has("__clerk_ticket")
    )
      return false;
    const keys = [...initial.searchParams.keys()].filter(
      (key) => key !== "__clerk_ticket",
    );
    return (
      keys.length === [...current.searchParams.keys()].length &&
      keys.every(
        (key) =>
          current.searchParams.has(key) &&
          initial.searchParams.get(key) === current.searchParams.get(key),
      )
    );
  } catch {
    return false;
  }
}
export function ownedSdkTokenProof(observed) {
  return (
    observed?.documentTokenMatches === true &&
    observed.sdkBindingMatches === true &&
    observed.ownedClientSessionMatches === true &&
    observed.duplicateOwnedClientSession === false &&
    observed.ownedOrganizationMatches === true &&
    observed.urlMatches === true &&
    observed.tabStateMatches === true &&
    observed.sessionMinter === true &&
    observed.suppliedTokenPresent === true &&
    observed.suppliedTokenMatches === true
  );
}

export function ownedSdkTouchProof(observed) {
  return (
    observed?.documentTokenMatches === true &&
    observed.sdkBindingMatches === true &&
    observed.ownedClientSessionMatches === true &&
    observed.duplicateOwnedClientSession === false &&
    observed.ownedOrganizationMatches === true &&
    observed.urlMatches === true
  );
}

// Per-document private reference snapshots. No JWT values are stored or returned.
export function installSdkBindingObserver() {
  const snapshots = new Map();
  const reason = (
    key,
    clerk,
    client,
    session,
    lastActiveToken,
    purpose = "token",
  ) => {
    if (typeof key !== "string") return "binding-key-absent";
    const original = snapshots.get(key);
    if (!original) return "binding-not-found";
    if (original.clerk !== clerk) return "clerk-reference-changed";
    if (original.client !== client) return "client-reference-changed";
    if (original.session !== session) return "session-reference-changed";
    if (original.purpose !== purpose) return "purpose-changed";
    if (original.sessions !== client?.sessions)
      return "collection-reference-changed";
    if (purpose !== "touch") {
      if (original.lastActiveToken !== lastActiveToken)
        return "token-reference-changed";
      if (original.getter !== lastActiveToken?.getRawString)
        return "getter-reference-changed";
      if (original.environment !== clerk?.__internal_environment)
        return "environment-reference-changed";
      if (original.config !== clerk?.__internal_environment?.authConfig)
        return "config-reference-changed";
    }
    return "matched";
  };
  Object.defineProperty(globalThis, "__s3OwnedSdkBindingReason", {
    value: reason,
  });
  Object.defineProperty(globalThis, "__s3MatchOwnedSdkBinding", {
    value: (
      key,
      bind,
      clerk,
      client,
      session,
      lastActiveToken,
      purpose = "token",
    ) => {
      if (
        typeof key !== "string" ||
        !clerk ||
        !client ||
        !session ||
        (purpose !== "touch" && !lastActiveToken) ||
        !["token", "touch"].includes(purpose)
      )
        return false;
      if (bind) {
        if (snapshots.has(key)) return false;
        snapshots.set(key, {
          clerk,
          client,
          session,
          lastActiveToken,
          purpose,
          sessions: client.sessions,
          getter: lastActiveToken?.getRawString,
          environment: clerk.__internal_environment,
          config: clerk.__internal_environment?.authConfig,
        });
        return true;
      }
      const original = snapshots.get(key);
      return Boolean(
        original &&
        original.clerk === clerk &&
        original.client === client &&
        original.session === session &&
        original.purpose === purpose &&
        original.sessions === client.sessions &&
        (purpose === "touch" ||
          (original.lastActiveToken === lastActiveToken &&
            original.getter === lastActiveToken?.getRawString &&
            original.environment === clerk.__internal_environment &&
            original.config === clerk.__internal_environment?.authConfig)),
      );
    },
  });
}
