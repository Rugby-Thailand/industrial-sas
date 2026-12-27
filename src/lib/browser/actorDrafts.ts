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
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch {
    // Blocked storage holds nothing of ours.
  }
  clearScansOf(actor);
  await dropDraftPhotos(prefix);
}
