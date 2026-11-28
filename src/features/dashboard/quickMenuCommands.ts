import { operationErrorCode } from "@/hooks/useAsyncOperation";
import type { FunctionReturnType } from "convex/server";

import { clientRef } from "@/lib/convex/clientRef";
import { api } from "../../../convex/_generated/api";
import type { QuickMenuSaveResult } from "../../../convex/model/home/quickMenu";
import {
  removeQuickMenuCommand,
  type QuickMenuCommand,
} from "./quickMenuStore";

/** Transport/precondition failures that prove the first send wrote nothing. */
export const DEFINITIVE_ROLLBACK_CODES: ReadonlySet<string> = new Set([
  "INVALID_INPUT",
  "INVALID_WRITE",
  "NOT_FOUND",
  "INVALID_INDEX_RESULT",
  "INVALID_INDEX_QUERY",
  "INVALID_TENANT_TABLE",
  "INVALID_LIMIT",
  "CAPACITY_DATA_LIMIT",
  "TENANT_SCOPE_MISMATCH",
  "ACTOR_SCOPE_MISMATCH",
]);

/** Server refusals that prove this exact payload can never commit. */
export const DETERMINISTIC_RESEND_REFUSALS: ReadonlySet<string> = new Set([
  "REQUEST_ID_INVALID",
  "PINNED_KEYS_INVALID",
  "VERSION_INVALID",
  "VERSION_LIMIT",
  "VERSION_STALE",
  "PIN_NOT_AVAILABLE",
  "REQUEST_ARGUMENT_CONFLICT",
]);

/**
 * Same-tab signal that another writer (the menu's direct pin) left or released
 * a stored command. `storage` events only reach other tabs.
 */
export const QUICK_MENU_COMMAND_EVENT = "yongkit:quick-menu-command";

export function announceQuickMenuCommandChange() {
  window.dispatchEvent(new Event(QUICK_MENU_COMMAND_EVENT));
}

export const quickMenuSaveRef = clientRef(api.workspace.quickMenus.save);
type SaveMutation = (
  command: QuickMenuCommand,
) => Promise<FunctionReturnType<typeof api.workspace.quickMenus.save>>;

/**
 * Sends one stored command and releases its record when the outcome is known.
 * Initial refusals never wrote; post-receipt resend refusals only release when
 * the server proves this exact payload cannot commit. Anything else keeps the
 * record, so Home's receipt check can confirm or resend it. Resolves with
 * the committed outcome (its new version), including an exact replay.
 */
export async function issueQuickMenuCommand(
  saveMutation: SaveMutation,
  entry: QuickMenuCommand,
  retry: boolean,
): Promise<Extract<QuickMenuSaveResult, { ok: true }>> {
  try {
    const result = await saveMutation(entry);
    const outcome = result.ok ? result.value : null;
    if (outcome?.ok) {
      removeQuickMenuCommand(entry);
      return outcome;
    }
    if (
      !retry ||
      (outcome !== null && DETERMINISTIC_RESEND_REFUSALS.has(outcome.code))
    ) {
      removeQuickMenuCommand(entry);
    }
    throw new Error(outcome?.code ?? "ACCESS_DENIED");
  } catch (error) {
    if (!retry && DEFINITIVE_ROLLBACK_CODES.has(operationErrorCode(error))) {
      removeQuickMenuCommand(entry);
    }
    throw error;
  }
}
