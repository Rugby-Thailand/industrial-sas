"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvex, useQuery_experimental } from "convex/react";
import { useState } from "react";

import { clientRef } from "@/lib/convex/clientRef";
import { staticDestination } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import {
  QUICK_MENU_KEYS,
  type QuickMenuKey,
} from "../../../convex/model/home/quickMenu";
import {
  announceQuickMenuCommandChange,
  issueQuickMenuCommand,
  quickMenuSaveRef,
} from "./quickMenuCommands";
import {
  inspectQuickMenuCommand,
  sameClerkScope,
  storeQuickMenuCommand,
  type QuickMenuCommand,
} from "./quickMenuStore";
import { operationErrorCode } from "@/hooks/useAsyncOperation";

const currentRef = clientRef(api.workspace.quickMenus.current);

const KEY_BY_HREF: ReadonlyMap<string, QuickMenuKey> = new Map(
  QUICK_MENU_KEYS.map((key) => [staticDestination(key).href, key]),
);

/** The Home shortcut a sidebar destination can be pinned as, if any. */
export function quickMenuKeyForHref(href: string): QuickMenuKey | undefined {
  return KEY_BY_HREF.get(href);
}

export type QuickMenuPinNotice =
  | { readonly kind: "pinned" | "unpinned"; readonly key: QuickMenuKey }
  | { readonly kind: "failed" | "changed"; readonly key: QuickMenuKey }
  /** A stored save awaits Home's receipt check; nothing new is sent. */
  | { readonly kind: "recovery" };

export interface QuickMenuPinning {
  /** Whether this destination is pinned, or undefined when it can't be. */
  readonly state: (key: QuickMenuKey) => "pinned" | "unpinned" | undefined;
  readonly pending: QuickMenuKey | null;
  readonly notice: QuickMenuPinNotice | null;
  readonly toggle: (key: QuickMenuKey) => void;
}

/**
 * Direct pin/unpin for Home shortcuts from a destination's own menu row.
 *
 * Uses Home's save contract unchanged: the same versioned command is stored
 * before it is sent, released only when the outcome is known, and otherwise
 * left for Home's receipt check (Check save status / Retry the same save). It
 * never sends while another stored command is unresolved, and offers only
 * keys the server lists as available under the member's live grants.
 */
export function useQuickMenuPinning(enabled: boolean): QuickMenuPinning {
  const { isLoaded, userId, orgId } = useAuth();
  const convex = useConvex();
  const active =
    enabled && isLoaded && userId && orgId
      ? { clerkUserId: userId, clerkOrgId: orgId }
      : null;
  // The non-throwing read: an organization switch can briefly mismatch the
  // session, and the menu must never fail because Home's pins could not load.
  const current = useQuery_experimental({
    query: currentRef,
    args: active ? { expectedClerkScope: active } : "skip",
  });
  const snapshot =
    active &&
    current.status === "success" &&
    current.data.ok &&
    sameClerkScope(current.data.value.clerkScope, active) &&
    current.data.value.version < current.data.value.maxVersion
      ? current.data.value
      : null;
  const [pending, setPending] = useState<QuickMenuKey | null>(null);
  const [notice, setNotice] = useState<{
    readonly owner: string;
    readonly value: QuickMenuPinNotice;
  } | null>(null);
  const owner = snapshot
    ? JSON.stringify([
        snapshot.clerkScope.clerkOrgId,
        snapshot.clerkScope.clerkUserId,
        snapshot.actorUserId,
      ])
    : null;
  const pinned = snapshot
    ? snapshot.pinnedKeys.filter((key) => snapshot.availableKeys.includes(key))
    : [];

  function state(key: QuickMenuKey) {
    if (!snapshot || !snapshot.availableKeys.includes(key)) return undefined;
    return pinned.includes(key) ? "pinned" : "unpinned";
  }

  function toggle(key: QuickMenuKey) {
    if (!snapshot || !owner || pending !== null) return;
    const was = state(key);
    if (was === undefined) return;
    const report = (value: QuickMenuPinNotice) => setNotice({ owner, value });
    const unresolved = inspectQuickMenuCommand(
      snapshot.clerkScope,
      snapshot.actorUserId,
    );
    if (unresolved.status !== "empty") {
      report({ kind: "recovery" });
      return;
    }
    const command: QuickMenuCommand = {
      requestId: crypto.randomUUID(),
      expectedClerkScope: snapshot.clerkScope,
      expectedActorUserId: snapshot.actorUserId,
      expectedVersion: snapshot.version,
      pinnedKeys:
        was === "pinned"
          ? pinned.filter((entry) => entry !== key)
          : [...pinned, key],
    };
    try {
      storeQuickMenuCommand(command);
    } catch {
      report({ kind: "failed", key });
      return;
    }
    setPending(key);
    issueQuickMenuCommand(
      (args) => convex.mutation(quickMenuSaveRef, args),
      command,
      false,
    )
      .then(
        () => report({ kind: was === "pinned" ? "unpinned" : "pinned", key }),
        (error: unknown) => {
          const released = inspectQuickMenuCommand(
            command.expectedClerkScope,
            command.expectedActorUserId,
          );
          if (released.status === "command") report({ kind: "recovery" });
          else
            report({
              kind:
                operationErrorCode(error) === "VERSION_STALE"
                  ? "changed"
                  : "failed",
              key,
            });
        },
      )
      .finally(() => {
        setPending(null);
        announceQuickMenuCommandChange();
      });
  }

  return {
    state,
    pending: snapshot ? pending : null,
    notice: notice && notice.owner === owner ? notice.value : null,
    toggle,
  };
}
