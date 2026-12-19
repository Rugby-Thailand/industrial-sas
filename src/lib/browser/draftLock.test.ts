import { afterEach, expect, it, vi } from "vitest";
import { claimDraft, draftLocksAvailable } from "./draftLock";

type Granted = (lock: { name: string } | null) => Promise<void> | undefined;

/** A lock manager shared by "tabs": a held name is unavailable to others. */
function lockManager() {
  const held = new Set<string>();
  const request = vi.fn(
    async (name: string, _options: unknown, granted: Granted) => {
      if (held.has(name)) return granted(null);
      held.add(name);
      await granted({ name });
      held.delete(name);
    },
  );
  vi.stubGlobal("navigator", { locks: { request } });
  return { held, request };
}
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

it("owns every draft without Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  expect(draftLocksAvailable()).toBe(false);
  await expect(claimDraft("a").owned).resolves.toBe(true);
});

it("gives a held draft to one owner until it is released", async () => {
  const { held, request } = lockManager();
  expect(draftLocksAvailable()).toBe(true);
  const first = claimDraft("draft-a");
  await expect(first.owned).resolves.toBe(true);
  expect(request).toHaveBeenCalledWith(
    "draft:draft-a",
    { ifAvailable: true },
    expect.any(Function),
  );
  expect(held).toEqual(new Set(["draft:draft-a"]));

  // A remount in the same task (React StrictMode) keeps the same lock.
  first.release();
  const remount = claimDraft("draft-a");
  await nextTask();
  await expect(remount.owned).resolves.toBe(true);
  expect(request).toHaveBeenCalledOnce();

  remount.release();
  await nextTask();
  expect(held.size).toBe(0);
});

it("reports a draft another tab holds", async () => {
  const { held } = lockManager();
  held.add("draft:draft-b");
  const claim = claimDraft("draft-b");
  await expect(claim.owned).resolves.toBe(false);
  claim.release();
  await nextTask();
  // Once the other tab lets go, a new claim owns it.
  held.delete("draft:draft-b");
  const later = claimDraft("draft-b");
  await expect(later.owned).resolves.toBe(true);
  later.release();
});
