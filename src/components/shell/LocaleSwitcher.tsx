"use client";

import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { usePathname, useRouter } from "@/i18n/navigation";
import { LOCALES, type AppLocale } from "@/i18n/routing";
import { guardedNavigate } from "@/lib/navigationGuard";

/** Each language by its own name, so a reader finds theirs in any locale. */
const LANGUAGE_NAMES: Readonly<Record<AppLocale, string>> = {
  th: "ไทย",
  en: "English",
};

/**
 * There are two languages, so one button switches to the other. It shows
 * that language's own name (marked with its `lang`) after a hidden
 * "switch language to" in the current one.
 */
export function LocaleSwitcher({
  handoff,
}: {
  /**
   * Inside a foreground (the phone drawer): consume its history entry first,
   * then call `go`. The href is read afterwards, so it never carries the
   * foreground's own query entry into the other language.
   */
  readonly handoff?: (go: () => void) => void;
} = {}) {
  const t = useTranslations("Locale");
  const locale = useLocale() as AppLocale;
  const next = LOCALES.find((candidate) => candidate !== locale) ?? locale;
  const pathname = usePathname();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const mounted = useRef(true);
  const latest = useRef({ locale, pathname });
  useLayoutEffect(() => {
    latest.current = { locale, pathname };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const choose = () => {
    // The URL the user chose from; a guard prompt or its history buffer must
    // not change which query or hash the new language opens.
    const originLocale = locale;
    const originPathname = pathname;
    const originWindowPathname = window.location.pathname;
    const href = `${pathname}${window.location.search}${window.location.hash}`;
    // A handoff's owner outlives this button (the drawer unmounts it while
    // its entry is consumed); the owner checks its own validity first.
    const isValid = () =>
      (handoff !== undefined || mounted.current) &&
      latest.current.locale === originLocale &&
      latest.current.pathname === originPathname &&
      window.location.pathname === originWindowPathname;
    guardedNavigate(
      () => {
        if (!isValid()) return;
        startTransition(() => {
          router.replace(href, { locale: next });
        });
      },
      { isValid },
    );
  };
  const press = () => (handoff === undefined ? choose() : handoff(choose));

  return (
    <Button
      type="button"
      variant="ghost"
      pending={isPending}
      onClick={press}
      data-testid="locale-select"
      className="shrink-0 px-2 font-medium text-muted hover:text-text sm:px-3"
    >
      <span className="sr-only">{t("switchTo")}</span>{" "}
      <span lang={next}>{LANGUAGE_NAMES[next]}</span>
    </Button>
  );
}
