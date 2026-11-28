"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { useWorkflowStep } from "./useWorkflowStep";
import { guardedNavigate } from "@/lib/navigationGuard";

interface BackRestoration {
  cancel: () => void;
  complete?: () => void;
  onCancel?: (() => void) | undefined;
}

/** Native foreground entry shared by every Dialog and Sheet. */
export function useBackDisclosure(
  open: boolean,
  change: (open: boolean) => void,
  options: {
    managed?: boolean;
    blocked?: boolean;
    draftScope?: string;
    revocationEpoch?: number;
  } = {},
) {
  const id = useId().replaceAll(":", "");
  const scope = options.draftScope ?? id;
  const managed = options.managed !== false;
  const closing = useRef(false);
  const latestStep = useRef<ReturnType<typeof useWorkflowStep> | null>(null);
  const restoration = useRef<BackRestoration | null>(null);
  const latest = useRef({ open, change });
  useLayoutEffect(() => {
    latest.current = { open, change };
  });
  const step = useWorkflowStep(
    `overlay${id}`,
    `foreground:${scope}`,
    managed,
    () => {
      // During a blocked Back, the browser briefly visits the predecessor.
      // It has not dismissed this foreground.
      if (restoration.current) return;
      if (closing.current) {
        closing.current = false;
        if (latest.current.open) {
          queueMicrotask(() => latestStep.current?.enter());
          return;
        }
      }
      if (managed && latest.current.open) latest.current.change(false);
    },
    {
      priority: 100,
      blocked: !!options.blocked,
      open,
      ...(options.revocationEpoch === undefined
        ? {}
        : { revocationEpoch: options.revocationEpoch }),
      onForward: () => {
        if (managed && !latest.current.open) latest.current.change(true);
      },
    },
  );
  useLayoutEffect(() => {
    latestStep.current = step;
  });
  useLayoutEffect(
    () => () => restoration.current?.cancel(),
    [scope, managed, options.revocationEpoch],
  );
  const previous = useRef(false);
  useLayoutEffect(() => {
    if (!managed) return;
    if (open && !previous.current && !step.active) step.enter();
    if (!open && previous.current && step.active) {
      closing.current = true;
      step.back();
    }
    previous.current = open;
  });
  useLayoutEffect(() => {
    if (!managed || !options.blocked || !step.active) return;
    const key = `overlay${id}`;
    const path = window.location.pathname;
    const entry: unknown = window.history.state?.[`${key}Entry`];
    const preventDeparture = (event: PopStateEvent) => {
      if (new URLSearchParams(window.location.search).has(key)) return;
      event.stopImmediatePropagation();
      if (restoration.current) return;

      const pending: BackRestoration = {
        cancel: () => {
          window.removeEventListener("popstate", finish, true);
          if (restoration.current !== pending) return;
          restoration.current = null;
          pending.onCancel?.();
        },
      };
      const finish = () => {
        // Wait for Next's history listener and the workflow snapshot to
        // observe the restored entry before consuming it.
        setTimeout(() => {
          if (restoration.current !== pending) return;
          if (
            window.location.pathname !== path ||
            window.history.state?.[`${key}Entry`] !== entry ||
            !new URLSearchParams(window.location.search).has(key)
          ) {
            pending.cancel();
            return;
          }
          restoration.current = null;
          pending.complete?.();
        }, 0);
      };
      restoration.current = pending;
      window.addEventListener("popstate", finish, {
        capture: true,
        once: true,
      });
      window.history.forward();
    };
    window.addEventListener("popstate", preventDeparture, true);
    return () => window.removeEventListener("popstate", preventDeparture, true);
  }, [managed, options.blocked, step.active, id]);
  function finishDisclosure(
    action: () => void,
    onCancel?: () => void,
    owned = false,
  ): boolean {
    const complete = () => {
      const current = latestStep.current;
      if (!current) {
        onCancel?.();
        return false;
      }
      if (owned) return current.completeOwned(action, onCancel);
      current.complete(action, onCancel);
      return true;
    };
    const pending = restoration.current;
    if (!pending) return complete();
    if (pending.complete) {
      onCancel?.();
      return false;
    }
    pending.complete = complete;
    pending.onCancel = onCancel;
    return true;
  }
  return {
    scope,
    complete: (action: () => void, onCancel?: () => void) => {
      finishDisclosure(action, onCancel);
    },
    completeOwned: (action: () => void, onCancel?: () => void) =>
      finishDisclosure(action, onCancel, true),
    onOpenChange: (next: boolean) => {
      if (!next && options.blocked) return;
      if (!next && managed && step.active)
        guardedNavigate(() => change(false), {
          preserveDraftScope: `foreground:${scope}`,
          isValid: () => latest.current.open,
        });
      else change(next);
    },
  };
}
