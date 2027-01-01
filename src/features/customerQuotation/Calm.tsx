"use client";

import { Link2Off } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { LOCALES } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { pageHref, useKeptHash } from "./kept";

/** One thing to say, and whose page it is stays unsaid. */
export function Calm({
  icon = <Link2Off aria-hidden="true" className="size-10 text-muted" />,
  title,
  text,
  children,
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly text?: string;
  readonly children?: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col p-4">
      <div className="flex justify-end">
        <Languages />
      </div>
      <div
        role="status"
        className="grid flex-1 content-center justify-items-center gap-3 px-4 pb-24 text-center"
      >
        {icon}
        <h1 className="text-lg font-semibold">{title}</h1>
        {text ? <p className="text-sm">{text}</p> : null}
        {children}
      </div>
    </main>
  );
}

/** Plain links: the tab keeps the code and what is typed. */
export function Languages() {
  const t = useTranslations("QuotationPage");
  const locale = useLocale();
  const hash = useKeptHash();
  return (
    <nav aria-label={t("language")} className="-my-1 -mr-2 flex shrink-0">
      {LOCALES.map((one) => (
        <a
          key={one}
          href={`${pageHref(one)}${hash}`}
          lang={one}
          aria-current={one === locale ? "page" : undefined}
          className={cn(
            "grid min-h-11 min-w-10 place-items-center text-sm focus-ring",
            one === locale ? "font-semibold" : "text-muted underline",
          )}
        >
          {one === "th" ? "ไทย" : one.toUpperCase()}
        </a>
      ))}
    </nav>
  );
}
