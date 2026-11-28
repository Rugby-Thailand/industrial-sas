"use client";

import { useAuth } from "@clerk/nextjs";
import { useMutation, useQuery_experimental } from "convex/react";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

import { operationErrorCode } from "@/hooks/useAsyncOperation";
import { clientRef } from "@/lib/convex/clientRef";
import { staticDestination } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import {
  QUICK_MENU_CATALOG_VERSION,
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

const currentRef = clientRef(api.workspace.quickMenus.current);

/** How long a direct pin change can still be undone from the menu. */
export const PIN_UNDO_WINDOW_MS = 10_000;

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

type ChangeKind = "pinned" | "unpinned";

/** One committed direct change, and what undoing it restores. */
interface Change {
  readonly owner: string;
  readonly key: QuickMenuKey;
  readonly kind: ChangeKind;
  /** The pins before this change: what Undo restores. */
  readonly before: readonly QuickMenuKey[];
  /** The pins returned with this receipt, even if the live read is behind or ahead. */
  readonly after: readonly QuickMenuKey[];
  /** The version this change committed; Undo expects exactly this one. */
  readonly version: number;
  readonly expiresAt: number;
}

type UndoState =
  | {
      readonly phase: "ready" | "pending" | "changed" | "failed";
      readonly change: Change;
    }
  /** The undo's outcome was lost: its stored command can be resent exactly. */
  | {
      readonly phase: "unconfirmed";
      readonly change: Change;
      readonly command: QuickMenuCommand;
    };

export interface QuickMenuPinUndo {
  /**
   * ready: Undo is offered. pending: an undo is being saved. unconfirmed: the
   * undo's answer was lost; Retry resends the same command. changed: another
   * edit came first, so nothing was undone. failed: the undo was refused.
   */
  readonly phase: UndoState["phase"] | "limit";
  /** The change being undone. */
  readonly kind: ChangeKind;
  readonly key: QuickMenuKey;
}

export interface QuickMenuPinning {
  /** Whether this destination is pinned, or undefined when it can't be. */
  readonly state: (key: QuickMenuKey) => "pinned" | "unpinned" | undefined;
  readonly pending: QuickMenuKey | null;
  readonly notice: QuickMenuPinNotice | null;
  readonly toggle: (key: QuickMenuKey) => void;
  readonly undo: QuickMenuPinUndo | null;
  readonly undoLast: () => void;
  readonly retryUndo: () => void;
  readonly dismissUndo: () => void;
  /** Hosts showing the undo where the person is (the open menu). */
  readonly registerUndoHost: () => () => void;
  readonly undoHosted: boolean;
}

const reverse = (kind: ChangeKind): ChangeKind =>
  kind === "pinned" ? "unpinned" : "pinned";

/**
 * Direct pin/unpin for Home shortcuts from a destination's own menu row.
 *
 * Uses Home's save contract unchanged: the same versioned command is stored
 * before it is sent, released only when the outcome is known, and otherwise
 * left for Home's receipt check (Check save status / Retry the same save). It
 * never sends while another stored command is unresolved, and offers only
 * keys the server lists as available under the member's live grants.
 *
 * Each committed change can be undone for PIN_UNDO_WINDOW_MS. Undo is a new
 * command for the pins before the change, expecting exactly the version the
 * change committed, so an edit from another tab, Home or another session in
 * between is refused (locally, and by the server's VERSION_STALE) and never
 * overwritten. A completed undo is itself a change that can be undone. An
 * undo whose answer is lost keeps its stored command and offers an exact
 * resend, which the server answers as a replay.
 */
export function useQuickMenuPinning(enabled: boolean): QuickMenuPinning {
  const { isLoaded, userId, orgId } = useAuth();
  const saveMutation = useMutation(quickMenuSaveRef);
  const active =
    enabled && isLoaded && userId && orgId
      ? { clerkUserId: userId, clerkOrgId: orgId }
      : null;
  // The non-throwing read: an organization switch can briefly mismatch the
  // session, and the menu must never fail because Home's pins could not load.
  const current = useQuery_experimental({
    query: currentRef,
    args: active
      ? { expectedClerkScope: active, catalog: QUICK_MENU_CATALOG_VERSION }
      : "skip",
  });
  const snapshot =
    active &&
    current.status === "success" &&
    current.data.ok &&
    sameClerkScope(current.data.value.clerkScope, active)
      ? current.data.value
      : null;
  const [pending, setPending] = useState<QuickMenuKey | null>(null);
  const [notice, setNotice] = useState<{
    readonly owner: string;
    readonly value: QuickMenuPinNotice;
  } | null>(null);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [hosts, setHosts] = useState(0);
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
  // Undo belongs to the member and organization that made the change.
  const ownUndo =
    undoState !== null && undoState.change.owner === owner ? undoState : null;
  // Another edit landed after the change: offering Undo would overwrite it.
  const overtaken =
    ownUndo?.phase === "ready" &&
    snapshot !== null &&
    // Strictly newer: a read that has not yet caught up is not an edit.
    snapshot.version > ownUndo.change.version;

  useEffect(() => {
    if (ownUndo?.phase !== "ready") return;
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      // Never pull the control from under a person using it.
      if (document.activeElement?.closest("[data-pin-undo]")) {
        timer = setTimeout(expire, 1_000);
        return;
      }
      setUndoState((now) => (now?.change === ownUndo.change ? null : now));
    };
    timer = setTimeout(
      expire,
      Math.max(0, ownUndo.change.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [ownUndo?.phase, ownUndo?.change]);

  function state(key: QuickMenuKey) {
    // A new menu change needs one version for the write and one for its Undo.
    if (
      !snapshot ||
      snapshot.version >= snapshot.maxVersion - 1 ||
      !snapshot.availableKeys.includes(key)
    )
      return undefined;
    return pinned.includes(key) ? "pinned" : "unpinned";
  }

  /** Stores and sends one command; returns false when nothing was sent. */
  function send(
    command: QuickMenuCommand,
    key: QuickMenuKey,
    kind: ChangeKind,
    before: readonly QuickMenuKey[],
    undoing: Change | null,
    retry: boolean,
  ) {
    if (!owner) return false;
    const report = (value: QuickMenuPinNotice) => setNotice({ owner, value });
    if (!retry) {
      const unresolved = inspectQuickMenuCommand(
        command.expectedClerkScope,
        command.expectedActorUserId,
      );
      if (unresolved.status !== "empty") {
        report({ kind: "recovery" });
        return false;
      }
      try {
        storeQuickMenuCommand(command);
      } catch {
        if (undoing) setUndoState({ phase: "failed", change: undoing });
        else report({ kind: "failed", key });
        return false;
      }
    }
    setPending(key);
    if (undoing) setUndoState({ phase: "pending", change: undoing });
    issueQuickMenuCommand(saveMutation, command, retry)
      .then(
        (outcome) => {
          report({ kind, key });
          setUndoState({
            phase: "ready",
            change: {
              owner,
              key,
              kind,
              before,
              after: outcome.pinnedKeys,
              version: outcome.version,
              expiresAt: Date.now() + PIN_UNDO_WINDOW_MS,
            },
          });
        },
        (error: unknown) => {
          const stored = inspectQuickMenuCommand(
            command.expectedClerkScope,
            command.expectedActorUserId,
          );
          const stale = operationErrorCode(error) === "VERSION_STALE";
          if (undoing) {
            setUndoState(
              stored.status === "command"
                ? { phase: "unconfirmed", change: undoing, command }
                : { phase: stale ? "changed" : "failed", change: undoing },
            );
            return;
          }
          if (stored.status === "command" || stale) setUndoState(null);
          if (stored.status === "command") report({ kind: "recovery" });
          else report({ kind: stale ? "changed" : "failed", key });
        },
      )
      .finally(() => {
        setPending(null);
        announceQuickMenuCommandChange();
      });
    return true;
  }

  function toggle(key: QuickMenuKey) {
    if (!snapshot || !owner || pending !== null) return;
    const was = state(key);
    if (was === undefined) return;
    send(
      {
        requestId: crypto.randomUUID(),
        expectedClerkScope: snapshot.clerkScope,
        expectedActorUserId: snapshot.actorUserId,
        expectedVersion: snapshot.version,
        pinnedKeys:
          was === "pinned"
            ? pinned.filter((entry) => entry !== key)
            : [...pinned, key],
        catalog: QUICK_MENU_CATALOG_VERSION,
      },
      key,
      reverse(was),
      pinned,
      null,
      false,
    );
  }

  function undoLast() {
    if (!snapshot || !owner || pending !== null || ownUndo?.phase !== "ready")
      return;
    const change = ownUndo.change;
    if (snapshot.version > change.version) {
      setUndoState({ phase: "changed", change });
      return;
    }
    if (change.version >= snapshot.maxVersion) return;
    if (change.before.some((key) => !snapshot.availableKeys.includes(key))) {
      setUndoState({ phase: "failed", change });
      return;
    }
    send(
      {
        requestId: crypto.randomUUID(),
        expectedClerkScope: snapshot.clerkScope,
        expectedActorUserId: snapshot.actorUserId,
        expectedVersion: change.version,
        pinnedKeys: change.before,
        catalog: QUICK_MENU_CATALOG_VERSION,
      },
      change.key,
      reverse(change.kind),
      change.after,
      change,
      false,
    );
  }

  function retryUndo() {
    if (!owner || pending !== null || ownUndo?.phase !== "unconfirmed") return;
    // The same stored command, unchanged: the server replays a committed one
    // and refuses one that a newer edit has made stale.
    send(
      ownUndo.command,
      ownUndo.change.key,
      reverse(ownUndo.change.kind),
      ownUndo.change.after,
      ownUndo.change,
      true,
    );
  }

  const registerUndoHost = useCallback(() => {
    setHosts((count) => count + 1);
    return () => setHosts((count) => count - 1);
  }, []);

  return {
    state,
    pending: snapshot ? pending : null,
    notice: notice && notice.owner === owner ? notice.value : null,
    toggle,
    undo:
      ownUndo === null
        ? null
        : {
            phase: overtaken
              ? "changed"
              : ownUndo.phase === "ready" &&
                  snapshot &&
                  ownUndo.change.version >= snapshot.maxVersion
                ? "limit"
                : ownUndo.phase,
            kind: ownUndo.change.kind,
            key: ownUndo.change.key,
          },
    undoLast,
    retryUndo,
    dismissUndo: () => setUndoState(null),
    registerUndoHost,
    undoHosted: hosts > 0,
  };
}

const PinningContext = createContext<QuickMenuPinning | null>(null);

/**
 * Owns direct pinning for the whole shell, so a change and its Undo outlive
 * the phone drawer that made it and survive moving between pages.
 */
export function QuickMenuPinningProvider({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const pinning = useQuickMenuPinning(enabled);
  return createElement(PinningContext.Provider, { value: pinning }, children);
}

/** The shell's direct pinning, or null outside a shell that offers it. */
export function useQuickMenuPins(): QuickMenuPinning | null {
  return useContext(PinningContext);
}

/** Marks a mounted surface (the open menu) as the place Undo is shown. */
export function useUndoHost(pins: QuickMenuPinning | null) {
  const register = pins?.registerUndoHost;
  useLayoutEffect(() => register?.(), [register]);
}
