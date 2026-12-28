"use client";

import type { useClerk } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { clearActorDrafts } from "@/lib/browser/actorDrafts";
import { noteEndedSessions } from "@/lib/browser/endedSessions";

import type { ShellNotice } from "./ConnectionNotice";

type Clerk = Pick<
  ReturnType<typeof useClerk>,
  "client" | "buildAfterSignOutUrl"
>;

/** With bars but no connection the answer may never come. */
export const SIGN_OUT_LIMIT_MS = 10_000;
/** An answer usually comes faster, and then nothing has to be said. */
export const SIGN_OUT_SAYS_MS = 1_000;

const listeners = new Set<() => void>();
/** What the strip says: it takes a while, or it failed on this page. */
let said: "busy" | `/${string}` | null = null;
function say(next: typeof said) {
  said = next;
  listeners.forEach((listener) => listener());
}

/**
 * Clerk's own `signOut` empties the page before it asks the server, so here
 * the session is ended first. Without a signal Clerk says nothing: whether it
 * has ended is seen from what is left. Clerk does not tell the other tabs of
 * a session that ended this way, so they are told here.
 */
async function endSession({ client }: Clerk) {
  const sessionIds = client?.signedInSessions.map(({ id }) => id) ?? [];
  try {
    await client?.removeSessions();
  } catch {
    // The session is still there.
  }
  const ended = client?.signedInSessions.length === 0;
  if (ended) noteEndedSessions(sessionIds);
  return ended;
}

/**
 * Signs out, and only then clears what this person has on the device: unsaved
 * drafts and photos, and the scans that wait. Otherwise nothing is touched,
 * and the strip says so. If the answer comes after all, everything is still
 * there for the next time they sign in.
 */
export async function signOut(clerk: Clerk, userId: string | undefined) {
  say(null);
  const slow = window.setTimeout(say, SIGN_OUT_SAYS_MS, "busy");
  const ended = await Promise.race([
    endSession(clerk),
    new Promise<false>((resolve) =>
      window.setTimeout(resolve, SIGN_OUT_LIMIT_MS, false),
    ),
  ]);
  window.clearTimeout(slow);
  say(ended ? null : (window.location.pathname as `/${string}`));
  if (!ended) return;
  await clearActorDrafts(userId);
  // A new page keeps nothing in memory of the person who left.
  window.location.assign(clerk.buildAfterSignOutUrl());
}

/**
 * That it takes a while, or that it did not work: said until it is closed,
 * tried again or another page is opened.
 */
export function useSignOutNotice(pageId: string): ShellNotice | null {
  const t = useTranslations("App");
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (said === "busy" || said === window.location.pathname ? said : null),
    () => null,
  );
  if (now === null) return null;
  if (now === "busy") return { Icon: LogOut, title: t("signingOut") };
  return {
    Icon: LogOut,
    title: t("signOutFailed"),
    hint: t("signOutFailedHint"),
    action: (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          // The button goes away with the strip.
          document.getElementById(pageId)?.focus({ preventScroll: true });
          say(null);
        }}
      >
        {t("close")}
      </Button>
    ),
  };
}
