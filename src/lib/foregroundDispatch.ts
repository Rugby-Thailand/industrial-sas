import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { guardedNavigate } from "@/lib/navigationGuard";

/** Close the caller's own foreground before starting a guarded route change. */
export function dispatchFromForeground(
  owner: DialogCompletionHandle | null,
  isValid: () => boolean,
  navigate: () => void,
  options: {
    readonly requireOwned?: boolean;
    readonly onClose?: () => void;
  } = {},
) {
  if (!owner || !isValid()) return;
  const afterClose = () => {
    if (!isValid()) return;
    options.onClose?.();
    guardedNavigate(
      () => {
        if (isValid()) navigate();
      },
      { isValid },
    );
  };
  if (options.requireOwned) owner.completeOwned?.(afterClose);
  else owner.complete(afterClose);
}
