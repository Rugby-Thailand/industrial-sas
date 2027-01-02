"use client";

import * as React from "react";
import { Dialog as SheetPrimitive } from "radix-ui";

import { SpokenLanguage } from "@/i18n/spokenLanguage";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  useCompletionHandle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { XIcon } from "lucide-react";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";
import { DraftForegroundContext } from "@/components/providers/draftGuard";

/** Same contract as a Dialog's: the sheet's entry is consumed first. */
export type SheetCompletionHandle = DialogCompletionHandle;

/**
 * Open a successor foreground (an editor, Search) from a Sheet only once the
 * sheet has consumed its own history entry and finished closing. Opening on
 * close focus alone lets the successor push its entry while the sheet's native
 * Back is pending; that one pop then restores both and leaves a duplicate page
 * entry. Opening on the pop alone stacks it on a sheet that still owns focus.
 *
 * One close serves one successor: a repeated request while it is pending
 * replaces the successor rather than queueing a second. Unmounting (a route
 * change during the exit animation) drops it.
 *
 * `close` closes the sheet's state if its entry was already gone. The
 * SheetContent's `onCloseAutoFocus` calls `closeFocus` first: true means a
 * handoff owns focus. `cancel` drops a handoff that no longer applies.
 */
export function useSheetHandoff(
  completionRef: React.RefObject<SheetCompletionHandle | null>,
  close: () => void,
) {
  const successor = React.useRef<(() => void) | null>(null);
  const consumed = React.useRef(false);
  const closed = React.useRef(false);
  // Identifies one handoff; a cancelled one's late completion is ignored.
  const generation = React.useRef(0);
  const latestClose = React.useRef(close);
  React.useLayoutEffect(() => {
    latestClose.current = close;
  });
  const cancel = React.useCallback(() => {
    generation.current += 1;
    successor.current = null;
    consumed.current = false;
    closed.current = false;
  }, []);
  React.useEffect(() => cancel, [cancel]);
  const settle = React.useCallback(() => {
    const run = successor.current;
    if (run === null || !consumed.current || !closed.current) return;
    cancel();
    run();
  }, [cancel]);
  const handOff = React.useCallback(
    (run: () => void) => {
      successor.current = run;
      const current = generation.current;
      // While its traversal is in flight, `complete` ignores a repeat; after a
      // refused traversal (a pending write kept the sheet) it starts again.
      completionRef.current?.complete(
        () => {
          if (current !== generation.current || successor.current === null)
            return;
          consumed.current = true;
          // Normally already closed by its own Back; never left open otherwise.
          latestClose.current();
          settle();
        },
        () => {
          // A refused handoff cannot claim focus on a later manual close.
          if (current === generation.current) cancel();
        },
      );
    },
    [completionRef, settle, cancel],
  );
  const closeFocus = React.useCallback(
    (event: Event) => {
      if (successor.current === null) return false;
      event.preventDefault();
      closed.current = true;
      settle();
      return true;
    },
    [settle],
  );
  return { handOff, cancel, closeFocus };
}

function Sheet({
  open,
  defaultOpen = false,
  onOpenChange,
  backPending = false,
  backRevocationEpoch,
  draftScope,
  completionRef,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root> & {
  backPending?: boolean;
  backRevocationEpoch?: number;
  /** For a caller whose own step inside the sheet shares its drafts. */
  draftScope?: string;
  completionRef?: React.Ref<SheetCompletionHandle>;
}) {
  const [local, setLocal] = React.useState(defaultOpen);
  const disclosure = useBackDisclosure(
    open ?? local,
    (next) => {
      setLocal(next);
      onOpenChange?.(next);
    },
    {
      blocked: backPending,
      ...(backRevocationEpoch === undefined
        ? {}
        : { revocationEpoch: backRevocationEpoch }),
      ...(draftScope === undefined ? {} : { draftScope }),
    },
  );
  useCompletionHandle(
    completionRef,
    disclosure.complete,
    disclosure.completeOwned,
  );
  return (
    <DraftForegroundContext.Provider value={disclosure.scope}>
      <SheetPrimitive.Root
        data-slot="sheet"
        {...props}
        open={open ?? local}
        onOpenChange={disclosure.onOpenChange}
      />
    </DraftForegroundContext.Provider>
  );
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose(props: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/55 duration-150 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

/** A quick flick closes a sheet that was hardly pulled. In px, and px per ms. */
const FLICK = { distance: 12, speed: 0.5, restMs: 100 };
/** Its Close goes through the history, which a slow phone takes a moment for. */
const REFUSED_MS = 600;

/**
 * A bottom sheet follows the finger on its grip or its head. The scroll area
 * keeps its native touch behaviour. Letting go far enough down is the same as
 * the existing Close, including draft and write guards.
 */
function useSheetPull() {
  const drag = React.useRef<{
    id: number;
    start: number;
    panel: HTMLElement;
    distance: number;
    at: number;
    speed: number;
  } | null>(null);
  const veilOf = (panel: HTMLElement) =>
    panel.previousElementSibling as HTMLElement | null;
  function finish(event: React.PointerEvent, commit: boolean) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = null;
    const { panel, distance } = active;
    const rests = event.timeStamp - active.at > FLICK.restMs;
    const goesBack = () => {
      panel.style.removeProperty("--sheet-pull");
      panel.style.removeProperty("min-height");
      panel.removeAttribute("data-pulled");
      veilOf(panel)?.style.removeProperty("opacity");
    };
    panel.removeAttribute("data-pulling");
    if (
      !commit ||
      !(
        distance >= Math.max(48, Math.min(104, panel.offsetHeight * 0.3)) ||
        (!rests && distance > FLICK.distance && active.speed > FLICK.speed)
      )
    )
      return goesBack();
    // It leaves from where the finger let it go, and as high as it was: what
    // is in it can be gone as soon as it closes.
    panel.style.minHeight = `${panel.offsetHeight}px`;
    panel.dataset.pulled = "";
    panel
      .querySelector<HTMLButtonElement>(':scope > [data-slot="sheet-close"]')
      ?.click();
    setTimeout(() => {
      if (panel.dataset.state === "open" && !drag.current) goesBack();
    }, REFUSED_MS);
  }
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      const panel = event.currentTarget;
      const target = event.target as Element;
      if (!event.isPrimary || event.button !== 0 || drag.current) return;
      const handle = target.closest(
        '[data-slot="sheet-grip"],[data-slot="sheet-header"]',
      );
      if (
        handle?.parentElement !== panel ||
        target.closest("button,a,input,select,textarea,label")
      )
        return;
      target.setPointerCapture?.(event.pointerId);
      drag.current = {
        ...{ id: event.pointerId, start: event.clientY, panel },
        ...{ distance: 0, at: event.timeStamp, speed: 0 },
      };
      panel.dataset.pulling = "";
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      const { panel, start, distance, at } = active;
      active.distance = Math.max(0, event.clientY - start);
      active.speed =
        (active.distance - distance) / Math.max(1, event.timeStamp - at);
      active.at = event.timeStamp;
      panel.style.setProperty("--sheet-pull", active.distance + "px");
      const veil = veilOf(panel);
      if (veil)
        veil.style.opacity = String(
          1 - 0.7 * Math.min(1, active.distance / (panel.offsetHeight || 1)),
        );
    },
    onPointerUp: (event: React.PointerEvent) => finish(event, true),
    onPointerCancel: (event: React.PointerEvent) => finish(event, false),
    onLostPointerCapture: (event: React.PointerEvent) => finish(event, false),
  };
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  closeLabel = "Close",
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "right" | "bottom" | "left";
  showCloseButton?: boolean;

  closeLabel?: string;
}) {
  const pull = useSheetPull();
  const pulls = side === "bottom" && showCloseButton;
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        lang={React.use(SpokenLanguage)}
        data-side={side}
        className={cn(
          "fixed z-50 flex flex-col gap-4 border-border bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-10 data-[side=left]:data-open:slide-in-from-left-10 data-[side=right]:data-open:slide-in-from-right-10 data-closed:animate-out data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-10 data-[side=left]:data-closed:slide-out-to-left-10 data-[side=right]:data-closed:slide-out-to-right-10",
          className,
        )}
        {...(pulls ? pull : {})}
        {...props}
      >
        {pulls ? (
          <div
            aria-hidden="true"
            data-slot="sheet-grip"
            className="absolute inset-x-1/4 top-0 z-10 flex h-7 cursor-grab touch-none justify-center pt-1.5 active:cursor-grabbing"
          >
            <span className="h-1 w-10 rounded-full bg-muted/50" />
          </div>
        ) : null}
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-2 right-2"
              size="icon"
            >
              <XIcon />
              <span className="sr-only">{closeLabel}</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 px-4 py-3", className)}
      {...props}
    />
  );
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-base leading-6 font-semibold text-text", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm leading-5 text-muted", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
};
