// OFFLINE proposed capability: one exact manifest opener -> one owned foreground.
// Browser-local React IDs are bound once from the actual history push and dialog.
// Never accepts a caller URL/query; no Back, second entry, reload or new document.
export function installSetupForegroundObserver() {
  let proof,
    candidate,
    invalid = false,
    pushed = 0,
    clicked = 0;
  const originalPush = history.pushState;
  const dialogs = () =>
    [...document.querySelectorAll('[role="dialog"]')].filter(
      (el) =>
        el.getClientRects().length &&
        getComputedStyle(el).visibility !== "hidden",
    );
  const sdk = (p) => {
    const d = Object.getOwnPropertyDescriptor(globalThis, "__s3DocumentToken");
    const clerk = globalThis.Clerk,
      client = clerk?.client,
      sessions = client?.sessions;
    const matches = Array.isArray(sessions)
      ? sessions.filter((s) => s?.id === p.sessionId)
      : [];
    const owned = matches.length === 1 ? matches[0] : undefined;
    if (
      !p.sessionId ||
      !p.orgId ||
      d?.value !== p.token ||
      d.writable !== false ||
      d.configurable !== false ||
      !owned ||
      clerk.session?.id !== p.sessionId ||
      owned.lastActiveOrganizationId !== p.orgId
    )
      return;
    return { clerk, client, sessions, owned, active: clerk.session };
  };
  history.pushState = function (state, unused, value) {
    if (proof) {
      pushed++;
      const url = new URL(value, location.href);
      const entries = [...url.searchParams];
      const key = entries.length === 1 ? entries[0][0] : "";
      const suffix = key.slice(7);
      const scope = state?.[`${key}Origin`];
      const scopeMatches =
        proof.scopeKind === "disclosure"
          ? scope === `foreground:${suffix}`
          : typeof scope === "string" &&
            /^foreground:_[Rr]_[A-Za-z0-9]+_$/.test(scope);
      if (
        pushed !== 1 ||
        clicked !== 1 ||
        location.href !== proof.initialUrl ||
        url.origin !== new URL(proof.initialUrl).origin ||
        url.pathname !== new URL(proof.initialUrl).pathname ||
        url.hash ||
        url.username ||
        url.password ||
        !/^overlay_[Rr]_[A-Za-z0-9]+_$/.test(key) ||
        entries[0]?.[1] !== "1" ||
        url.href !== proof.initialUrl + `?${key}=1` ||
        !scopeMatches ||
        state?.[`${key}OriginIndex`] !== proof.index ||
        state?.appNavigationIndex !== proof.index + 1
      )
        invalid = true;
      else candidate = { url: url.href, key, scope, index: proof.index + 1 };
    }
    return Reflect.apply(originalPush, this, arguments);
  };
  document.addEventListener(
    "click",
    (event) => {
      if (!proof) return;
      if (
        !event.isTrusted ||
        !proof.opener.isConnected ||
        !event.composedPath().includes(proof.opener) ||
        clicked !== 0
      )
        invalid = true;
      else clicked++;
    },
    true,
  );
  Object.defineProperty(globalThis, "__s3SetupForegroundProof", {
    value: (args, opener) => {
      if (args.bind) {
        if (
          proof ||
          !opener ||
          !opener.isConnected ||
          opener.disabled ||
          dialogs().length ||
          location.href !== args.initialUrl ||
          new URL(args.initialUrl).search ||
          new URL(args.initialUrl).hash ||
          !Number.isSafeInteger(history.state?.appNavigationIndex) ||
          history.state.appNavigationIndex < 0
        )
          return false;
        const refs = sdk(args);
        if (!refs) return false;
        proof = {
          ...args,
          ...refs,
          opener,
          index: history.state.appNavigationIndex,
        };
        return true;
      }
      if (
        !proof ||
        invalid ||
        pushed !== 1 ||
        clicked !== 1 ||
        !candidate ||
        args.token !== proof.token ||
        args.sessionId !== proof.sessionId ||
        args.orgId !== proof.orgId ||
        location.href !== candidate.url ||
        history.state?.appNavigationIndex !== candidate.index ||
        history.state?.[`${candidate.key}Origin`] !== candidate.scope ||
        history.state?.[`${candidate.key}OriginIndex`] !== proof.index
      )
        return false;
      const refs = sdk(args);
      if (!refs || Object.keys(refs).some((k) => refs[k] !== proof[k]))
        return false;
      const visible = dialogs();
      if (
        visible.length !== 1 ||
        visible[0].getAttribute("data-slot") !== proof.slot
      )
        return false;
      const labelIds =
        visible[0].getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
      const title = labelIds
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ");
      if (title !== proof.title) return false;
      return candidate.url; // private bridge only; public evidence contains booleans/counts.
    },
  });
}
export async function observeSetupForeground(args) {
  return (
    (await globalThis.__s3DocumentReady) === true &&
    globalThis.__s3SetupForegroundProof?.(args)
  );
}
