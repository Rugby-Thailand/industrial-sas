"use client";

import { XIcon } from "lucide-react";
import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";
import { DraftForegroundContext } from "@/components/providers/draftGuard";
import {
  FOREGROUND_CONTENT,
  revealFocused,
  revealWhenSettled,
  VisualViewportOwner,
} from "@/components/ui/visualViewport";

export type DialogCompletionHandle = {
  /**
   * Consume this foreground's owned entry, then run `action` once its native
   * Back has been processed: a successor (route, editor, dialog) never races it.
   */
  complete: (action: () => void, onCancel?: () => void) => void;
  /**
   * Consume only when this foreground currently owns the active topmost entry;
   * otherwise cancel without traversing or running a fallback guarded transition.
   */
  completeOwned?: (action: () => void, onCancel?: () => void) => boolean;
};

/**
 * Expose a shared Dialog/Sheet disclosure's completion through a stable handle.
 * It stays mounted while the disclosure's own Back effects notify callers.
 */
export function useCompletionHandle(
  completionRef: React.Ref<DialogCompletionHandle> | undefined,
  complete: DialogCompletionHandle["complete"],
  completeOwned?: DialogCompletionHandle["completeOwned"],
) {
  const latest = React.useRef({ complete, completeOwned });
  React.useLayoutEffect(() => {
    latest.current = { complete, completeOwned };
  });
  React.useImperativeHandle(
    completionRef,
    () => ({
      complete: (action, onCancel) => latest.current.complete(action, onCancel),
      completeOwned: (action, onCancel) =>
        latest.current.completeOwned?.(action, onCancel) ?? false,
    }),
    [],
  );
}

function Dialog({
  open,
  defaultOpen = false,
  onOpenChange,
  managedBack = true,
  backPending = false,
  backRevocationEpoch,
  draftScope,
  completionRef,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & {
  managedBack?: boolean;
  backPending?: boolean;
  backRevocationEpoch?: number;
  draftScope?: string;
  completionRef?: React.Ref<DialogCompletionHandle>;
}) {
  const [local, setLocal] = React.useState(defaultOpen);
  const disclosure = useBackDisclosure(
    open ?? local,
    (next) => {
      setLocal(next);
      onOpenChange?.(next);
    },
    {
      managed: managedBack,
      blocked: backPending,
      ...(backRevocationEpoch === undefined
        ? {}
        : { revocationEpoch: backRevocationEpoch }),
      ...(draftScope ? { draftScope } : {}),
    },
  );
  useCompletionHandle(
    completionRef,
    disclosure.complete,
    disclosure.completeOwned,
  );
  return (
    <DraftForegroundContext.Provider value={disclosure.scope}>
      <DialogPrimitive.Root
        data-slot="dialog"
        {...props}
        open={open ?? local}
        onOpenChange={disclosure.onOpenChange}
      />
    </DraftForegroundContext.Provider>
  );
}

function DialogTrigger(
  props: React.ComponentProps<typeof DialogPrimitive.Trigger>,
) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogClose(
  props: React.ComponentProps<typeof DialogPrimitive.Close>,
) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogPortal(
  props: React.ComponentProps<typeof DialogPrimitive.Portal>,
) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/55 duration-150 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  closeLabel = "Close",
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onFocus,
  onAnimationEnd,
  onTransitionEnd,
  size = "md",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  readonly closeLabel?: string;
  readonly showCloseButton?: boolean;
  readonly size?: "sm" | "md" | "lg" | "wide" | "camera";
}) {
  const opener = React.useRef<HTMLElement | null>(null);
  const camera = size === "camera";
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-camera-dialog={camera || undefined}
        onFocus={(event) => {
          onFocus?.(event);
          // Radix loops Tab with preventScroll; keep the focused control visible.
          revealFocused(event.target, event.currentTarget);
        }}
        onAnimationEnd={(event) => {
          onAnimationEnd?.(event);
          revealWhenSettled(event);
        }}
        onTransitionEnd={(event) => {
          onTransitionEnd?.(event);
          revealWhenSettled(event);
        }}
        onOpenAutoFocus={(event) => {
          opener.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (
            !event.defaultPrevented &&
            opener.current?.isConnected &&
            opener.current !== document.body
          ) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
        // Open/close use keyframe animations. `duration-150` alone would also
        // transition top/max-height (the initial transition-property is
        // `all`), lagging the surface behind the keyboard's visible box.
        className={cn(
          camera
            ? "dark fixed inset-0 z-50 flex h-dvh flex-col gap-3 overflow-y-auto overscroll-contain bg-[#0d1117] pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] text-popover-foreground [&>[data-slot=dialog-header]]:shrink-0"
            : "fixed top-[calc(var(--visual-top,0px)+var(--visual-height,100%)/2)] left-1/2 z-50 grid max-h-[calc(var(--visual-height,100dvh)-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-6 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl transition-none duration-150 sm:p-6 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          {
            "max-w-lg": size === "sm",
            "max-w-2xl": size === "md",
            "max-w-4xl": size === "lg",
            "max-w-6xl": size === "wide",
          },
          className,
        )}
        {...props}
        // After the caller's props: a `data-slot` override cannot drop it.
        {...{ [FOREGROUND_CONTENT]: "" }}
      >
        <VisualViewportOwner />
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={
                camera
                  ? "fixed top-[max(.75rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] z-10 size-11 rounded-full border border-border bg-surface text-text"
                  : "absolute top-3 right-3"
              }
            >
              <XIcon className={camera ? "size-5" : "size-4"} />
              <span className="sr-only">{closeLabel}</span>
            </Button>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("grid gap-2 pr-12", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-7 font-semibold text-text", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm leading-5 text-muted", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
};
