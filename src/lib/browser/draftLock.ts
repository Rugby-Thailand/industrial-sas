/**
 * One tab at a time owns a stored draft, through the Web Locks API, so two
 * tabs never restore, overwrite or save the same draft. The browser frees the
 * lock when the owning tab closes or crashes. Without Web Locks every tab owns
 * its drafts. A release waits one task, so a remount in the same tab (React
 * StrictMode) keeps the lock instead of losing it to itself.
 */
type Claim = {
  owned: Promise<boolean>;
  refs: number;
  unlock?: () => void;
  timer?: ReturnType<typeof setTimeout>;
};
const claims = new Map<string, Claim>();

function lockManager(): LockManager | undefined {
  const locks: LockManager | undefined =
    typeof navigator === "undefined" ? undefined : navigator.locks;
  return typeof locks?.request === "function" ? locks : undefined;
}

/** Whether ownership needs an asynchronous claim at all. */
export const draftLocksAvailable = () => lockManager() !== undefined;

function lock(name: string, claim: { unlock?: () => void }) {
  const locks = lockManager();
  if (!locks) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    locks
      .request(`draft:${name}`, { ifAvailable: true }, (held) => {
        resolve(held !== null);
        return held
          ? new Promise<void>((unlock) => (claim.unlock = unlock))
          : undefined;
      })
      // An unusable lock manager must not block drafts.
      .catch(() => resolve(true));
  });
}

/** Claim `name` until release(); `owned` is false while another tab holds it. */
export function claimDraft(name: string) {
  let claim = claims.get(name);
  if (claim?.timer !== undefined) {
    clearTimeout(claim.timer);
    delete claim.timer;
  }
  if (!claim) {
    const created: Claim = { refs: 0, owned: Promise.resolve(true) };
    created.owned = lock(name, created);
    claims.set(name, created);
    claim = created;
  }
  const current = claim;
  current.refs++;
  let released = false;
  return {
    owned: current.owned,
    release() {
      if (released) return;
      released = true;
      if (--current.refs > 0) return;
      current.timer = setTimeout(() => {
        if (claims.get(name) === current) claims.delete(name);
        current.unlock?.();
      }, 0);
    },
  };
}
