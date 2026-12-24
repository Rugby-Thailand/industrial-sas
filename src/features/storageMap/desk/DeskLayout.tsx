"use client";

import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useDesk } from "./DeskContext";
import { DeskHeader } from "./DeskHeader";
import styles from "./DeskLayout.module.css";
import { DeskPanel } from "./DeskPanel";
import { useDeskSearch } from "./DeskSearch";
import { MapStage } from "./MapStage";
import { isForm, isTab } from "./pages";

/** Height of the map on a phone held upright, in hundredths of the page. */
const SHARE = {
  least: 10,
  most: 60,
  step: 5,
  usual: 34,
  /** On a short phone, where the work would get too little. */
  short: 28,
  form: 20,
} as const;
const within = (share: number) =>
  Math.round(Math.min(SHARE.most, Math.max(SHARE.least, share)));

/** Something in front of the page closes first. */
const IN_FRONT = '[role="dialog"], [role="menu"], [role="listbox"]';

export function DeskLayout() {
  const { page } = useDesk();
  const form = isForm(page);
  const { hits } = useDeskSearch();
  const [size, setSize] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  useEscapeForBack();
  // There the header scrolls away with the page, and the desk alone fills the
  // screen. So it opens with the header above, not with the buttons below.
  const low = useMediaQuery("(max-height: 30rem)");
  const short = useMediaQuery("(max-height: 40rem)");
  const share = size ?? (form ? SHARE.form : short ? SHARE.short : SHARE.usual);
  useEffect(() => {
    if (low) frame.current?.scrollIntoView({ block: "end" });
  }, [low]);
  return (
    <div className={styles.desk}>
      <div
        ref={frame}
        className={styles.frame}
        {...(form || (short && !isTab(page)) ? { "data-plain": "" } : {})}
        style={{ "--map-size": share } as CSSProperties}
      >
        <div className={styles.head}>
          <DeskHeader />
        </div>
        <MapStage hits={hits} />
        <Grip now={share} onSize={setSize} frame={frame} />
        <DeskPanel />
      </div>
    </div>
  );
}

/** Escape goes back one page, like the Back key. */
function useEscapeForBack() {
  const { page, back } = useDesk();
  const tab = isTab(page);
  useEffect(() => {
    if (tab) return;
    const onKey = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(IN_FRONT)) return;
      back();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tab, back]);
}

/** Between the map and the work on a phone: drag it, or use the arrow keys. */
function Grip({
  now,
  onSize,
  frame,
}: {
  readonly now: number;
  readonly onSize: (size: number | null) => void;
  readonly frame: { readonly current: HTMLDivElement | null };
}) {
  const t = useTranslations("StockMap");
  const from = useRef<{ readonly y: number; readonly size: number }>(null);
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowUp: -SHARE.step, ArrowDown: SHARE.step }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onSize(within(now + step));
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={t("resize")}
      aria-orientation="horizontal"
      aria-valuenow={now}
      aria-valuemin={SHARE.least}
      aria-valuemax={SHARE.most}
      className={styles.grip}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onSize(null)}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        from.current = { y: event.clientY, size: now };
      }}
      onPointerMove={(event) => {
        const start = from.current;
        const height = frame.current?.clientHeight;
        if (!start || !height) return;
        const moved = ((event.clientY - start.y) / height) * 100;
        onSize(within(start.size + moved));
      }}
      onPointerUp={() => {
        from.current = null;
      }}
      onPointerCancel={() => {
        from.current = null;
      }}
    />
  );
}
