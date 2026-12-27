"use client";

import type { useClerk } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { clearActorDrafts } from "@/lib/browser/actorDrafts";

import type { ShellNotice } from "./ConnectionNotice";

type Clerk = Pick<
  ReturnType<typeof useClerk>,
  "client" | "buildAfterSignOutUrl"
>;

/** With bars but no connection the answer may never come. */
export const SIGN_OUT_LIMIT_MS = 10_000;

const listeners = new Set<() => void>();
/** The page on which signing out did not work. */
let failedOn: string | null = null;
function setFailedOn(path: string | null) {
  failedOn = path;
  listeners.forEach((listener) => listener());
}

/**
 * Clerk's own `signOut` empties the page before it asks the server, so here
 * the session is ended first. Without a signal Clerk says nothing: whether it
 * has ended is seen from what is left.
 */
async function endSession({ client }: Clerk) {
  try {
    await client?.removeSessions();
  } catch {
    // The session is still there.
  }
  return client?.signedInSessions.length === 0;
}

/**
 * Signs out, and only then clears what this person has on the device: unsaved
 * drafts and photos, and the scans that wait. Otherwise nothing is touched,
 * and the strip says so. If the answer comes after all, everything is still
 * there for the next time they sign in.
 */
export async function signOut(clerk: Clerk, userId: string | undefined) {
  setFailedOn(null);
  const ended = await Promise.race([
    endSession(clerk),
    new Promise<false>((resolve) =>
      window.setTimeout(resolve, SIGN_OUT_LIMIT_MS, false),
    ),
  ]);
  if (!ended) return setFailedOn(window.location.pathname);
  await clearActorDrafts(userId);
  // A new page keeps nothing in memory of the person who left.
  window.location.assign(clerk.buildAfterSignOutUrl());
}

/** Said until it is closed, tried again or another page is opened. */
export function useSignOutNotice(pageId: string): ShellNotice | null {
  const t = useTranslations("App");
  const failed = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => failedOn !== null && failedOn === window.location.pathname,
    () => false,
  );
  if (!failed) return null;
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
          setFailedOn(null);
        }}
      >
        {t("close")}
      </Button>
    ),
  };
}
