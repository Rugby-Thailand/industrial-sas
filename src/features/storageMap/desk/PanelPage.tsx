"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type FormEvent,
} from "react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";
import { useDesk } from "./DeskContext";
import { isTab, type DeskPage } from "./pages";

/** Where each page was scrolled to, for the way back. */
const scrolled = new Map<string, number>();
/** The first page a person sees does not take the focus. */
let arrived = false;

/**
 * One page of the panel: its name with a way back, its content, and the
 * buttons that finish it. Give a form `onSubmit`, so Enter saves it.
 */
export function PanelPage({
  title,
  facts,
  side,
  children,
  foot,
  parent,
  onSubmit,
  className,
}: {
  readonly title: string;
  /** One line under the name. */
  readonly facts?: ReactNode;
  /** A status or a small action at the end of the header. */
  readonly side?: ReactNode;
  readonly children: ReactNode;
  /** The last button is the one that finishes the page. */
  readonly foot?: ReactNode;
  /** Where Back goes when the page was opened by a link. */
  readonly parent?: DeskPage;
  readonly onSubmit?: () => void;
  readonly className?: string;
}) {
  const t = useTranslations("StockMap");
  const { page, back, building } = useDesk();
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const tab = isTab(page);
  const key = [building.id, page.at, page.id ?? ""].join("/");

  useLayoutEffect(() => {
    const area = body.current;
    if (!area) return;
    area.scrollTop = scrolled.get(key) ?? 0;
    return () => void scrolled.set(key, area.scrollTop);
  }, [key]);
  useEffect(() => {
    if (!arrived) {
      arrived = true;
      return;
    }
    const now = document.activeElement;
    // Somebody working on the map or typing in the search box stays there.
    if (!now || now === document.body || now.closest("[data-desk-panel]"))
      heading.current?.focus({ preventScroll: true });
  }, [key]);

  const content = (
    <>
      <header
        className={cn(
          tab
            ? "sr-only"
            : "flex min-h-11 shrink-0 items-center gap-1 border-b border-border py-1 pr-3 pl-1 [--button-height:2.25rem]",
        )}
      >
        {tab ? null : (
          <IconButton
            variant="ghost"
            label={t("back")}
            className="shrink-0 text-muted hover:text-text"
            onClick={() => back(parent)}
          >
            <ArrowLeft aria-hidden="true" />
          </IconButton>
        )}
        <div className="min-w-0 flex-1">
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-base leading-5 font-semibold wrap-anywhere text-text outline-none"
          >
            {title}
          </h2>
          {facts ? (
            <p className="text-xs leading-4 wrap-anywhere text-muted">
              {facts}
            </p>
          ) : null}
        </div>
        {side ? (
          <div className="flex shrink-0 items-center gap-2">{side}</div>
        ) : null}
      </header>
      <div
        ref={body}
        className={cn(
          "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3",
          className,
        )}
      >
        {children}
      </div>
      {foot ? (
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-3 py-2 [--button-height:2.5rem] *:flex-1 empty:hidden">
          {foot}
        </div>
      ) : null}
    </>
  );
  const frame = "flex min-h-0 flex-1 flex-col";
  return onSubmit ? (
    <form
      noValidate
      className={frame}
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {content}
    </form>
  ) : (
    <div className={frame}>{content}</div>
  );
}
