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
import { useDesk, useParentPage } from "./DeskContext";
import { isTab, type DeskPage } from "./pages";
import { showProblem } from "./showProblem";

/** Where each page was scrolled to, for the way back. */
const scrolled = new Map<string, number>();
/** What was opened or pressed last on each page, for the way back. */
const pressed = new Map<string, Pressed>();
/** The first page a person sees does not take the focus. */
let arrived = false;

const CONTROLS = "button, a[href], input, select, textarea";
interface Pressed {
  readonly place: number;
  readonly text: string;
}
const textOf = (control: Element) =>
  control.getAttribute("aria-label") ?? control.textContent;

function pressedIn(area: Element): Pressed | undefined {
  const now = document.activeElement;
  if (!now || !area.contains(now)) return undefined;
  const place = [...area.querySelectorAll(CONTROLS)].indexOf(now);
  return place < 0 ? undefined : { place, text: textOf(now) };
}
/** The same control again: a list may have grown or shrunk since. */
function findAgain(area: Element, { place, text }: Pressed) {
  const controls = [...area.querySelectorAll<HTMLElement>(CONTROLS)];
  const same = controls.filter((control) => textOf(control) === text);
  return same.find((control) => controls.indexOf(control) === place) ?? same[0];
}

/** Something new is wrong, such as the server's answer: it comes into view. */
function useProblemsInView(area: { readonly current: HTMLElement | null }) {
  useEffect(() => {
    const watched = area.current;
    if (!watched) return;
    const observer = new MutationObserver((changes) => {
      const isNew = changes.some(({ addedNodes }) =>
        [...addedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.matches("[role=alert]") ||
              node.querySelector("[role=alert]") !== null),
        ),
      );
      if (isNew) showProblem(watched);
    });
    observer.observe(watched, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [area]);
}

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
  useParentPage(parent);
  useProblemsInView(body);

  useLayoutEffect(() => {
    const area = body.current;
    if (!area) return;
    area.scrollTop = scrolled.get(key) ?? 0;
    return () => {
      scrolled.set(key, area.scrollTop);
      const control = pressedIn(area);
      if (control) pressed.set(key, control);
    };
  }, [key]);
  useEffect(() => {
    if (!arrived) {
      arrived = true;
      return;
    }
    const now = document.activeElement;
    // Somebody working on the map, in the search box or on the tabs stays there.
    if (
      now &&
      now !== document.body &&
      (!now.closest("[data-desk-panel]") || now.matches("[role=tab]"))
    )
      return;
    const before = pressed.get(key);
    pressed.delete(key);
    const control = before && body.current && findAgain(body.current, before);
    (control ?? heading.current)?.focus({ preventScroll: true });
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
            onClick={() => back()}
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
        data-panel-body=""
        className={cn(
          // Rows of 44 px and buttons of 36, whose touch area is larger.
          "min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 [--button-height:2.25rem] [--row-height:2.75rem] [--row-pad:0.1875rem]",
          className,
        )}
      >
        {children}
      </div>
      {foot ? (
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-3 py-1.5 [--button-height:2.25rem] *:flex-1 empty:hidden">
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
        const unclear =
          event.currentTarget.querySelector<HTMLElement>("[data-unclear]");
        if (unclear) {
          // Leaving the box makes it say what is wrong.
          unclear.blur();
          unclear.focus();
        } else onSubmit();
        // What was wrong before is no news, but it is why nothing happened.
        showProblem(body.current);
      }}
    >
      {content}
    </form>
  ) : (
    <div className={frame}>{content}</div>
  );
}
