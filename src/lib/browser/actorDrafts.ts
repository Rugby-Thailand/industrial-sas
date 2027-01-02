import { dropDraftPhotos } from "./draftPhotos";
import { clearScansOf } from "./scanOutbox";

/**
 * Unsaved job-scan batches on this device: a localStorage document per
 * `fg-job-scan-draft:<actor>:<organization>:<warehouse>`, where the actor is
 * the signed-in user (`useDraftKey`), and their not-yet-uploaded photos in
 * `draftPhotos` under the same key.
 */
export const JOB_SCAN_DRAFTS = "fg-job-scan-draft";
/**
 * Answers to customers that did not go yet, in this tab's own storage: one per
 * `customer-line-answer:<chat>:<actor>`.
 */
export const CHAT_ANSWER_DRAFTS = "customer-line-answer";

function removeKeys(storage: () => Storage, mine: (key: string) => boolean) {
  try {
    const kept = storage();
    for (let index = kept.length - 1; index >= 0; index--) {
      const key = kept.key(index);
      if (key !== null && mine(key)) kept.removeItem(key);
    }
  } catch {
    // Blocked storage holds nothing of ours.
  }
}

/**
 * Explicit sign-out removes this person's unsaved drafts and photos, and the
 * scans that still wait on this phone. Other
 * people's drafts stay; they are scoped to their own actor and never shown
 * to anyone else.
 */
export async function clearActorDrafts(
  actor: string | undefined,
): Promise<void> {
  if (!actor) return;
  const prefix = `${JOB_SCAN_DRAFTS}:${actor}:`;
  removeKeys(
    () => localStorage,
    (key) => key.startsWith(prefix),
  );
  removeKeys(
    () => sessionStorage,
    (key) =>
      key.startsWith(`${CHAT_ANSWER_DRAFTS}:`) && key.endsWith(`:${actor}`),
  );
  clearScansOf(actor);
  await dropDraftPhotos(prefix);
}
