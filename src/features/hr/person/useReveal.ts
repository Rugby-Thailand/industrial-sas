"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { FunctionArgs } from "convex/server";

import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { classifyOutcome } from "../useHrWrite";

/** A private field the server sends as dots until somebody asks to see it. */
export type MaskedField = FunctionArgs<typeof hrRefs.revealPrivate>["field"];

/** A shown value goes away by itself after this long. */
const SHOWN_MS = 60_000;

interface Shown {
  readonly value: string;
  /** When it was shown, which is when the record was made. */
  readonly at: number;
}
type Values = Readonly<Partial<Record<MaskedField, Shown>>>;

const NONE: Values = Object.freeze({});

/**
 * Shows one private value at a time a look is recorded. A value lives in this
 * hook's memory only, never in storage or a subscription, and is dropped
 * after a minute, when the window is hidden, when the details change
 * (`revision`) and when its tab closes. An answer that arrives after that is
 * dropped too. Every look has its own request ID, so each is recorded.
 */
export function useReveal(employeeId: string, revision: string) {
  const send = useMutation(hrRefs.revealPrivate);
  const [shown, setShown] = useState<Values>(NONE);
  const [pending, setPending] = useState<MaskedField | null>(null);
  const [failed, setFailed] = useState<{
    readonly field: MaskedField;
    readonly code: string | undefined;
  } | null>(null);
  const look = useRef(0);

  const [seen, setSeen] = useState(revision);
  if (seen !== revision) {
    setSeen(revision);
    setShown(NONE);
    setPending(null);
  }
  useLayoutEffect(
    () => () => {
      look.current++;
    },
    [revision],
  );

  const hideAll = useCallback(() => {
    look.current++;
    setShown(NONE);
    setPending(null);
  }, []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hideAll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", hideAll);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", hideAll);
    };
  }, [hideAll]);

  const keepOnly = useCallback(
    (keep: (field: string, value: Shown) => boolean) =>
      setShown(
        (current) =>
          Object.fromEntries(
            Object.entries(current).filter(([field, value]) =>
              keep(field, value),
            ),
          ) as Values,
      ),
    [],
  );
  useEffect(() => {
    const ends = Object.values(shown).map(({ at }) => at + SHOWN_MS);
    if (ends.length === 0) return;
    const timer = setTimeout(
      () => keepOnly((_, { at }) => at + SHOWN_MS > Date.now()),
      Math.max(0, Math.min(...ends) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [keepOnly, shown]);

  const hide = (hidden: MaskedField) => keepOnly((field) => field !== hidden);

  const show = async (field: MaskedField) => {
    const ticket = ++look.current;
    const wanted = () => ticket === look.current;
    setPending(field);
    setFailed(null);
    let code: string | undefined;
    try {
      const result = classifyOutcome<{ readonly value: string }>(
        await send({ requestId: crypto.randomUUID(), employeeId, field }),
      );
      if (!wanted()) return;
      if (result.kind === "SAVED") {
        const { value } = result.value;
        setShown((current) => ({
          ...current,
          [field]: { value, at: Date.now() },
        }));
        setPending(null);
        return;
      }
      if (result.kind === "REFUSED") code = result.code;
    } catch {
      /* The value stays hidden and the row says so. */
    }
    if (!wanted()) return;
    setPending(null);
    setFailed({ field, code });
  };

  return { shown, pending, failed, show, hide };
}
